#include "desktophost/ui/ui_bridge.h"

#include <ctime>
#include <nlohmann/json.hpp>

namespace desktophost {
namespace {

using nlohmann::json;

std::string isoTime(std::chrono::system_clock::time_point at) {
    const std::time_t seconds = std::chrono::system_clock::to_time_t(at);
    std::tm utc{};
#if defined(_WIN32)
    gmtime_s(&utc, &seconds);
#else
    gmtime_r(&seconds, &utc);
#endif
    char buffer[32];
    std::strftime(buffer, sizeof buffer, "%Y-%m-%dT%H:%M:%SZ", &utc);
    return buffer;
}

const char* phaseName(HostPhase phase) {
    switch (phase) {
        case HostPhase::connecting:
            return "connecting";
        case HostPhase::online:
            return "online";
        case HostPhase::offline:
            return "offline";
    }
    return "connecting";
}

json orNull(const std::string& value) { return value.empty() ? json(nullptr) : json(value); }

}  // namespace

std::string encodeHostState(const HostState& state, const PlatformStatus& platform) {
    json out;
    out["phase"] = phaseName(state.phase);
    out["deviceId"] = orNull(state.deviceId);
    out["displayName"] = state.displayName;
    out["account"] = state.account
                         ? json{{"userId", state.account->userId},
                                {"displayName", state.account->displayName},
                                {"email", orNull(state.account->email)}}
                         : json(nullptr);
    out["link"] = state.linkUrl.empty()
                      ? json(nullptr)
                      : json{{"url", state.linkUrl}, {"expiresAt", state.linkExpiresAt}};
    out["pairCode"] = state.pairCode.empty()
                          ? json(nullptr)
                          : json{{"code", state.pairCode}, {"expiresAt", state.pairCodeExpiresAt}};
    if (state.session) {
        const ActiveSession& s = *state.session;
        out["session"] = {
            {"id", s.id},
            {"peerDeviceId", s.peerDeviceId},
            {"peerDisplayName", orNull(s.peerDisplayName)},
            {"startedAt", isoTime(s.startedAt)},
            {"connected", s.connected},
            {"width", s.info.width},
            {"height", s.info.height},
            {"audio", s.info.audio},
            {"input", s.info.input},
        };
    } else {
        out["session"] = nullptr;
    }
    json devices = json::array();
    for (const AccountDevice& d : state.devices) {
        devices.push_back({{"deviceId", d.deviceId},
                           {"deviceType", d.deviceType},
                           {"displayName", d.displayName},
                           {"online", d.online},
                           {"lastSeenAt", orNull(d.lastSeenAt)},
                           {"thisDevice", d.thisDevice}});
    }
    out["devices"] = std::move(devices);
    out["lastError"] = orNull(state.lastError);
    out["platform"] = {
        {"os", platform.os},
        {"screenRecording",
         platform.screenRecording ? json(*platform.screenRecording) : json(nullptr)},
        {"accessibility", platform.accessibility},
        {"startAtLoginSupported", platform.startAtLoginSupported},
        {"startAtLogin", platform.startAtLogin},
        {"version", platform.version},
        {"signalingUrl", platform.signalingUrl},
        {"webUrl", platform.webUrl},
    };
    // `replace`: a display name is whatever the OS or --name handed over, and
    // dump() otherwise throws on a byte sequence that is not UTF-8.
    return out.dump(-1, ' ', false, json::error_handler_t::replace);
}

bool isHttpUrl(const std::string& url) {
    for (const char* scheme : {"https://", "http://"}) {
        const std::string prefix(scheme);
        if (url.size() > prefix.size() && url.compare(0, prefix.size(), prefix) == 0) {
            // No whitespace, quotes or control bytes: the URL is handed to
            // the OS shell to open.
            for (const unsigned char c : url) {
                if (c <= 0x20 || c == 0x7f || c == '"' || c == '\'' || c == '<' || c == '>' ||
                    c == '\\' || c == '`') {
                    return false;
                }
            }
            return true;
        }
    }
    return false;
}

std::optional<BridgeCommand> parseBridgeCommand(const std::string& text) {
    json parsed = json::parse(text, nullptr, /*allow_exceptions=*/false);
    if (parsed.is_array()) {
        if (parsed.empty()) return std::nullopt;
        parsed = parsed[0];
    }
    if (!parsed.is_object()) return std::nullopt;
    const auto type = parsed.find("type");
    if (type == parsed.end() || !type->is_string()) return std::nullopt;
    const std::string name = type->get<std::string>();

    static const std::pair<const char*, BridgeCommandKind> kKinds[] = {
        {"getState", BridgeCommandKind::getState},
        {"stopSession", BridgeCommandKind::stopSession},
        {"refreshDevices", BridgeCommandKind::refreshDevices},
        {"removeDevice", BridgeCommandKind::removeDevice},
        {"signOut", BridgeCommandKind::signOut},
        {"newLink", BridgeCommandKind::newLink},
        {"newPairCode", BridgeCommandKind::newPairCode},
        {"openLink", BridgeCommandKind::openLink},
        {"requestScreenRecording", BridgeCommandKind::requestScreenRecording},
        {"requestAccessibility", BridgeCommandKind::requestAccessibility},
        {"openScreenRecordingSettings", BridgeCommandKind::openScreenRecordingSettings},
        {"openAccessibilitySettings", BridgeCommandKind::openAccessibilitySettings},
        {"setStartAtLogin", BridgeCommandKind::setStartAtLogin},
        {"hideWindow", BridgeCommandKind::hideWindow},
        {"quit", BridgeCommandKind::quit},
    };
    BridgeCommand command;
    bool known = false;
    for (const auto& [wire, kind] : kKinds) {
        if (name == wire) {
            command.kind = kind;
            known = true;
            break;
        }
    }
    if (!known) return std::nullopt;

    if (command.kind == BridgeCommandKind::removeDevice) {
        const auto id = parsed.find("deviceId");
        if (id == parsed.end() || !id->is_string() || id->get<std::string>().empty()) {
            return std::nullopt;
        }
        command.deviceId = id->get<std::string>();
    }
    if (command.kind == BridgeCommandKind::setStartAtLogin) {
        const auto on = parsed.find("on");
        if (on == parsed.end() || !on->is_boolean()) return std::nullopt;
        command.on = on->get<bool>();
    }
    return command;
}

}  // namespace desktophost
