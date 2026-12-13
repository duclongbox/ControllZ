#pragma once

#include <chrono>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>

#include "desktophost/transport/ice_servers.h"

namespace desktophost {

/// What a live session turned out to be, for the host UI.
struct SessionInfo {
    int width = 0;
    int height = 0;
    bool audio = false;
    /// False when the session is view-only (no injector, or no permission).
    bool input = false;
};

/// One viewer's media pipeline: capture → encode → peer connection, plus
/// input. Built when a phone connects, destroyed when it leaves, so the next
/// connection starts from a fresh encoder rather than mid-GOP.
class IHostSession {
public:
    virtual ~IHostSession() = default;

    virtual void setRemoteAnswer(const std::string& sdp) = 0;

    /// Resolves the browser's "<uuid>.local" host candidates first; see the
    /// implementation for why.
    virtual void addRemoteCandidate(const std::string& candidate, const std::string& sdpMid) = 0;

    /// The input deadman: releases buttons held by a phone that went silent.
    virtual void tick(std::chrono::steady_clock::time_point now) = 0;

    /// Releases held input and tears the pipeline down. Idempotent.
    virtual void stop() = 0;

    virtual SessionInfo info() const = 0;
};

/// How a session talks back to whoever owns it. All of these may be called
/// from capture, encoder or transport threads.
struct SessionTransport {
    std::function<void(const std::string& sdp)> sendOffer;
    std::function<void(const std::string& candidate, const std::string& sdpMid)> sendCandidate;
    /// The peer connection reached `connected`: media is flowing.
    std::function<void()> onConnected;
    /// ICE failed; the session is dead but still has to be stopped.
    std::function<void()> onFailed;
    /// The TURN relay this session was started with; empty for direct-only.
    std::vector<TurnServer> relayServers;
};

struct MediaSessionConfig {
    uint32_t displayId = 0;
    int maxWidth = 1920;
    int maxHeight = 1080;
    int fps = 60;
    int bitrateBps = 8'000'000;
    bool showsCursor = true;
    /// Synthetic frames instead of the screen; needs no capture permission.
    bool testPattern = false;
    /// Raw --stun value: comma-separated list, "none", or empty for the
    /// built-in list in peer_connection.h.
    std::string stunUrl;
    bool input = true;
    bool audio = true;
    int audioBitrateBps = 128'000;
};

/// Builds a session for an incoming `sessionStarted`, or returns null after
/// logging why it could not start (no backend, capture refused, ...).
using SessionFactory =
    std::function<std::shared_ptr<IHostSession>(const std::string& sessionId, SessionTransport)>;

SessionFactory makeMediaSessionFactory(MediaSessionConfig config);

}  // namespace desktophost
