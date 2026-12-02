package com.remotehost.signaling.domain;

import java.time.Instant;
import java.util.UUID;

/**
 * A registered desktop or phone.
 *
 * <p>
 * {@code credentialHash} is the only form of the device secret the server ever stores; the
 * plaintext is returned exactly once, at registration, and then lives in the OS keychain (desktop)
 * or IndexedDB (phone).
 *
 * <p>
 * {@code id} is a UUID rather than a short human-typeable handle on purpose: it is the value a
 * phone sends in {@code connectRequest}, and short handles would make desktops enumerable
 * (system-design.md §2.5). The pairing code is first-pairing-only.
 *
 * <p>
 * {@code userId} is null until the device is signed in to an account.
 */
public record Device(
        UUID id,
        DeviceType deviceType,
        String credentialHash,
        String displayName,
        Instant createdAt,
        Instant lastSeenAt,
        UUID userId) {

    public Device withLastSeenAt(Instant seenAt) {
        return new Device(id, deviceType, credentialHash, displayName, createdAt, seenAt, userId);
    }

    public Device withDisplayName(String newDisplayName) {
        return new Device(id, deviceType, credentialHash, newDisplayName, createdAt, lastSeenAt, userId);
    }

    public Device withUserId(UUID newUserId) {
        return new Device(id, deviceType, credentialHash, displayName, createdAt, lastSeenAt, newUserId);
    }

    public boolean isSignedIn() {
        return userId != null;
    }
}
