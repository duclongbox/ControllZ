#include <atomic>
#include <cctype>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#endif

#include "desktophost/capture/screen_capturer.h"
#include "desktophost/capture/test_pattern_capturer.h"
#include "desktophost/encode/audio_encoder.h"
#include "desktophost/encode/video_encoder.h"
#include "desktophost/input/input_injector.h"
#include "desktophost/input/input_protocol.h"
#include "desktophost/input/input_router.h"
#include "desktophost/input/keyboard_router.h"
#include "desktophost/app/host_engine.h"
#include "desktophost/app/media_session.h"
#include "desktophost/shutdown_gate.h"
#include "desktophost/signaling/signaling_client.h"
#include "desktophost/transport/mdns_candidate.h"
#include "desktophost/transport/peer_connection.h"
#include "desktophost/version.h"

namespace {

struct Options {
    // Recorder mode
    std::string output = "capture.h264";
    int seconds = 10;

    // Shared
    int fps = 60;
    int bitrateBps = 8'000'000;
    int maxWidth = 1920;
    int maxHeight = 1080;
    uint32_t displayId = 0;
    bool showsCursor = true;
    bool testPattern = false;

    // Serve mode
    bool serve = false;
    std::string signalingUrl = "ws://localhost:8080/ws";
    /// The phone/web client, for the link that adds this desktop to an account.
    std::string webUrl = "http://localhost:5173";
    std::string displayName = "Desktop";
    std::string identityPath;  // empty: resolved under $HOME
    // Raw --stun value: a comma-separated list, "none" to disable STUN, or
    // empty to leave PeerConnectionConfig's built-in list untouched. Keeping
    // the default in exactly one place (peer_connection.h) stops the two
    // copies drifting apart, which is how a host ends up quietly gathering
    // against a server nobody meant to use.
    std::string stunUrl;
    bool input = true;
    // System audio alongside the video. Serve mode only: the recorder writes
    // a raw H.264 elementary stream, which has nowhere to put audio.
    bool audio = true;
    int audioBitrateBps = 128'000;
};

desktophost::ShutdownGate g_shutdown;

void onSignal(int) { g_shutdown.request(); }

#if defined(_WIN32)
// Windows delivers "the user closed the console window", log-off and shutdown
// here, on a thread of its own, and terminates the process the moment this
// returns. SIGINT's flag-and-wait-for-the-loop would never get to run the
// teardown, and the teardown is what releases any mouse button or modifier
// the phone still had held — leaving the desktop with a stuck button after
// the host is gone. So: ask the loop to stop, then wait for it to say the
// session is down. Four seconds sits inside the five Windows allows a close
// handler; the releases are the first thing teardown does, so even a
// timeout has let go of the input by the time the process is killed.
BOOL WINAPI onConsoleEvent(DWORD) {
    g_shutdown.request();
    g_shutdown.waitForDone(std::chrono::seconds(4));
    return TRUE;
}
#endif

void printUsage() {
    std::printf(
        "desktop-host %s — capture the screen and either record it or stream it.\n"
        "\n"
        "Two modes:\n"
        "  (default)  record to an Annex-B H.264 file; verify with `ffplay <file>`.\n"
        "  --serve    connect to the signaling server and stream to a paired phone.\n"
        "\n"
        "Usage: desktop-host [options]\n"
        "  --serve             stream instead of recording\n"
        "  --signaling <url>   signaling WebSocket (default: ws://localhost:8080/ws)\n"
        "  --web-url <url>     web client, for the link that adds this desktop to\n"
        "                      an account (default: http://localhost:5173)\n"
        "  --name <text>       name shown on the phone (default: Desktop)\n"
        "  --identity <path>   where the device identity is stored\n"
        "                      (default: ~/.remotehost/desktop-identity.json)\n"
        "  --stun <urls>       comma-separated STUN servers, or 'none' for host\n"
        "                      candidates only (default: Cloudflare, Google and\n"
        "                      Twilio on port 3478)\n"
        "  --no-input          stream only; refuse pointer and keyboard control\n"
        "  --no-audio          do not send the desktop's sound (serve mode)\n"
        "  --audio-bitrate <bps>  Opus target bitrate (default: 128000)\n"
        "  --record <path>     output file (default: capture.h264)\n"
        "  --seconds <n>       recording duration (default: 10)\n"
        "  --fps <n>           frame rate ceiling (default: 60)\n"
        "  --bitrate <bps>     target bitrate (default: 8000000)\n"
        "  --width <px>        max capture width (default: 1920)\n"
        "  --height <px>       max capture height (default: 1080)\n"
        "  --display <id>      display to capture, 0 for main (default: 0). macOS:\n"
        "                      CGDirectDisplayID. Windows: monitor number, from 1\n"
        "  --no-cursor         do not composite the mouse cursor\n"
        "  --test-pattern      encode a synthetic pattern instead of the screen\n"
        "                      (needs no capture permission; combine with\n"
        "                      --serve to test the browser path on its own)\n"
        "  --help              this message\n",
        desktophost::version());
}

/// Returns false on a malformed argument list, after printing why.
bool parseArgs(int argc, char** argv, Options* options, bool* shouldExit) {
    auto needsValue = [&](int i, const char* flag) {
        if (i + 1 >= argc) {
            std::fprintf(stderr, "%s requires a value\n", flag);
            return false;
        }
        return true;
    };

    for (int i = 1; i < argc; ++i) {
        const char* arg = argv[i];
        if (std::strcmp(arg, "--help") == 0 || std::strcmp(arg, "-h") == 0) {
            printUsage();
            *shouldExit = true;
            return true;
        }
        if (std::strcmp(arg, "--no-cursor") == 0) {
            options->showsCursor = false;
        } else if (std::strcmp(arg, "--test-pattern") == 0) {
            options->testPattern = true;
        } else if (std::strcmp(arg, "--no-input") == 0) {
            options->input = false;
        } else if (std::strcmp(arg, "--no-audio") == 0) {
            options->audio = false;
        } else if (std::strcmp(arg, "--audio-bitrate") == 0) {
            if (!needsValue(i, arg)) return false;
            options->audioBitrateBps = std::atoi(argv[++i]);
        } else if (std::strcmp(arg, "--serve") == 0) {
            options->serve = true;
        } else if (std::strcmp(arg, "--signaling") == 0) {
            if (!needsValue(i, arg)) return false;
            options->signalingUrl = argv[++i];
        } else if (std::strcmp(arg, "--web-url") == 0) {
            if (!needsValue(i, arg)) return false;
            options->webUrl = argv[++i];
        } else if (std::strcmp(arg, "--name") == 0) {
            if (!needsValue(i, arg)) return false;
            options->displayName = argv[++i];
        } else if (std::strcmp(arg, "--identity") == 0) {
            if (!needsValue(i, arg)) return false;
            options->identityPath = argv[++i];
        } else if (std::strcmp(arg, "--stun") == 0) {
            if (!needsValue(i, arg)) return false;
            options->stunUrl = argv[++i];
        } else if (std::strcmp(arg, "--record") == 0) {
            if (!needsValue(i, arg)) return false;
            options->output = argv[++i];
        } else if (std::strcmp(arg, "--seconds") == 0) {
            if (!needsValue(i, arg)) return false;
            options->seconds = std::atoi(argv[++i]);
        } else if (std::strcmp(arg, "--fps") == 0) {
            if (!needsValue(i, arg)) return false;
            options->fps = std::atoi(argv[++i]);
        } else if (std::strcmp(arg, "--bitrate") == 0) {
            if (!needsValue(i, arg)) return false;
            options->bitrateBps = std::atoi(argv[++i]);
        } else if (std::strcmp(arg, "--width") == 0) {
            if (!needsValue(i, arg)) return false;
            options->maxWidth = std::atoi(argv[++i]);
        } else if (std::strcmp(arg, "--height") == 0) {
            if (!needsValue(i, arg)) return false;
            options->maxHeight = std::atoi(argv[++i]);
        } else if (std::strcmp(arg, "--display") == 0) {
            if (!needsValue(i, arg)) return false;
            options->displayId = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 10));
        } else {
            std::fprintf(stderr, "unknown argument: %s\n\n", arg);
            printUsage();
            return false;
        }
    }

    if (options->seconds <= 0 || options->fps <= 0 || options->bitrateBps <= 0 ||
        options->audioBitrateBps <= 0 || options->maxWidth < 2 || options->maxHeight < 2) {
        std::fprintf(stderr, "seconds, fps, bitrates and dimensions must be positive\n");
        return false;
    }
    return true;
}

desktophost::CaptureConfig captureConfigFrom(const Options& options) {
    desktophost::CaptureConfig config;
    config.displayId = options.displayId;
    config.maxWidth = options.maxWidth;
    config.maxHeight = options.maxHeight;
    config.maxFps = options.fps;
    config.showsCursor = options.showsCursor;
    // Harmless in recorder mode: with no audio callback passed to start() the
    // capturers leave audio alone.
    config.captureAudio = options.audio;
    return config;
}

std::unique_ptr<desktophost::IScreenCapturer> makeCapturer(const Options& options) {
    const desktophost::CaptureConfig config = captureConfigFrom(options);
    return options.testPattern ? desktophost::makeTestPatternCapturer(config)
                               : desktophost::makeScreenCapturer(config);
}

// ---------------------------------------------------------------------------
// Recorder mode
// ---------------------------------------------------------------------------

int runRecord(const Options& options) {
    auto capturer = makeCapturer(options);
    if (!capturer) {
        std::fprintf(stderr, "no screen capture backend on this platform\n");
        return 1;
    }

    std::ofstream file(options.output, std::ios::binary | std::ios::trunc);
    if (!file) {
        std::fprintf(stderr, "cannot open %s for writing\n", options.output.c_str());
        return 1;
    }

    // Capture has to start before the encoder so the real dimensions are known:
    // the requested size is a ceiling, and the actual one preserves the
    // display's aspect ratio inside it.
    std::atomic<bool> failed{false};
    std::mutex writeMutex;
    uint64_t frameCount = 0;
    uint64_t keyframeCount = 0;
    uint64_t byteCount = 0;

    std::unique_ptr<desktophost::IVideoEncoder> encoder;

    // What the capture queue reads. `encoder` itself is assigned on this
    // thread while frames are already arriving, so the capture side only ever
    // sees this pointer, published once the encoder is started.
    std::atomic<desktophost::IVideoEncoder*> liveEncoder{nullptr};

    auto onError = [&](const desktophost::Status& status) {
        std::fprintf(stderr, "capture error: %s\n", status.message().c_str());
        failed.store(true);
    };

    auto onFrame = [&](desktophost::PlatformFrame frame) {
        if (auto* target = liveEncoder.load()) {
            target->encode(std::move(frame));
        }
    };

    // Probing capture dimensions requires starting the stream, so the frame
    // callback is installed first and simply drops frames until the encoder
    // is published a few milliseconds later.
    if (auto status = capturer->start(onFrame, onError); status.failed()) {
        std::fprintf(stderr, "capture failed to start: %s\n", status.message().c_str());
        return 1;
    }

    desktophost::EncoderConfig encoderConfig;
    encoderConfig.width = capturer->width();
    encoderConfig.height = capturer->height();
    encoderConfig.fps = options.fps;
    encoderConfig.bitrateBps = options.bitrateBps;

    encoder = desktophost::makeVideoEncoder(encoderConfig);
    if (!encoder) {
        std::fprintf(stderr, "no video encoder backend on this platform\n");
        capturer->stop();
        return 1;
    }

    auto onEncoded = [&](const desktophost::EncodedFrame& frame) {
        std::lock_guard<std::mutex> lock(writeMutex);
        file.write(reinterpret_cast<const char*>(frame.annexB.data()),
                   static_cast<std::streamsize>(frame.annexB.size()));
        ++frameCount;
        keyframeCount += frame.isKeyframe ? 1 : 0;
        byteCount += frame.annexB.size();
    };

    if (auto status = encoder->start(onEncoded); status.failed()) {
        std::fprintf(stderr, "encoder failed to start: %s\n", status.message().c_str());
        capturer->stop();
        return 1;
    }

    // The file has to open on an IDR or nothing downstream can start decoding.
    encoder->forceKeyframe();
    liveEncoder.store(encoder.get());

    std::printf("recording %dx%d at up to %d fps, %d kbps -> %s (%d s, Ctrl-C to stop early)\n",
                capturer->width(), capturer->height(), options.fps, options.bitrateBps / 1000,
                options.output.c_str(), options.seconds);

    const auto started = std::chrono::steady_clock::now();
    const auto deadline = started + std::chrono::seconds(options.seconds);
    while (std::chrono::steady_clock::now() < deadline && !g_shutdown.interrupted() &&
           !failed.load()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }

    // Order matters: stop() guarantees no frame callback is still inside
    // encode(), so the encoder session can be torn down safely after it.
    capturer->stop();
    encoder->stop();

    const double elapsed =
        std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();

    std::lock_guard<std::mutex> lock(writeMutex);
    file.close();

    if (frameCount == 0) {
        std::fprintf(stderr,
                     "no frames were encoded. If the screen was completely static this is "
                     "expected; otherwise check the Screen Recording permission (macOS).\n");
        return 1;
    }

    std::printf(
        "wrote %llu frames (%llu keyframes), %.2f MB in %.1fs — %.1f fps, %.2f Mbps\n"
        "verify: ffplay %s\n",
        static_cast<unsigned long long>(frameCount), static_cast<unsigned long long>(keyframeCount),
        static_cast<double>(byteCount) / (1024.0 * 1024.0), elapsed,
        static_cast<double>(frameCount) / elapsed,
        (static_cast<double>(byteCount) * 8.0) / elapsed / 1'000'000.0, options.output.c_str());

    return failed.load() ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Serve mode — the console front-end to HostEngine. The windowed app
// (src/ui/app_main.cpp) drives the same engine.
// ---------------------------------------------------------------------------

desktophost::MediaSessionConfig mediaConfigFrom(const Options& options) {
    desktophost::MediaSessionConfig config;
    config.displayId = options.displayId;
    config.maxWidth = options.maxWidth;
    config.maxHeight = options.maxHeight;
    config.fps = options.fps;
    config.bitrateBps = options.bitrateBps;
    config.showsCursor = options.showsCursor;
    config.testPattern = options.testPattern;
    config.stunUrl = options.stunUrl;
    config.input = options.input;
    config.audio = options.audio;
    config.audioBitrateBps = options.audioBitrateBps;
    return config;
}

/// Prints what changed since the last snapshot, so the console reads like the
/// log it always was rather than repeating the whole state on every tick.
class ConsoleReporter {
public:
    void report(const desktophost::HostState& state) {
        std::lock_guard<std::mutex> lock(mutex_);
        const bool signedIn = state.account.has_value();
        if (signedIn != lastSignedIn_ ||
            (signedIn && state.account->userId != lastUserId_)) {
            if (signedIn) {
                std::printf("signed in to %s's account%s%s%s\n",
                            state.account->displayName.c_str(),
                            state.account->email.empty() ? "" : " (",
                            state.account->email.c_str(), state.account->email.empty() ? "" : ")");
            }
            lastSignedIn_ = signedIn;
            lastUserId_ = signedIn ? state.account->userId : "";
        }
        if (!state.linkUrl.empty() && state.linkUrl != lastLink_) {
            std::printf("\n  not signed in. to add this desktop to your account, open:\n"
                        "  %s   (expires %s)\n\n",
                        state.linkUrl.c_str(), state.linkExpiresAt.c_str());
        }
        lastLink_ = state.linkUrl;
        if (!state.pairCode.empty() && state.pairCode != lastCode_) {
            std::printf("\n  pairing code: %s   (expires %s)\n"
                        "  enter it on a phone from another account to pair.\n\n",
                        desktophost::formatPairCode(state.pairCode).c_str(),
                        state.pairCodeExpiresAt.c_str());
        }
        lastCode_ = state.pairCode;
    }

private:
    std::mutex mutex_;
    bool lastSignedIn_ = false;
    std::string lastUserId_;
    std::string lastLink_;
    std::string lastCode_;
};

int runServe(const Options& options) {
    desktophost::SignalingConfig signalingConfig;
    signalingConfig.url = options.signalingUrl;
    signalingConfig.displayName = options.displayName;
    signalingConfig.identityPath =
        options.identityPath.empty() ? desktophost::defaultIdentityPath() : options.identityPath;

    auto signaling = desktophost::makeSignalingClient(signalingConfig);
    if (!signaling) {
        std::fprintf(stderr, "no signaling backend on this platform\n");
        return 1;
    }

    // Asked for once at startup, with the prompt, rather than at session start:
    // the dialog is useless the moment the user is holding the phone. This is
    // the Accessibility grant, NOT the Screen Recording one capture already
    // has — seeing the screen does not imply being allowed to click on it.
    if (options.input && !desktophost::inputInjectionPermitted(true)) {
        std::fprintf(stderr,
                     "\n  Pointer control needs the Accessibility permission.\n"
                     "  System Settings > Privacy & Security > Accessibility, then restart "
                     "this host.\n"
                     "  Launched from a terminal, the permission lands on the TERMINAL app\n"
                     "  (Terminal, iTerm, your IDE), not on desktop-host.\n"
                     "  Sessions still stream video meanwhile; they are just view-only.\n\n");
    }

    desktophost::HostEngineConfig engineConfig;
    engineConfig.webUrl = options.webUrl;
    engineConfig.displayName = options.displayName;
    desktophost::HostEngine engine(engineConfig, std::move(signaling),
                                   desktophost::makeMediaSessionFactory(mediaConfigFrom(options)));

    ConsoleReporter reporter;
    engine.setListener([&reporter](const desktophost::HostState& state) { reporter.report(state); });

    // The first connection is the one failure worth exiting on: a wrong
    // --signaling URL should say so, not retry forever. After that the engine
    // reconnects by itself.
    if (auto status = engine.connect(); status.failed()) {
        std::fprintf(stderr, "cannot reach the signaling server: %s\n", status.message().c_str());
        return 1;
    }
    engine.startTimers();

    std::printf("waiting for a phone (Ctrl-C to stop)\n");
    while (!g_shutdown.interrupted()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    engine.shutdown();
    return 0;
}

}  // namespace

int main(int argc, char** argv) {
    Options options;
    bool shouldExit = false;
    if (!parseArgs(argc, argv, &options, &shouldExit)) {
        return 2;
    }
    if (shouldExit) {
        return 0;
    }

    // Serve mode prints a pairing code and then waits, so its output has to
    // appear as it happens even when piped to a log or a pager — block
    // buffering would hold the code back until the process exits.
#if defined(_WIN32)
    // The MSVC runtime has no line buffering (_IOLBF means full buffering) and
    // treats a zero size as an invalid parameter, which aborts the process.
    std::setvbuf(stdout, nullptr, _IONBF, 0);
#else
    std::setvbuf(stdout, nullptr, _IOLBF, 0);
#endif

    std::signal(SIGINT, onSignal);
    std::signal(SIGTERM, onSignal);
#if defined(_WIN32)
    // Registered after the CRT's own SIGINT hook so it is consulted first and
    // handles Ctrl-C, Ctrl-Break and the window's close button alike.
    SetConsoleCtrlHandler(onConsoleEvent, TRUE);
#else
    // The terminal going away. Its default action is to kill the process,
    // which would skip the input release just like the Windows close button.
    std::signal(SIGHUP, onSignal);
#endif

    const int exitCode = options.serve ? runServe(options) : runRecord(options);
    // Lets a console-close handler that is waiting on us return; after this
    // nothing is held on the desktop.
    g_shutdown.markDone();
    return exitCode;
}
