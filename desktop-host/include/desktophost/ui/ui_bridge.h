#pragma once

#include <optional>
#include <string>

#include "desktophost/app/host_engine.h"

namespace desktophost {

/// What the window shows besides the engine's state: OS grants and settings
/// that only the native shell can read.
struct PlatformStatus {
    /// "mac", "windows" or "other"; the UI only shows the permissions screen
    /// on a Mac.
    std::string os;
    /// nullopt where the OS has no such grant (Windows).
    std::optional<bool> screenRecording;
    bool accessibility = true;
    bool startAtLoginSupported = false;
    bool startAtLogin = false;
    std::string version;
    std::string signalingUrl;
    /// The web client; the pairing QR points at it.
    std::string webUrl;
};

/// The window's half of the protocol: JSON the React app renders, one
/// snapshot at a time. Shape documented in desktop-host/ui/src/bridge.ts.
std::string encodeHostState(const HostState& state, const PlatformStatus& platform);

/// Everything the window may ask of the native side. Deliberately closed: the
/// page cannot name a URL to open or a file to touch, only pick from these.
enum class BridgeCommandKind {
    getState,
    stopSession,
    refreshDevices,
    removeDevice,
    signOut,
    newLink,
    newPairCode,
    /// Opens the engine's current link URL in the system browser.
    openLink,
    requestScreenRecording,
    requestAccessibility,
    openScreenRecordingSettings,
    openAccessibilitySettings,
    setStartAtLogin,
    hideWindow,
    quit,
};

struct BridgeCommand {
    BridgeCommandKind kind = BridgeCommandKind::getState;
    /// removeDevice only.
    std::string deviceId;
    /// setStartAtLogin only.
    bool on = false;
};

/// Parses what `window.host(command)` sends. webview delivers a call's
/// arguments as a JSON array, so both `[{...}]` and a bare `{...}` are
/// accepted. nullopt for anything malformed or unknown.
std::optional<BridgeCommand> parseBridgeCommand(const std::string& json);

/// True for an absolute http(s) URL with nothing a shell could trip on. The
/// only URLs the host ever opens are ones it built itself, and this is the
/// last check before one reaches the OS.
bool isHttpUrl(const std::string& url);

}  // namespace desktophost
