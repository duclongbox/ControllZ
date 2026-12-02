package com.remotehost.signaling.message;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.remotehost.signaling.domain.DeviceType;
import com.remotehost.signaling.domain.User;
import com.remotehost.signaling.ice.IceServer;

/**
 * The complete signaling message catalog.
 * <p>
 * Every message on the wire is a JSON object discriminated by a {@code type} property, with
 * camelCase fields so TypeScript and Jackson both map them without remapping annotations. Jackson
 * writes and consumes {@code type} itself, so the records below carry payload fields only.
 * <p>
 * One hierarchy covers both directions: {@code sdpOffer}, {@code sdpAnswer}, {@code
 * iceCandidate} and {@code echo} genuinely travel both ways. A client that sends a server-only
 * message simply falls through to the handler's rejection path.
 * <p>
 * The server never inspects the {@code sdp} or {@code candidate} strings — they are opaque blobs
 * relayed verbatim, which is what keeps media off our infrastructure (CLAUDE.md).
 */
@JsonTypeInfo(use = JsonTypeInfo.Id.NAME, include = JsonTypeInfo.As.PROPERTY, property = "type")
@JsonSubTypes({
        // client -> server
        @JsonSubTypes.Type(value = SignalingMessage.Register.class, name = "register"),
        @JsonSubTypes.Type(value = SignalingMessage.Authenticate.class, name = "authenticate"),
        @JsonSubTypes.Type(value = SignalingMessage.PairCodeRequest.class, name = "pairCodeRequest"),
        @JsonSubTypes.Type(value = SignalingMessage.PairCodeSubmit.class, name = "pairCodeSubmit"),
        @JsonSubTypes.Type(value = SignalingMessage.ConnectRequest.class, name = "connectRequest"),
        @JsonSubTypes.Type(value = SignalingMessage.EndSession.class, name = "endSession"),
        @JsonSubTypes.Type(value = SignalingMessage.Heartbeat.class, name = "heartbeat"),
        @JsonSubTypes.Type(value = SignalingMessage.AuthNonceRequest.class, name = "authNonceRequest"),
        @JsonSubTypes.Type(value = SignalingMessage.SignInWithGoogle.class, name = "signInWithGoogle"),
        @JsonSubTypes.Type(value = SignalingMessage.ListDevices.class, name = "listDevices"),
        @JsonSubTypes.Type(value = SignalingMessage.RemoveDevice.class, name = "removeDevice"),
        @JsonSubTypes.Type(value = SignalingMessage.LinkRequestCreate.class, name = "linkRequestCreate"),
        @JsonSubTypes.Type(value = SignalingMessage.LinkRequestLookup.class, name = "linkRequestLookup"),
        @JsonSubTypes.Type(value = SignalingMessage.LinkRequestApprove.class, name = "linkRequestApprove"),
        // server -> client
        @JsonSubTypes.Type(value = SignalingMessage.Registered.class, name = "registered"),
        @JsonSubTypes.Type(value = SignalingMessage.Authenticated.class, name = "authenticated"),
        @JsonSubTypes.Type(value = SignalingMessage.PairCodeIssued.class, name = "pairCodeIssued"),
        @JsonSubTypes.Type(value = SignalingMessage.PairedConfirmed.class, name = "pairedConfirmed"),
        @JsonSubTypes.Type(value = SignalingMessage.ConnectRejected.class, name = "connectRejected"),
        @JsonSubTypes.Type(value = SignalingMessage.SessionStarted.class, name = "sessionStarted"),
        @JsonSubTypes.Type(value = SignalingMessage.PeerDisconnected.class, name = "peerDisconnected"),
        @JsonSubTypes.Type(value = SignalingMessage.HeartbeatAck.class, name = "heartbeatAck"),
        @JsonSubTypes.Type(value = SignalingMessage.AuthNonce.class, name = "authNonce"),
        @JsonSubTypes.Type(value = SignalingMessage.SignedIn.class, name = "signedIn"),
        @JsonSubTypes.Type(value = SignalingMessage.DeviceList.class, name = "deviceList"),
        @JsonSubTypes.Type(value = SignalingMessage.DeviceRemoved.class, name = "deviceRemoved"),
        @JsonSubTypes.Type(value = SignalingMessage.LinkRequestIssued.class, name = "linkRequestIssued"),
        @JsonSubTypes.Type(value = SignalingMessage.LinkRequestInfo.class, name = "linkRequestInfo"),
        @JsonSubTypes.Type(value = SignalingMessage.LinkApproved.class, name = "linkApproved"),
        @JsonSubTypes.Type(value = SignalingMessage.AccountLinked.class, name = "accountLinked"),
        @JsonSubTypes.Type(value = SignalingMessage.ErrorMessage.class, name = "error"),
        // both directions
        @JsonSubTypes.Type(value = SignalingMessage.SdpOffer.class, name = "sdpOffer"),
        @JsonSubTypes.Type(value = SignalingMessage.SdpAnswer.class, name = "sdpAnswer"),
        @JsonSubTypes.Type(value = SignalingMessage.IceCandidate.class, name = "iceCandidate"),
        @JsonSubTypes.Type(value = SignalingMessage.Echo.class, name = "echo"),
})
public sealed interface SignalingMessage {

    // ---------------------------------------------------------------- client -> server

    /** Enrollment. Issued once per physical device; the reply carries the only copy of the secret. */
    record Register(DeviceType deviceType, String displayName) implements SignalingMessage {
    }

    /** Every subsequent connection proves identity with the stored credential. */
    record Authenticate(UUID deviceId, String credential) implements SignalingMessage {
    }

    /** Desktop asks for an 8-character code to display for first-time pairing. */
    record PairCodeRequest() implements SignalingMessage {
    }

    /** Phone redeems a code it was shown on the desktop. */
    record PairCodeSubmit(String code) implements SignalingMessage {
    }

    /** Phone asks to start a session with a desktop it is already paired with. */
    record ConnectRequest(UUID targetDeviceId) implements SignalingMessage {
    }

    /** Either peer tears the session down deliberately. */
    record EndSession(UUID sessionId) implements SignalingMessage {
    }

    /** Liveness. Refreshes the presence entry. */
    record Heartbeat() implements SignalingMessage {
    }

    /** A single-use nonce for Google Identity Services, bound to the asking device. */
    record AuthNonceRequest() implements SignalingMessage {
    }

    record SignInWithGoogle(String idToken) implements SignalingMessage {
    }

    /** Every device in the caller's account. */
    record ListDevices() implements SignalingMessage {
    }

    /** Removes (deletes) a device from the caller's account; removing yourself is signing out. */
    record RemoveDevice(UUID deviceId) implements SignalingMessage {
    }

    /** A desktop asks for a token to open {@code /link?req=} with in the system browser. */
    record LinkRequestCreate() implements SignalingMessage {
    }

    record LinkRequestLookup(String token) implements SignalingMessage {
    }

    record LinkRequestApprove(String token) implements SignalingMessage {
    }

    // ---------------------------------------------------------------- server -> client

    /** Reply to {@code register}. {@code credential} is never retrievable again. */
    record Registered(UUID deviceId, String credential, DeviceType deviceType, Account account)
            implements
                SignalingMessage {
    }

    /** {@code account} is null until the device is signed in. */
    record Authenticated(UUID deviceId, DeviceType deviceType, Account account) implements SignalingMessage {
    }

    record PairCodeIssued(String code, Instant expiresAt) implements SignalingMessage {
    }

    /** Sent to both sides once a pairing record exists. */
    record PairedConfirmed(UUID pairingId, UUID peerDeviceId, String peerDisplayName)
            implements
                SignalingMessage {
    }

    /**
     * Uniform rejection. {@code reason} is {@code notPaired} for unknown, unpaired and revoked alike —
     * distinguishing them would let a caller enumerate which device IDs exist.
     */
    record ConnectRejected(String reason) implements SignalingMessage {
    }

    /**
     * Both peers receive this; {@code role} tells each one which side it is. {@code iceServers} is
     * the session's TURN relay list with its short-lived credentials, or null when no relay is
     * configured.
     */
    record SessionStarted(UUID sessionId, UUID peerDeviceId, DeviceType role, List<IceServer> iceServers)
            implements
                SignalingMessage {
    }

    record PeerDisconnected(UUID sessionId) implements SignalingMessage {
    }

    record HeartbeatAck(Instant serverTime) implements SignalingMessage {
    }

    record ErrorMessage(String code, String message) implements SignalingMessage {
    }

    record AuthNonce(String nonce, Instant expiresAt) implements SignalingMessage {
    }

    record SignedIn(Account account) implements SignalingMessage {
    }

    record DeviceList(List<AccountDevice> devices) implements SignalingMessage {
    }

    /** To the requester once a device is gone, and to that device just before it is disconnected. */
    record DeviceRemoved(UUID deviceId) implements SignalingMessage {
    }

    record LinkRequestIssued(String token, Instant expiresAt) implements SignalingMessage {
    }

    record LinkRequestInfo(String token, String desktopDisplayName, Instant expiresAt)
            implements
                SignalingMessage {
    }

    record LinkApproved(UUID deviceId, String displayName) implements SignalingMessage {
    }

    /** To a desktop whose link request was approved: it is signed in from now on. */
    record AccountLinked(Account account) implements SignalingMessage {
    }

    // ---------------------------------------------------------------- payload shapes

    /** {@code shared/schemas/account.schema.json}. */
    record Account(UUID userId, String displayName, String email) {
        public static Account of(User user) {
            return user == null ? null : new Account(user.id(), user.displayName(), user.email());
        }
    }

    /** {@code shared/schemas/accountDevice.schema.json}. */
    record AccountDevice(
            UUID deviceId,
            DeviceType deviceType,
            String displayName,
            boolean online,
            Instant lastSeenAt,
            boolean thisDevice) {
    }

    // ---------------------------------------------------------------- both directions

    record SdpOffer(UUID sessionId, String sdp) implements SignalingMessage {
    }

    record SdpAnswer(UUID sessionId, String sdp) implements SignalingMessage {
    }

    record IceCandidate(UUID sessionId, String candidate, String sdpMid, Integer sdpMLineIndex)
            implements
                SignalingMessage {
    }

    /** Connectivity probe: the server returns the payload unchanged. */
    record Echo(String payload) implements SignalingMessage {
    }
}
