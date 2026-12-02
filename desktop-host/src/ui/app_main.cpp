// The windowed host: a webview window and a tray icon in front of the same
// HostEngine the console (`desktop-host --serve`) drives.
//
// Threads: the UI — window, tray, and every bridge call from the page — is
// the main thread. The engine reports on its own threads, so its listener
// only ever posts to the main thread. Commands go the other way through a
// worker, because stopping a session joins capture threads and must not do
// that while the main run loop is the one waiting.

#include <atomic>
#include <condition_variable>
#include <cstdio>
#include <cstring>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>

#include "webview/webview.h"

#include "desktophost/app/host_engine.h"
#include "desktophost/app/media_session.h"
#include "desktophost/input/input_injector.h"
#include "desktophost/signaling/signaling_client.h"
#include "desktophost/ui/ui_bridge.h"
#include "desktophost/version.h"
#include "platform.h"

// Where a build with no arguments connects: a packaged app is started from
// Finder or the Start menu, with no command line to carry these.
#ifndef DESKTOPHOST_DEFAULT_SIGNALING_URL
#define DESKTOPHOST_DEFAULT_SIGNALING_URL "ws://localhost:8080/ws"
#endif
#ifndef DESKTOPHOST_DEFAULT_WEB_URL
#define DESKTOPHOST_DEFAULT_WEB_URL "http://localhost:5173"
#endif

namespace desktophost::ui {
// Generated at build time from desktop-host/ui (or the fallback page).
extern const unsigned char kUiHtml[];
extern const unsigned long kUiHtmlSize;
}  // namespace desktophost::ui

namespace {

using namespace desktophost;

struct AppOptions {
    std::string signalingUrl = DESKTOPHOST_DEFAULT_SIGNALING_URL;
    std::string webUrl = DESKTOPHOST_DEFAULT_WEB_URL;
    std::string displayName;   // empty: the computer's name
    std::string identityPath;  // empty: defaultIdentityPath()
    std::string stunUrl;
    bool testPattern = false;
    /// Start in the tray without showing the window (start at login).
    bool hidden = false;
    /// Web inspector, for working on the UI.
    bool devTools = false;
};

void printUsage() {
    std::printf(
        "Remote Host %s — the desktop host, with a window.\n"
        "\n"
        "  --signaling <url>   signaling WebSocket (default: %s)\n"
        "  --web-url <url>     web client, for sign-in links (default: %s)\n"
        "  --name <text>       name shown on other devices (default: this computer's name)\n"
        "  --identity <path>   where the device identity is stored\n"
        "  --stun <urls>       comma-separated STUN servers, or 'none'\n"
        "  --test-pattern      stream a synthetic pattern instead of the screen\n"
        "  --hidden            start in the tray without opening the window\n"
        "  --dev-tools         enable the web inspector\n"
        "\n"
        "For recording to a file and the other capture options, use the console\n"
        "host: desktop-host --help\n",
        version(), DESKTOPHOST_DEFAULT_SIGNALING_URL, DESKTOPHOST_DEFAULT_WEB_URL);
}

/// Returns false on a malformed argument list, after printing why.
bool parseArgs(int argc, char** argv, AppOptions* options, bool* shouldExit) {
    auto value = [&](int* i, std::string* out) {
        if (*i + 1 >= argc) {
            std::fprintf(stderr, "%s requires a value\n", argv[*i]);
            return false;
        }
        *out = argv[++*i];
        return true;
    };
    for (int i = 1; i < argc; ++i) {
        const char* arg = argv[i];
        if (std::strcmp(arg, "--help") == 0 || std::strcmp(arg, "-h") == 0) {
            printUsage();
            *shouldExit = true;
            return true;
        }
        if (std::strcmp(arg, "--test-pattern") == 0) {
            options->testPattern = true;
        } else if (std::strcmp(arg, "--hidden") == 0) {
            options->hidden = true;
        } else if (std::strcmp(arg, "--dev-tools") == 0) {
            options->devTools = true;
        } else if (std::strcmp(arg, "--signaling") == 0) {
            if (!value(&i, &options->signalingUrl)) return false;
        } else if (std::strcmp(arg, "--web-url") == 0) {
            if (!value(&i, &options->webUrl)) return false;
        } else if (std::strcmp(arg, "--name") == 0) {
            if (!value(&i, &options->displayName)) return false;
        } else if (std::strcmp(arg, "--identity") == 0) {
            if (!value(&i, &options->identityPath)) return false;
        } else if (std::strcmp(arg, "--stun") == 0) {
            if (!value(&i, &options->stunUrl)) return false;
        } else if (std::strncmp(arg, "-psn_", 5) == 0) {
            // Older macOS passes a process serial number to apps opened from Finder.
        } else {
            std::fprintf(stderr, "unknown argument: %s\n\n", arg);
            printUsage();
            return false;
        }
    }
    return true;
}

/// Runs engine commands off the UI thread, one at a time and in order.
class Worker {
public:
    Worker() : thread_([this] { run(); }) {}

    ~Worker() { stop(); }

    void post(std::function<void()> task) {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (stopping_) return;
            tasks_.push_back(std::move(task));
        }
        wake_.notify_one();
    }

    /// Finishes what is queued, then joins. Idempotent.
    void stop() {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            stopping_ = true;
        }
        wake_.notify_one();
        if (thread_.joinable()) thread_.join();
    }

private:
    void run() {
        for (;;) {
            std::function<void()> task;
            {
                std::unique_lock<std::mutex> lock(mutex_);
                wake_.wait(lock, [this] { return stopping_ || !tasks_.empty(); });
                if (tasks_.empty()) return;
                task = std::move(tasks_.front());
                tasks_.pop_front();
            }
            task();
        }
    }

    std::mutex mutex_;
    std::condition_variable wake_;
    std::deque<std::function<void()>> tasks_;
    bool stopping_ = false;
    std::thread thread_;
};

std::string trayStatus(const HostState& state) {
    if (state.session) {
        const std::string& who = state.session->peerDisplayName;
        return "Sharing this screen with " + (who.empty() ? std::string("another device") : who);
    }
    switch (state.phase) {
        case HostPhase::connecting:
            return "Connecting…";
        case HostPhase::offline:
            return "Offline — reconnecting";
        case HostPhase::online:
            return state.account ? "Ready" : "Not signed in";
    }
    return "";
}

int runApp(const AppOptions& options) {
    SignalingConfig signalingConfig;
    signalingConfig.url = options.signalingUrl;
    signalingConfig.displayName =
        options.displayName.empty() ? ui::defaultDisplayName() : options.displayName;
    signalingConfig.identityPath =
        options.identityPath.empty() ? defaultIdentityPath() : options.identityPath;

    auto signaling = makeSignalingClient(signalingConfig);
    if (!signaling) {
        std::fprintf(stderr, "no signaling backend on this platform\n");
        return 1;
    }

    MediaSessionConfig mediaConfig;
    mediaConfig.testPattern = options.testPattern;
    mediaConfig.stunUrl = options.stunUrl;

    HostEngineConfig engineConfig;
    engineConfig.webUrl = options.webUrl;
    engineConfig.displayName = signalingConfig.displayName;
    HostEngine engine(engineConfig, std::move(signaling), makeMediaSessionFactory(mediaConfig));

    webview::webview window(options.devTools, nullptr);
    window.set_title("Remote Host");
    window.set_size(920, 600, WEBVIEW_HINT_NONE);
    window.set_size(760, 520, WEBVIEW_HINT_MIN);
    void* const native = window.window().value();
    ui::prepareWindow(native);
    if (options.hidden) {
        ui::hideWindow(native);
    }

    auto platformStatus = [&options] {
        PlatformStatus status;
        status.os = ui::osName();
        status.screenRecording = ui::screenRecordingGranted();
        status.accessibility = inputInjectionPermitted(false);
        status.startAtLoginSupported = ui::startAtLoginSupported();
        status.startAtLogin = ui::startAtLoginEnabled();
        status.version = version();
        status.signalingUrl = options.signalingUrl;
        status.webUrl = options.webUrl;
        return status;
    };
    auto snapshot = [&] { return encodeHostState(engine.state(), platformStatus()); };

    Worker commands;
    // Set once the window is going away: from then on nothing may be posted
    // to it, and engine callbacks still in flight are dropped.
    std::atomic<bool> closing{false};
    auto quit = [&] {
        closing.store(true);
        window.terminate();
    };

    ui::TrayActions trayActions;
    trayActions.open = [native] { ui::showWindow(native); };
    trayActions.stopSession = [&] { commands.post([&engine] { engine.stopSession(); }); };
    trayActions.quit = quit;
    std::unique_ptr<ui::Tray> tray = ui::makeTray(std::move(trayActions));

    // UI thread: one snapshot to the page and the tray.
    auto present = [&] {
        if (closing.load()) return;
        const HostState state = engine.state();
        tray->update(trayStatus(state), state.session.has_value());
        window.eval("window.__hostState && window.__hostState(" +
                    encodeHostState(state, platformStatus()) + ")");
    };

    engine.setListener([&](const HostState&) {
        if (closing.load()) return;
        window.dispatch(present);
    });

    // `window.host({type: ...})` from the page. Every call answers with the
    // current state; what a command changes arrives through present().
    window.bind("host", [&](const std::string& request) -> std::string {
        const auto command = parseBridgeCommand(request);
        if (!command) {
            return snapshot();
        }
        switch (command->kind) {
            case BridgeCommandKind::getState:
                break;
            case BridgeCommandKind::stopSession:
                commands.post([&engine] { engine.stopSession(); });
                break;
            case BridgeCommandKind::refreshDevices:
                commands.post([&engine] { engine.refreshDevices(); });
                break;
            case BridgeCommandKind::removeDevice:
                commands.post([&engine, id = command->deviceId] { engine.removeDevice(id); });
                break;
            case BridgeCommandKind::signOut:
                commands.post([&engine] { engine.signOut(); });
                break;
            case BridgeCommandKind::newLink:
                commands.post([&engine] { engine.requestNewLink(); });
                break;
            case BridgeCommandKind::newPairCode:
                commands.post([&engine] { engine.requestNewPairCode(); });
                break;
            case BridgeCommandKind::openLink: {
                // The page never supplies the URL: only the engine's own
                // sign-in link can be opened from here.
                const std::string url = engine.state().linkUrl;
                if (isHttpUrl(url)) {
                    ui::openInBrowser(url);
                }
                break;
            }
            case BridgeCommandKind::requestScreenRecording:
                ui::requestScreenRecording();
                break;
            case BridgeCommandKind::requestAccessibility:
                inputInjectionPermitted(true);
                break;
            case BridgeCommandKind::openScreenRecordingSettings:
                ui::openPrivacySettings(ui::PrivacyPane::screenRecording);
                break;
            case BridgeCommandKind::openAccessibilitySettings:
                ui::openPrivacySettings(ui::PrivacyPane::accessibility);
                break;
            case BridgeCommandKind::setStartAtLogin:
                ui::setStartAtLogin(command->on);
                break;
            case BridgeCommandKind::hideWindow:
                ui::hideWindow(native);
                break;
            case BridgeCommandKind::quit:
                // Not from inside the bridge call: webview is still on the
                // stack and has a reply to deliver.
                window.dispatch(quit);
                break;
        }
        return snapshot();
    });

    window.set_html(std::string(reinterpret_cast<const char*>(ui::kUiHtml), ui::kUiHtmlSize));

    // The handshake blocks, so it happens beside the UI rather than before
    // it: the window opens at once and shows "Connecting…". A failure is not
    // fatal here — the engine keeps retrying and the window says so.
    std::thread starter([&engine] {
        engine.connect();
        engine.startTimers();
    });

    window.run();

    closing.store(true);
    starter.join();
    commands.stop();
    engine.shutdown();
    tray.reset();
    return 0;
}

}  // namespace

int main(int argc, char** argv) {
    AppOptions options;
    bool shouldExit = false;
    if (!parseArgs(argc, argv, &options, &shouldExit)) {
        return 2;
    }
    if (shouldExit) {
        return 0;
    }
    if (!desktophost::ui::acquireSingleInstance()) {
        return 0;
    }
    return runApp(options);
}
