#pragma once

#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "desktophost/status.h"
#include "desktophost/transport/ice_servers.h"

namespace desktophost {

struct SignalingConfig {
    /// WebSocket endpoint of the signaling server, e.g. "ws://localhost:8080/ws".
    std::string url = "ws://localhost:8080/ws";

    /// Shown to the phone in the pairing and device screens.
    std::string displayName = "Desktop";

    /// Where the device identity is kept between runs. Without it every start
    /// registers a brand-new device and every phone has to pair again.
    std::string identityPath;
};

/// The account a device is signed in to (`shared/schemas/account.schema.json`).
struct AccountInfo {
    std::string userId;
    std::string displayName;
    /// Display only; empty when the provider gave none.
    std::string email;
};

/// One entry of `deviceList` (`shared/schemas/accountDevice.schema.json`).
struct AccountDevice {
    std::string deviceId;
    std::string deviceType;
    std::string displayName;
    bool online = false;
    /// ISO-8601, or empty when the device has never sent a heartbeat.
    std::string lastSeenAt;
    bool thisDevice = false;
};

/// All callbacks arrive on the WebSocket's thread and must not block.
struct SignalingCallbacks {
    /// First run only: the server issued an identity. Persisted by the client.
    std::function<void(const std::string& deviceId)> onRegistered;

    std::function<void(const std::string& deviceId)> onAuthenticated;

    /// Whether this desktop is signed in, and to which account. Fires once after
    /// the handshake (`registered`/`authenticated`) and again when a link
    /// request is approved (`accountLinked`). nullopt means signed out: ask for
    /// a link request and open its URL so the user can add this desktop.
    std::function<void(const std::optional<AccountInfo>&)> onAccountChanged;

    /// A link request to open as `<web-client>/link?req=<token>` in the system
    /// browser. Single use, ten-minute expiry.
    std::function<void(const std::string& token, const std::string& expiresAt)>
        onLinkRequestIssued;

    /// Reply to requestDeviceList(): every device in this desktop's account.
    std::function<void(const std::vector<AccountDevice>&)> onDeviceList;

    /// A device left the account. When it is this desktop, the server closes
    /// the connection next and the stored identity is no longer valid.
    std::function<void(const std::string& deviceId)> onDeviceRemoved;

    /// Eight-character code (sent without a separator) to read out to the
    /// phone, with its expiry.
    std::function<void(const std::string& code, const std::string& expiresAt)> onPairCodeIssued;

    /// A phone redeemed the code. Codes are single-use, so pairing another
    /// device needs a fresh one.
    std::function<void(const std::string& peerDeviceId, const std::string& peerDisplayName)>
        onPaired;

    /// A paired phone asked to connect; this side is the offerer. `relay` is
    /// the session's TURN servers, empty when the server has none configured.
    std::function<void(const std::string& sessionId, const std::string& peerDeviceId,
                       const std::vector<TurnServer>& relay)>
        onSessionStarted;

    std::function<void(const std::string& sessionId, const std::string& sdp)> onSdpAnswer;

    std::function<void(const std::string& sessionId, const std::string& candidate,
                       const std::string& sdpMid)>
        onIceCandidate;

    std::function<void(const std::string& sessionId)> onPeerDisconnected;

    /// A protocol-level refusal from the server (bad credential, rate limit).
    std::function<void(const std::string& code, const std::string& message)> onError;

    std::function<void(const Status&)> onClosed;
};

/// The desktop's half of the signaling protocol in `shared/schemas/`.
///
/// Deliberately message-shaped rather than transport-shaped: callers deal in
/// offers, answers and candidates, never in JSON or sockets.
class ISignalingClient {
public:
    virtual ~ISignalingClient() = default;

    /// Opens the socket and authenticates, registering first if no stored
    /// identity exists. Blocks until the server answers or refuses.
    virtual Status connect(SignalingCallbacks callbacks) = 0;

    /// Asks for a pairing code to show the user. Desktop-only message.
    virtual void requestPairCode() = 0;

    /// Asks for a link request so the user can add this desktop to their
    /// account; answered by onLinkRequestIssued.
    virtual void requestLinkRequest() = 0;

    /// Ends a live session from this side (the host's Stop button). The phone
    /// hears `peerDisconnected`; this side does not, so the caller tears its
    /// half down itself.
    virtual void endSession(const std::string& sessionId) = 0;

    /// Asks for the account's devices; answered by onDeviceList. Signed-in only.
    virtual void requestDeviceList() = 0;

    /// Removes a device from the account; answered by onDeviceRemoved.
    virtual void removeDevice(const std::string& deviceId) = 0;

    virtual void sendOffer(const std::string& sessionId, const std::string& sdp) = 0;

    virtual void sendIceCandidate(const std::string& sessionId, const std::string& candidate,
                                  const std::string& sdpMid) = 0;

    virtual void close() = 0;
};

std::unique_ptr<ISignalingClient> makeSignalingClient(const SignalingConfig& config);

/// `~/.remotehost/desktop-identity.json`. The console host and the windowed
/// app share it, so they are the same device to the server.
std::string defaultIdentityPath();

}  // namespace desktophost
