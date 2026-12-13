#pragma once

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "desktophost/app/media_session.h"
#include "desktophost/signaling/signaling_client.h"
#include "desktophost/status.h"

namespace desktophost {

enum class HostPhase {
    /// Not yet connected, or reconnecting after a drop.
    connecting,
    /// Connected and identified; phones can reach this desktop.
    online,
    /// The connection dropped; a retry is scheduled.
    offline,
};

struct ActiveSession {
    std::string id;
    std::string peerDeviceId;
    /// From the account's device list when the phone is in it; else empty.
    std::string peerDisplayName;
    std::chrono::system_clock::time_point startedAt;
    SessionInfo info;
    /// ICE completed and media is flowing.
    bool connected = false;
};

/// Everything the host UI (or the console) renders. A snapshot: copied out
/// of the engine under its lock, so a listener can hold on to it freely.
struct HostState {
    HostPhase phase = HostPhase::connecting;
    std::string deviceId;
    std::string displayName;
    std::optional<AccountInfo> account;
    /// Signed out only: the page that adds this desktop to an account.
    std::string linkUrl;
    std::string linkExpiresAt;
    /// Eight characters, no separator; for pairing a phone from another account.
    std::string pairCode;
    std::string pairCodeExpiresAt;
    std::optional<ActiveSession> session;
    /// The account's devices, this one included. Empty while signed out.
    std::vector<AccountDevice> devices;
    /// The most recent refusal or connection error, for display.
    std::string lastError;
};

struct HostEngineConfig {
    /// The web client, for `<webUrl>/link?req=<token>`.
    std::string webUrl = "http://localhost:5173";
    std::string displayName = "Desktop";
    std::chrono::milliseconds reconnectDelay{5000};
    /// Codes expire after five minutes server-side; re-issued inside that.
    std::chrono::milliseconds pairCodeRefresh{std::chrono::minutes(4)};
    /// Link requests last ten minutes.
    std::chrono::milliseconds linkRefresh{std::chrono::minutes(9)};
    /// Presence in the device list goes stale without it.
    std::chrono::milliseconds deviceListRefresh{std::chrono::seconds(30)};
};

/// The desktop host's control plane, independent of any UI: one signaling
/// connection, the live session, and the timers that keep a code, a link and
/// the device list fresh. Reconnects on its own after a drop.
///
/// Threading: signaling callbacks arrive on the WebSocket thread, commands on
/// the UI thread, timers on the engine's own thread. State is guarded by one
/// mutex, and nothing — signaling, sessions or the listener — is ever called
/// while it is held, because stopping a session joins capture threads.
class HostEngine {
public:
    using Listener = std::function<void(const HostState&)>;

    HostEngine(HostEngineConfig config, std::unique_ptr<ISignalingClient> signaling,
               SessionFactory sessions);
    ~HostEngine();

    HostEngine(const HostEngine&) = delete;
    HostEngine& operator=(const HostEngine&) = delete;

    /// Called with a fresh snapshot after every change. Set before connect().
    void setListener(Listener listener);

    /// Connects once, blocking until the handshake settles. A failure leaves
    /// the engine offline with a retry scheduled; tick() makes it.
    Status connect();

    /// Runs tick() every 100 ms on the engine's own thread until shutdown().
    void startTimers();

    /// Timers, the input deadman, and reconnects. Public so tests can drive
    /// time instead of sleeping.
    void tick(std::chrono::steady_clock::time_point now);

    /// Stops any session and closes the connection. Idempotent.
    void shutdown();

    HostState state() const;

    // Commands, from the UI.
    void stopSession();
    void refreshDevices();
    void removeDevice(const std::string& deviceId);
    /// Removes this desktop from its account. The server then drops the
    /// connection; the reconnect enrols a fresh identity, signed out.
    void signOut();
    void requestNewLink();
    void requestNewPairCode();

private:
    SignalingCallbacks makeCallbacks(unsigned generation);
    void onSessionStarted(const std::string& sessionId, const std::string& peerDeviceId,
                          const std::vector<TurnServer>& relay);
    void endCurrentSession();
    void notify();
    std::string displayNameOf(const std::string& deviceId) const;

    using Clock = std::chrono::steady_clock;

    HostEngineConfig config_;
    std::unique_ptr<ISignalingClient> signaling_;
    SessionFactory sessions_;

    mutable std::mutex mutex_;
    HostState state_;
    std::shared_ptr<IHostSession> live_;
    Listener listener_;
    Clock::time_point nextPairCodeAt_ = Clock::time_point::max();
    Clock::time_point nextLinkAt_ = Clock::time_point::max();
    Clock::time_point nextDeviceListAt_ = Clock::time_point::max();
    Clock::time_point nextReconnectAt_ = Clock::time_point::max();
    bool shuttingDown_ = false;
    /// Bumped per connect(), so callbacks can tell which connection they belong to.
    unsigned generation_ = 0;

    std::thread timer_;
    std::mutex timerMutex_;
    std::condition_variable timerWake_;
    bool timerStop_ = false;
};

/// "ABCD2345" → "ABCD-2345", as both the host and the phone draw it.
std::string formatPairCode(const std::string& code);

}  // namespace desktophost
