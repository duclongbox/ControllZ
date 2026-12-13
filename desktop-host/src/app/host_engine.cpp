#include "desktophost/app/host_engine.h"

#include <cstdio>
#include <utility>

namespace desktophost {

std::string formatPairCode(const std::string& code) {
    // Sent as eight characters with no separator; shown as two groups of four,
    // which is what the phone's code entry draws too.
    return code.size() == 8 ? code.substr(0, 4) + "-" + code.substr(4) : code;
}

HostEngine::HostEngine(HostEngineConfig config, std::unique_ptr<ISignalingClient> signaling,
                       SessionFactory sessions)
    : config_(std::move(config)), signaling_(std::move(signaling)), sessions_(std::move(sessions)) {
    state_.displayName = config_.displayName;
}

HostEngine::~HostEngine() { shutdown(); }

void HostEngine::setListener(Listener listener) {
    std::lock_guard<std::mutex> lock(mutex_);
    listener_ = std::move(listener);
}

HostState HostEngine::state() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return state_;
}

void HostEngine::notify() {
    Listener listener;
    HostState snapshot;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        listener = listener_;
        snapshot = state_;
    }
    if (listener) {
        listener(snapshot);
    }
}

std::string HostEngine::displayNameOf(const std::string& deviceId) const {
    for (const AccountDevice& device : state_.devices) {
        if (device.deviceId == deviceId) {
            return device.displayName;
        }
    }
    return {};
}

Status HostEngine::connect() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (shuttingDown_) {
            return Status::error("host is shutting down");
        }
        state_.phase = HostPhase::connecting;
        nextReconnectAt_ = Clock::time_point::max();
        ++generation_;
    }
    notify();

    Status status = signaling_->connect(makeCallbacks(generation_));
    if (status.failed()) {
        // A half-open socket would make the next connect() refuse with
        // "already connected".
        signaling_->close();
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.phase = HostPhase::offline;
            state_.lastError = status.message();
            nextReconnectAt_ = Clock::now() + config_.reconnectDelay;
        }
        notify();
        return status;
    }

    {
        std::lock_guard<std::mutex> lock(mutex_);
        state_.phase = HostPhase::online;
        state_.lastError.clear();
        nextPairCodeAt_ = Clock::now() + config_.pairCodeRefresh;
    }
    // Always offer a code: a desktop with no way to show one is a desktop no
    // phone from another account can ever reach.
    signaling_->requestPairCode();
    notify();
    return status;
}

SignalingCallbacks HostEngine::makeCallbacks(unsigned generation) {
    SignalingCallbacks callbacks;
    callbacks.onRegistered = [this](const std::string& deviceId) {
        std::printf("registered with the signaling server as %s\n", deviceId.c_str());
        std::lock_guard<std::mutex> lock(mutex_);
        state_.deviceId = deviceId;
    };
    callbacks.onAuthenticated = [this](const std::string& deviceId) {
        std::printf("authenticated as %s\n", deviceId.c_str());
        std::lock_guard<std::mutex> lock(mutex_);
        state_.deviceId = deviceId;
    };
    // Signed out, the desktop shows a link instead of waiting: opening it in a
    // browser where the user is signed in adds this desktop to their account,
    // and every phone in that account can then connect with no code.
    callbacks.onAccountChanged = [this](const std::optional<AccountInfo>& account) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.account = account;
            if (account) {
                state_.linkUrl.clear();
                state_.linkExpiresAt.clear();
                nextLinkAt_ = Clock::time_point::max();
                nextDeviceListAt_ = Clock::now() + config_.deviceListRefresh;
            } else {
                state_.devices.clear();
                nextDeviceListAt_ = Clock::time_point::max();
                nextLinkAt_ = Clock::now() + config_.linkRefresh;
            }
        }
        if (account) {
            signaling_->requestDeviceList();
        } else {
            signaling_->requestLinkRequest();
        }
        notify();
    };
    callbacks.onLinkRequestIssued = [this](const std::string& token, const std::string& expiresAt) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.linkUrl = config_.webUrl + "/link?req=" + token;
            state_.linkExpiresAt = expiresAt;
        }
        notify();
    };
    callbacks.onDeviceList = [this](const std::vector<AccountDevice>& devices) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.devices = devices;
            if (state_.session && state_.session->peerDisplayName.empty()) {
                state_.session->peerDisplayName = displayNameOf(state_.session->peerDeviceId);
            }
        }
        notify();
    };
    callbacks.onDeviceRemoved = [this](const std::string& deviceId) {
        bool self = false;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            self = deviceId == state_.deviceId;
            std::erase_if(state_.devices,
                          [&](const AccountDevice& d) { return d.deviceId == deviceId; });
            if (self) {
                // The server closes the connection next; the reconnect then
                // finds this identity gone and enrols afresh, signed out.
                state_.account.reset();
                state_.devices.clear();
            }
        }
        notify();
    };
    callbacks.onPairCodeIssued = [this](const std::string& code, const std::string& expiresAt) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.pairCode = code;
            state_.pairCodeExpiresAt = expiresAt;
        }
        notify();
    };
    callbacks.onPaired = [this](const std::string& peerDeviceId, const std::string& peerName) {
        std::printf("paired with %s (%s)\n", peerName.empty() ? "a phone" : peerName.c_str(),
                    peerDeviceId.c_str());
        // The code that was just redeemed is spent. Issue the next one now, so
        // pairing a second device never means restarting the host.
        requestNewPairCode();
    };
    callbacks.onSessionStarted = [this](const std::string& sessionId,
                                        const std::string& peerDeviceId,
                                        const std::vector<TurnServer>& relay) {
        onSessionStarted(sessionId, peerDeviceId, relay);
    };
    callbacks.onSdpAnswer = [this](const std::string& sessionId, const std::string& sdp) {
        std::shared_ptr<IHostSession> session;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (state_.session && state_.session->id == sessionId) session = live_;
        }
        if (session) session->setRemoteAnswer(sdp);
    };
    callbacks.onIceCandidate = [this](const std::string& sessionId, const std::string& candidate,
                                      const std::string& sdpMid) {
        std::shared_ptr<IHostSession> session;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (state_.session && state_.session->id == sessionId) session = live_;
        }
        if (session) session->addRemoteCandidate(candidate, sdpMid);
    };
    callbacks.onPeerDisconnected = [this](const std::string& sessionId) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (!state_.session || state_.session->id != sessionId) return;
        }
        std::printf("session %s: phone disconnected\n", sessionId.c_str());
        endCurrentSession();
        // The code on screen has been ageing through the whole session and is
        // usually expired by now; the next phone must not wait for the timer.
        requestNewPairCode();
    };
    callbacks.onError = [this](const std::string& code, const std::string& message) {
        std::fprintf(stderr, "signaling error: %s (%s)\n", message.c_str(), code.c_str());
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.lastError = message;
        }
        notify();
    };
    callbacks.onClosed = [this, generation](const Status& status) {
        bool reconnect = false;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            // A close reported late by an earlier connection must not tear
            // down the one that replaced it.
            reconnect = !shuttingDown_ && generation == generation_;
            if (reconnect) {
                state_.phase = HostPhase::offline;
                state_.lastError =
                    status.failed() ? status.message() : "connection to the server closed";
                state_.pairCode.clear();
                state_.linkUrl.clear();
                nextReconnectAt_ = Clock::now() + config_.reconnectDelay;
                nextPairCodeAt_ = Clock::time_point::max();
                nextLinkAt_ = Clock::time_point::max();
                nextDeviceListAt_ = Clock::time_point::max();
            }
        }
        if (!reconnect) return;
        std::fprintf(stderr, "signaling connection lost; retrying\n");
        // No signaling means no ICE restarts and no way to end cleanly, so a
        // session does not outlive its connection.
        endCurrentSession();
    };
    return callbacks;
}

void HostEngine::onSessionStarted(const std::string& sessionId, const std::string& peerDeviceId,
                                  const std::vector<TurnServer>& relay) {
    std::printf("session %s: phone %s connected\n", sessionId.c_str(), peerDeviceId.c_str());

    SessionTransport transport;
    transport.relayServers = relay;
    transport.sendOffer = [this, sessionId](const std::string& sdp) {
        signaling_->sendOffer(sessionId, sdp);
    };
    transport.sendCandidate = [this, sessionId](const std::string& candidate,
                                                const std::string& mid) {
        signaling_->sendIceCandidate(sessionId, candidate, mid);
    };
    transport.onConnected = [this, sessionId] {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (!state_.session || state_.session->id != sessionId) return;
            state_.session->connected = true;
        }
        notify();
    };
    transport.onFailed = [this, sessionId] {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (!state_.session || state_.session->id != sessionId) return;
            state_.session->connected = false;
            state_.lastError = "No network route to the phone (ICE failed)";
        }
        notify();
    };

    // Built without the lock: starting capture can take a while.
    std::shared_ptr<IHostSession> session = sessions_ ? sessions_(sessionId, transport) : nullptr;
    if (!session) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            state_.lastError = "Could not start screen capture for the session";
        }
        // The phone would otherwise sit on "Connecting" until it gives up.
        signaling_->endSession(sessionId);
        notify();
        return;
    }

    std::shared_ptr<IHostSession> previous;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        previous = std::move(live_);
        live_ = session;
        ActiveSession active;
        active.id = sessionId;
        active.peerDeviceId = peerDeviceId;
        active.peerDisplayName = displayNameOf(peerDeviceId);
        active.startedAt = std::chrono::system_clock::now();
        active.info = session->info();
        state_.session = active;
    }
    if (previous) previous->stop();
    notify();
}

void HostEngine::endCurrentSession() {
    std::shared_ptr<IHostSession> session;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        session = std::move(live_);
        live_.reset();
        state_.session.reset();
    }
    if (session) session->stop();
    notify();
}

void HostEngine::stopSession() {
    std::string sessionId;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!state_.session) return;
        sessionId = state_.session->id;
    }
    signaling_->endSession(sessionId);
    endCurrentSession();
    requestNewPairCode();
}

void HostEngine::refreshDevices() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!state_.account) return;
        nextDeviceListAt_ = Clock::now() + config_.deviceListRefresh;
    }
    signaling_->requestDeviceList();
}

void HostEngine::removeDevice(const std::string& deviceId) {
    if (deviceId.empty()) return;
    signaling_->removeDevice(deviceId);
}

void HostEngine::signOut() {
    std::string self;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!state_.account) return;
        self = state_.deviceId;
    }
    removeDevice(self);
}

void HostEngine::requestNewLink() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (state_.account || state_.phase != HostPhase::online) return;
        nextLinkAt_ = Clock::now() + config_.linkRefresh;
    }
    signaling_->requestLinkRequest();
}

void HostEngine::requestNewPairCode() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (state_.phase != HostPhase::online) return;
        nextPairCodeAt_ = Clock::now() + config_.pairCodeRefresh;
    }
    signaling_->requestPairCode();
}

void HostEngine::tick(Clock::time_point now) {
    std::shared_ptr<IHostSession> session;
    bool reconnect = false;
    bool pairCode = false;
    bool link = false;
    bool devices = false;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (shuttingDown_) return;
        session = live_;
        if (state_.phase == HostPhase::offline && now >= nextReconnectAt_) {
            reconnect = true;
            nextReconnectAt_ = Clock::time_point::max();
        }
        if (state_.phase == HostPhase::online) {
            // Refreshed during a live session too. Issuing a code replaces the
            // previous one server-side, so this is free, and it keeps the code
            // valid for a second phone the moment the first one leaves.
            if (now >= nextPairCodeAt_) {
                pairCode = true;
                nextPairCodeAt_ = now + config_.pairCodeRefresh;
            }
            if (!state_.account && now >= nextLinkAt_) {
                link = true;
                nextLinkAt_ = now + config_.linkRefresh;
            }
            if (state_.account && now >= nextDeviceListAt_) {
                devices = true;
                nextDeviceListAt_ = now + config_.deviceListRefresh;
            }
        }
    }
    if (session) session->tick(now);
    if (pairCode) signaling_->requestPairCode();
    if (link) signaling_->requestLinkRequest();
    if (devices) signaling_->requestDeviceList();
    if (reconnect) {
        std::printf("reconnecting to the signaling server\n");
        // The dead socket is still held by the client; release it here, on
        // this thread, rather than inside its own close callback.
        signaling_->close();
        (void)connect();
    }
}

void HostEngine::startTimers() {
    std::lock_guard<std::mutex> lock(timerMutex_);
    if (timer_.joinable()) return;
    timerStop_ = false;
    timer_ = std::thread([this] {
        std::unique_lock<std::mutex> lock(timerMutex_);
        while (!timerStop_) {
            timerWake_.wait_for(lock, std::chrono::milliseconds(100));
            if (timerStop_) break;
            lock.unlock();
            tick(Clock::now());
            lock.lock();
        }
    });
}

void HostEngine::shutdown() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (shuttingDown_) return;
        shuttingDown_ = true;
    }
    {
        std::lock_guard<std::mutex> lock(timerMutex_);
        timerStop_ = true;
    }
    timerWake_.notify_all();
    if (timer_.joinable()) timer_.join();

    std::string sessionId;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (state_.session) sessionId = state_.session->id;
    }
    // Tell the phone, so it shows "session ended" rather than a frozen frame.
    if (!sessionId.empty()) signaling_->endSession(sessionId);
    endCurrentSession();
    signaling_->close();
}

}  // namespace desktophost
