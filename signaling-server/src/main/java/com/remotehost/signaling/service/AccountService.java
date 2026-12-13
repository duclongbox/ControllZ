package com.remotehost.signaling.service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import com.remotehost.signaling.auth.ExpiringTokenStore;
import com.remotehost.signaling.auth.IdTokenVerifier;
import com.remotehost.signaling.auth.IdTokenVerifier.InvalidIdTokenException;
import com.remotehost.signaling.auth.IdTokenVerifier.SignInUnavailableException;
import com.remotehost.signaling.auth.VerifiedIdentity;
import com.remotehost.signaling.domain.Device;
import com.remotehost.signaling.domain.DeviceType;
import com.remotehost.signaling.domain.User;
import com.remotehost.signaling.repository.AuditLog;
import com.remotehost.signaling.repository.DeviceRepository;
import com.remotehost.signaling.repository.UserRepository;

/**
 * Accounts: signing a device in, adding a desktop to an account, listing and removing an account's
 * devices, and the access rule that replaces pairing codes for your own devices.
 *
 * <p>
 * A device's credential stays its only session token. Signing in just sets {@code devices.user_id};
 * there is no account-level session to steal or expire, and signing out is removing the device.
 */
@Service
public class AccountService {

    public static final Duration NONCE_TTL = Duration.ofMinutes(10);
    public static final Duration LINK_REQUEST_TTL = Duration.ofMinutes(10);

    /** Thrown when a link request is unknown, expired or already used. */
    public static class InvalidLinkRequestException extends RuntimeException {
        public InvalidLinkRequestException() {
            super("Link request is invalid or expired");
        }
    }

    /** What a signed-in device sees about a link request before approving it. */
    public record LinkRequestInfo(String token, Device desktop, Instant expiresAt) {
    }

    private final UserRepository users;
    private final DeviceRepository devices;
    private final PairingService pairings;
    private final IdTokenVerifier verifier;
    private final AuditLog audit;
    private final Clock clock;
    /** nonce → the device that asked for it; a token signed for one device cannot sign in another. */
    private final ExpiringTokenStore<UUID> nonces;
    /** link token → the desktop that asked for it. */
    private final ExpiringTokenStore<UUID> linkRequests;

    public AccountService(
            UserRepository users,
            DeviceRepository devices,
            PairingService pairings,
            IdTokenVerifier verifier,
            AuditLog audit,
            Clock clock) {
        this.users = users;
        this.devices = devices;
        this.pairings = pairings;
        this.verifier = verifier;
        this.audit = audit;
        this.clock = clock;
        this.nonces = new ExpiringTokenStore<>(NONCE_TTL, clock);
        this.linkRequests = new ExpiringTokenStore<>(LINK_REQUEST_TTL, clock);
    }

    // ------------------------------------------------------------------ sign-in

    public ExpiringTokenStore.Entry<UUID> issueNonce(UUID deviceId) {
        return nonces.issue(deviceId);
    }

    /**
     * Signs a device in with a Google ID token, creating the account on first sign-in.
     *
     * <p>
     * The token's nonce must be one this server issued to this same device, and is used up here, so
     * a token lifted from a log or another tab cannot be replayed to sign a different device in.
     */
    public User signInWithGoogle(Device device, String idToken, String ip)
            throws InvalidIdTokenException, SignInUnavailableException {
        VerifiedIdentity identity = verifier.verify(idToken);
        boolean nonceMatches = nonces.consume(identity.nonce())
                .map(entry -> entry.value().equals(device.id()))
                .orElse(false);
        if (!nonceMatches) {
            throw new InvalidIdTokenException("Unknown, reused or foreign nonce", null);
        }

        User user = users.findByIdentity(identity.provider(), identity.subject())
                .orElseGet(() -> createUser(identity));
        if (!user.isActive()) {
            throw new InvalidIdTokenException("Account is disabled", null);
        }

        devices.save(device.withUserId(user.id()));
        audit.record("signIn", user.id(), device.id(), ip);
        return user;
    }

    private User createUser(VerifiedIdentity identity) {
        String name = identity.name() != null && !identity.name().isBlank()
                ? identity.name()
                : identity.email() != null ? identity.email() : "RemoteHost user";
        User user = users.save(new User(UUID.randomUUID(), name, identity.email(), clock.instant(), null));
        try {
            users.addIdentity(identity.provider(), identity.subject(), user.id());
            return user;
        } catch (DuplicateKeyException raced) {
            // A first sign-in from two devices at once: the other one created the account. The
            // orphan row from this attempt holds no devices and no identity, so it is harmless.
            return users.findByIdentity(identity.provider(), identity.subject()).orElseThrow(() -> raced);
        }
    }

    /** The account a device is signed in to, if any. */
    public Optional<User> accountOf(Device device) {
        return device.userId() == null ? Optional.empty() : users.findById(device.userId());
    }

    // ------------------------------------------------------------------ desktop linking

    /** Issues a link request for a desktop, replacing any it already had outstanding. */
    public ExpiringTokenStore.Entry<UUID> createLinkRequest(Device desktop) {
        if (desktop.deviceType() != DeviceType.DESKTOP) {
            throw new IllegalArgumentException("Only a desktop can create a link request");
        }
        linkRequests.revokeIf(desktop.id()::equals);
        return linkRequests.issue(desktop.id());
    }

    public LinkRequestInfo lookupLinkRequest(String token) {
        ExpiringTokenStore.Entry<UUID> entry = linkRequests.peek(token).orElseThrow(InvalidLinkRequestException::new);
        Device desktop = devices.findById(entry.value()).orElseThrow(InvalidLinkRequestException::new);
        return new LinkRequestInfo(entry.token(), desktop, entry.expiresAt());
    }

    /** Adds the desktop behind a link request to the approver's account. Single use. */
    public Device approveLinkRequest(String token, User approver, String ip) {
        ExpiringTokenStore.Entry<UUID> entry = linkRequests.consume(token)
                .orElseThrow(InvalidLinkRequestException::new);
        Device desktop = devices.findById(entry.value()).orElseThrow(InvalidLinkRequestException::new);
        Device linked = devices.save(desktop.withUserId(approver.id()));
        audit.record("deviceLinked", approver.id(), linked.id(), ip);
        return linked;
    }

    /** Drops a desktop's outstanding link request when it goes offline, like its pairing code. */
    public void onDesktopDisconnected(UUID desktopId) {
        linkRequests.revokeIf(desktopId::equals);
    }

    // ------------------------------------------------------------------ the account's devices

    public List<Device> devicesOf(User user) {
        return devices.findByUserId(user.id());
    }

    /**
     * Deletes a device in this account: its credential stops working and its pairings go with it.
     * False for a device that does not exist or belongs to someone else — the same answer, so the
     * call cannot be used to probe for other accounts' device ids.
     */
    public boolean removeDevice(User user, UUID deviceId, String ip) {
        Optional<Device> device = devices.findById(deviceId).filter(d -> user.id().equals(d.userId()));
        if (device.isEmpty()) {
            return false;
        }
        devices.delete(deviceId);
        audit.record("deviceRemoved", user.id(), deviceId, ip);
        return true;
    }

    // ------------------------------------------------------------------ access

    /**
     * Whether a phone may start a session with a desktop: both signed in to the same account, or an
     * active pairing between them (kept for sharing across accounts later). Every other case —
     * unknown device, signed out, other account, revoked — is the same {@code false}.
     */
    public boolean mayConnect(UUID phoneId, UUID desktopId) {
        if (phoneId == null || desktopId == null) {
            return false;
        }
        Optional<UUID> phoneUser = devices.findById(phoneId).map(Device::userId);
        Optional<UUID> desktopUser = devices.findById(desktopId).map(Device::userId);
        if (phoneUser.isPresent() && desktopUser.isPresent() && phoneUser.get().equals(desktopUser.get())) {
            return true;
        }
        return pairings.verifyPairing(phoneId, desktopId).isPresent();
    }

    public void recordSessionStarted(UUID desktopId, UUID phoneId, String ip) {
        UUID userId = devices.findById(desktopId).map(Device::userId).orElse(null);
        audit.record("sessionStarted", userId, phoneId, ip);
    }
}
