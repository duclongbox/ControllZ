#include "desktophost/app/media_session.h"

#include <atomic>
#include <cctype>
#include <cstdio>
#include <mutex>
#include <optional>
#include <thread>
#include <utility>
#include <vector>

#include "desktophost/capture/screen_capturer.h"
#include "desktophost/capture/test_pattern_capturer.h"
#include "desktophost/encode/audio_encoder.h"
#include "desktophost/encode/video_encoder.h"
#include "desktophost/input/input_injector.h"
#include "desktophost/input/input_protocol.h"
#include "desktophost/input/input_router.h"
#include "desktophost/input/keyboard_router.h"
#include "desktophost/transport/mdns_candidate.h"
#include "desktophost/transport/peer_connection.h"

namespace desktophost {
namespace {

/// Splits a comma-separated list, trimming surrounding spaces and dropping
/// empty fields, so "a, b," yields {"a", "b"}.
std::vector<std::string> splitList(const std::string& value) {
    std::vector<std::string> out;
    std::size_t start = 0;
    while (start <= value.size()) {
        const std::size_t comma = value.find(',', start);
        const std::size_t end = comma == std::string::npos ? value.size() : comma;
        std::size_t first = start;
        std::size_t last = end;
        while (first < last && std::isspace(static_cast<unsigned char>(value[first]))) ++first;
        while (last > first && std::isspace(static_cast<unsigned char>(value[last - 1]))) --last;
        if (last > first) out.push_back(value.substr(first, last - first));
        if (comma == std::string::npos) break;
        start = comma + 1;
    }
    return out;
}

/// Everything one viewer owns.
class MediaSession final : public IHostSession,
                           public std::enable_shared_from_this<MediaSession> {
public:
    explicit MediaSession(std::string id) : id_(std::move(id)) {}
    ~MediaSession() override { stop(); }

    /// Builds the pipeline in dependency order: capture first (it decides the
    /// resolution), then the encoder, then the peer connection whose offer
    /// starts ICE. False after logging why.
    bool start(const MediaSessionConfig& config, SessionTransport transport);

    void setRemoteAnswer(const std::string& sdp) override {
        if (auto* peer = livePeer_.load()) {
            peer->setRemoteDescription(sdp, "answer");
        }
    }

    void addRemoteCandidate(const std::string& candidate, const std::string& sdpMid) override {
        std::printf("  ice remote < %s\n", candidate.c_str());

        // A browser hides the phone's local IP behind a random "<uuid>.local"
        // name, which libjuice discards outright. Resolving it restores the
        // one pair that works when both peers sit behind the same router.
        // Resolution talks to mDNSResponder and can take a moment, and this
        // runs on the signaling socket's thread, so it goes to a worker: the
        // shared_ptr keeps the session alive for as long as that worker needs.
        if (candidate.find(".local") != std::string::npos) {
            std::thread([self = shared_from_this(), candidate, sdpMid] {
                const std::optional<std::string> resolved =
                    resolveMdnsCandidate(candidate, resolveHostAddress);
                if (!resolved) {
                    std::fprintf(stderr,
                                 "  ice remote < ^ mDNS name did not resolve; dropping this\n"
                                 "                host candidate. Same-network pairing now\n"
                                 "                relies on the phone reaching *our* host\n"
                                 "                candidate.\n");
                    return;
                }
                std::printf("  ice remote < ^ resolved to %s\n", resolved->c_str());
                if (auto* peer = self->livePeer_.load()) {
                    peer->addRemoteCandidate(*resolved, sdpMid);
                }
            }).detach();
            return;
        }
        if (auto* peer = livePeer_.load()) {
            peer->addRemoteCandidate(candidate, sdpMid);
        }
    }

    // The deadman. A live session repairs a lost pointerUp within a frame
    // from the button mask on the next move; this is for when the samples
    // stop altogether — the phone locked, the network dropped — and there is
    // nothing left to repair against.
    void tick(std::chrono::steady_clock::time_point now) override {
        if (auto* router = liveRouter_.load()) {
            router->tick(now);
        }
    }

    void stop() override;

    SessionInfo info() const override { return info_; }

private:
    std::string id_;
    SessionInfo info_;
    std::once_flag stopped_;

    std::unique_ptr<IScreenCapturer> capturer_;
    std::unique_ptr<IVideoEncoder> encoder_;
    // Null when audio is off or could not start; the session is then
    // video-only and the offer carries no audio m-line.
    std::unique_ptr<IAudioEncoder> audioEncoder_;
    std::unique_ptr<IPeerConnection> peer_;
    std::unique_ptr<IInputInjector> injector_;
    std::unique_ptr<InputRouter> router_;
    // Same injector, separate router: keys arrive on their own ordered,
    // reliable channel and need none of the pointer router's repair logic.
    std::unique_ptr<KeyboardRouter> keyboard_;

    // Published only once each stage is running; the capture and encoder
    // threads read these rather than the unique_ptrs, which start() is still
    // assigning.
    std::atomic<IVideoEncoder*> liveEncoder_{nullptr};
    std::atomic<IAudioEncoder*> liveAudioEncoder_{nullptr};
    std::atomic<IPeerConnection*> livePeer_{nullptr};
    // Read by libdatachannel's thread on every input message and by the
    // engine's deadman tick.
    std::atomic<InputRouter*> liveRouter_{nullptr};
    std::atomic<KeyboardRouter*> liveKeyboard_{nullptr};
};

bool MediaSession::start(const MediaSessionConfig& config, SessionTransport transport) {
    CaptureConfig capture;
    capture.displayId = config.displayId;
    capture.maxWidth = config.maxWidth;
    capture.maxHeight = config.maxHeight;
    capture.maxFps = config.fps;
    capture.showsCursor = config.showsCursor;
    capture.captureAudio = config.audio;

    capturer_ = config.testPattern ? makeTestPatternCapturer(capture) : makeScreenCapturer(capture);
    if (!capturer_) {
        std::fprintf(stderr, "no screen capture backend on this platform\n");
        return false;
    }

    // Audio encoder before capture starts, so whether to ask the capturer for
    // audio at all is known. It is synchronous and needs nothing from
    // capture, so there is no ordering cost. Callbacks capture `this` raw:
    // stop() unpublishes and joins every producer before members go.
    if (config.audio) {
        AudioEncoderConfig audioConfig;
        audioConfig.bitrateBps = config.audioBitrateBps;
        audioEncoder_ = makeOpusAudioEncoder(audioConfig);
        auto audioStatus = audioEncoder_->start([this](const EncodedAudioFrame& frame) {
            if (auto* peer = livePeer_.load()) {
                peer->sendAudio(frame);
            }
        });
        if (audioStatus.failed()) {
            std::fprintf(stderr, "audio encoder failed to start, session is video-only: %s\n",
                         audioStatus.message().c_str());
            audioEncoder_.reset();
        }
    }

    AudioCallback onAudio;
    if (audioEncoder_) {
        onAudio = [this](AudioChunk chunk) {
            if (auto* encoder = liveAudioEncoder_.load()) {
                encoder->encode(chunk);
            }
        };
    }

    auto captureStatus = capturer_->start(
        [this](PlatformFrame frame) {
            if (auto* encoder = liveEncoder_.load()) {
                encoder->encode(std::move(frame));
            }
        },
        [](const Status& status) {
            std::fprintf(stderr, "capture error: %s\n", status.message().c_str());
        },
        std::move(onAudio));
    if (captureStatus.failed()) {
        std::fprintf(stderr, "capture failed to start: %s\n", captureStatus.message().c_str());
        return false;
    }

    EncoderConfig encoderConfig;
    encoderConfig.width = capturer_->width();
    encoderConfig.height = capturer_->height();
    encoderConfig.fps = config.fps;
    encoderConfig.bitrateBps = config.bitrateBps;

    encoder_ = makeVideoEncoder(encoderConfig);
    if (!encoder_) {
        std::fprintf(stderr, "no video encoder backend on this platform\n");
        return false;
    }
    auto encoderStatus = encoder_->start([this](const EncodedFrame& frame) {
        if (auto* peer = livePeer_.load()) {
            peer->sendFrame(frame);
        }
    });
    if (encoderStatus.failed()) {
        std::fprintf(stderr, "encoder failed to start: %s\n", encoderStatus.message().c_str());
        return false;
    }

    // Input is set up before the offer, because whether the offer carries an
    // SCTP m-line at all depends on whether this side can inject: a channel
    // the host would only ever ignore is worse than no channel, since the
    // phone would show a live cursor that does nothing.
    if (config.input) {
        injector_ = makeInputInjector(config.displayId);
        if (!injector_) {
            std::fprintf(stderr, "no input backend on this platform — view-only session\n");
        } else if (!inputInjectionPermitted(false)) {
            std::fprintf(stderr,
                         "Accessibility permission missing — view-only session. Grant it in\n"
                         "System Settings > Privacy & Security > Accessibility, then "
                         "reconnect.\n");
            injector_.reset();
        } else {
            router_ = std::make_unique<InputRouter>(injector_.get());
            keyboard_ = std::make_unique<KeyboardRouter>(injector_.get());
        }
    }

    PeerConnectionConfig peerConfig;
    if (config.stunUrl == "none") {
        peerConfig.iceServers.clear();
    } else if (!config.stunUrl.empty()) {
        peerConfig.iceServers = splitList(config.stunUrl);
    }
    // `--stun none` asks for host candidates only (a same-network test), so
    // it turns the relay off as well.
    if (config.stunUrl != "none") {
        peerConfig.turnServers = transport.relayServers;
        for (const TurnServer& turn : peerConfig.turnServers) {
            std::printf("relay available: %s:%u\n", turn.host.c_str(),
                        static_cast<unsigned>(turn.port));
        }
    }
    peerConfig.bitrateKbps = config.bitrateBps / 1000;
    peerConfig.enableAudio = audioEncoder_ != nullptr;
    peerConfig.audioBitrateKbps = config.audioBitrateBps / 1000;
    peerConfig.enableInputChannel = router_ != nullptr;
    // Tells the phone which OS it is typing into, so it can swap Cmd and Ctrl
    // before sending. The host maps by position and never remaps.
    peerConfig.keyChannelHello = encodeHostInfo(currentHostPlatform());

    peer_ = makePeerConnection(peerConfig);

    PeerConnectionCallbacks peerCallbacks;
    peerCallbacks.onLocalDescription = [send = transport.sendOffer](const std::string& sdp,
                                                                    const std::string& type) {
        if (type == "offer" && send) {
            send(sdp);
        }
    };
    peerCallbacks.onLocalCandidate = [send = transport.sendCandidate](const std::string& candidate,
                                                                      const std::string& mid) {
        std::printf("  ice local  > %s\n", candidate.c_str());
        if (send) {
            send(candidate, mid);
        }
    };
    peerCallbacks.onStateChange = [this, onConnected = transport.onConnected,
                                   onFailed = transport.onFailed](PeerState state) {
        switch (state) {
            case PeerState::connected:
                std::printf("session %s: peer connected\n", id_.c_str());
                // The viewer cannot decode a thing until an IDR arrives, and
                // the encoder emits none on its own. Everything sent before
                // the track opened was dropped, so ask now.
                if (auto* encoder = liveEncoder_.load()) {
                    encoder->forceKeyframe();
                }
                if (onConnected) onConnected();
                break;
            case PeerState::failed:
                std::fprintf(stderr, "session %s: ICE failed — no route to the phone\n",
                             id_.c_str());
                if (onFailed) onFailed();
                break;
            default:
                break;
        }
    };
    peerCallbacks.onKeyframeRequest = [this] {
        if (auto* encoder = liveEncoder_.load()) {
            encoder->forceKeyframe();
        }
    };
    // Injected straight from libdatachannel's thread. CGEventPost does not
    // block, so a worker thread in between would add a queue and a frame of
    // latency to buy nothing; a backend that can block needs one.
    peerCallbacks.onInputMessage = [this](std::string message) {
        if (auto* router = liveRouter_.load()) {
            router->handleMessage(message, std::chrono::steady_clock::now());
        }
    };
    peerCallbacks.onInputChannelClosed = [this] {
        if (auto* router = liveRouter_.load()) {
            router->releaseAll();
        }
    };
    peerCallbacks.onKeyMessage = [this](std::string message) {
        if (auto* keyboard = liveKeyboard_.load()) {
            keyboard->handleMessage(message);
        }
    };
    peerCallbacks.onKeyChannelClosed = [this] {
        if (auto* keyboard = liveKeyboard_.load()) {
            keyboard->releaseAll();
        }
    };

    if (auto status = peer_->start(std::move(peerCallbacks)); status.failed()) {
        std::fprintf(stderr, "transport failed to start: %s\n", status.message().c_str());
        return false;
    }

    livePeer_.store(peer_.get());
    liveEncoder_.store(encoder_.get());
    liveAudioEncoder_.store(audioEncoder_.get());
    liveRouter_.store(router_.get());
    liveKeyboard_.store(keyboard_.get());

    info_.width = capturer_->width();
    info_.height = capturer_->height();
    info_.audio = audioEncoder_ != nullptr;
    info_.input = router_ != nullptr;
    std::printf("session %s: streaming %dx%d, audio %s, input %s\n", id_.c_str(), info_.width,
                info_.height, info_.audio ? "on" : "off", info_.input ? "enabled" : "disabled");
    return true;
}

void MediaSession::stop() {
    std::call_once(stopped_, [this] {
        // Unpublish first so in-flight frames stop reaching a closing encoder.
        liveEncoder_.store(nullptr);
        liveAudioEncoder_.store(nullptr);
        livePeer_.store(nullptr);
        liveRouter_.store(nullptr);
        liveKeyboard_.store(nullptr);

        // Before the peer connection goes: no pointerUp can arrive after this,
        // so anything still held has to be let go here or the desktop is left
        // with a stuck mouse button and no way to hear about it. Keys first,
        // so a held Shift is not still down when the button releases.
        if (keyboard_) keyboard_->releaseAll();
        if (router_) router_->releaseAll();

        // Capture first: once it has returned no frame or audio callback is
        // running, so the encoders can go.
        if (capturer_) capturer_->stop();
        if (encoder_) encoder_->stop();
        if (audioEncoder_) audioEncoder_->stop();
        if (peer_) peer_->close();
    });
}

}  // namespace

SessionFactory makeMediaSessionFactory(MediaSessionConfig config) {
    return [config](const std::string& sessionId,
                    SessionTransport transport) -> std::shared_ptr<IHostSession> {
        auto session = std::make_shared<MediaSession>(sessionId);
        if (!session->start(config, std::move(transport))) {
            session->stop();
            return nullptr;
        }
        return session;
    };
}

}  // namespace desktophost
