#pragma once

#include <functional>
#include <memory>
#include <optional>
#include <string>

// What the windowed app needs from the OS and the webview library does not
// provide: permissions, the tray, start-at-login, and a window that hides
// instead of closing. One implementation per platform (platform_mac.mm,
// platform_win.cpp); nothing here is reachable from desktophost_core.
namespace desktophost::ui {

/// "mac" or "windows".
std::string osName();

/// The computer's own name, for the first registration.
std::string defaultDisplayName();

/// False when another copy of the app is already running (it is brought
/// forward instead where the OS allows).
bool acquireSingleInstance();

/// Opens `url` in the default browser. Callers check isHttpUrl() first.
void openInBrowser(const std::string& url);

/// nullopt where there is no such grant to ask for (Windows).
std::optional<bool> screenRecordingGranted();
/// Raises the system prompt the first time; later calls do nothing visible.
void requestScreenRecording();

enum class PrivacyPane { screenRecording, accessibility };
void openPrivacySettings(PrivacyPane pane);

bool startAtLoginSupported();
bool startAtLoginEnabled();
/// Returns false when the OS refused.
bool setStartAtLogin(bool on);

/// Makes the window's close button hide it rather than end the app (which
/// lives on in the tray), and applies the dark chrome. `window` is the
/// native handle webview reports: NSWindow* or HWND.
void prepareWindow(void* window);
void showWindow(void* window);
void hideWindow(void* window);

struct TrayActions {
    std::function<void()> open;
    std::function<void()> stopSession;
    std::function<void()> quit;
};

/// The menu-bar / notification-area icon. UI thread only.
class Tray {
public:
    virtual ~Tray() = default;
    /// `status` is the menu's first, disabled line. A live session is also
    /// shown on the icon itself: someone being able to see this screen should
    /// never be something the user has to open a window to find out.
    virtual void update(const std::string& status, bool sessionActive) = 0;
};

std::unique_ptr<Tray> makeTray(TrayActions actions);

}  // namespace desktophost::ui
