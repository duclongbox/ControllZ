#include <catch2/catch_test_macros.hpp>

#include <nlohmann/json.hpp>

#include "desktophost/ui/ui_bridge.h"

using namespace desktophost;
using nlohmann::json;

TEST_CASE("host state encodes for the window", "[bridge]") {
    HostState state;
    state.phase = HostPhase::online;
    state.deviceId = "desk-1";
    state.displayName = "Studio Mac";
    state.account = AccountInfo{"u-1", "Alice", ""};
    state.pairCode = "ABCD2345";
    state.pairCodeExpiresAt = "2026-01-01T00:05:00Z";
    ActiveSession session;
    session.id = "s-1";
    session.peerDeviceId = "p-1";
    session.peerDisplayName = "Pixel";
    session.startedAt = std::chrono::system_clock::from_time_t(1767225600);  // 2026-01-01
    session.info = SessionInfo{1920, 1080, true, false};
    session.connected = true;
    state.session = session;
    state.devices.push_back(AccountDevice{"p-1", "phone", "Pixel", true, "", false});
    PlatformStatus platform;
    platform.os = "mac";
    platform.screenRecording = false;
    platform.accessibility = true;

    const json out = json::parse(encodeHostState(state, platform));

    CHECK(out["phase"] == "online");
    CHECK(out["account"]["displayName"] == "Alice");
    CHECK(out["account"]["email"].is_null());
    CHECK(out["link"].is_null());
    CHECK(out["pairCode"]["code"] == "ABCD2345");
    CHECK(out["session"]["peerDisplayName"] == "Pixel");
    CHECK(out["session"]["startedAt"] == "2026-01-01T00:00:00Z");
    CHECK(out["session"]["input"] == false);
    CHECK(out["devices"][0]["lastSeenAt"].is_null());
    CHECK(out["platform"]["screenRecording"] == false);
    CHECK(out["lastError"].is_null());
}

TEST_CASE("a signed-out state carries the link and no session", "[bridge]") {
    HostState state;
    state.linkUrl = "https://app.example/link?req=T";
    state.linkExpiresAt = "2026-01-01T00:10:00Z";
    PlatformStatus platform;
    platform.os = "windows";

    const json out = json::parse(encodeHostState(state, platform));

    CHECK(out["phase"] == "connecting");
    CHECK(out["account"].is_null());
    CHECK(out["link"]["url"] == "https://app.example/link?req=T");
    CHECK(out["session"].is_null());
    CHECK(out["platform"]["screenRecording"].is_null());
}

TEST_CASE("bridge commands parse from webview's argument array", "[bridge]") {
    auto stop = parseBridgeCommand(R"([{"type":"stopSession"}])");
    REQUIRE(stop);
    CHECK(stop->kind == BridgeCommandKind::stopSession);

    auto remove = parseBridgeCommand(R"([{"type":"removeDevice","deviceId":"p-1"}])");
    REQUIRE(remove);
    CHECK(remove->deviceId == "p-1");

    auto login = parseBridgeCommand(R"({"type":"setStartAtLogin","on":true})");
    REQUIRE(login);
    CHECK(login->on);
}

TEST_CASE("malformed or unknown bridge commands are refused", "[bridge]") {
    CHECK_FALSE(parseBridgeCommand("not json"));
    CHECK_FALSE(parseBridgeCommand("[]"));
    CHECK_FALSE(parseBridgeCommand(R"([{"type":"openUrl","url":"https://evil.example"}])"));
    CHECK_FALSE(parseBridgeCommand(R"([{"type":"removeDevice"}])"));
    CHECK_FALSE(parseBridgeCommand(R"([{"type":"removeDevice","deviceId":""}])"));
    CHECK_FALSE(parseBridgeCommand(R"([{"type":"setStartAtLogin","on":"yes"}])"));
    CHECK_FALSE(parseBridgeCommand(R"([{"kind":"quit"}])"));
}

TEST_CASE("only plain http(s) URLs may be opened", "[bridge]") {
    CHECK(isHttpUrl("https://app.example/link?req=abc_DEF-123"));
    CHECK(isHttpUrl("http://localhost:5173/link?req=x"));
    CHECK_FALSE(isHttpUrl("https://"));
    CHECK_FALSE(isHttpUrl("file:///etc/passwd"));
    CHECK_FALSE(isHttpUrl("javascript:alert(1)"));
    CHECK_FALSE(isHttpUrl("https://a.example/ --flag"));
    CHECK_FALSE(isHttpUrl("https://a.example/\"x"));
    CHECK_FALSE(isHttpUrl(" https://a.example/"));
}

TEST_CASE("a name that is not UTF-8 does not break the encoding", "[bridge]") {
    HostState state;
    state.displayName = "caf\xe9";
    const json out = json::parse(encodeHostState(state, PlatformStatus{}));
    CHECK(out["displayName"].is_string());
}
