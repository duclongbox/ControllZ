#include <catch2/catch_test_macros.hpp>

#include "desktophost/transport/ice_servers.h"

using desktophost::parseRelayServers;
using desktophost::TurnServer;

TEST_CASE("a session without a relay yields no TURN servers", "[ice]") {
    CHECK(parseRelayServers("").empty());
    CHECK(parseRelayServers("null").empty());
    CHECK(parseRelayServers("[]").empty());
    CHECK(parseRelayServers("{not json").empty());
    CHECK(parseRelayServers(R"({"urls":["turn:t:3478"]})").empty());
}

TEST_CASE("only the TURN-over-UDP addresses of a browser's list are kept", "[ice]") {
    // The shape Cloudflare's TURN service returns.
    const std::vector<TurnServer> servers = parseRelayServers(R"([
        {"urls":["stun:stun.cloudflare.com:3478"],"username":null,"credential":null},
        {"urls":["turn:turn.cloudflare.com:3478?transport=udp",
                 "turn:turn.cloudflare.com:3478?transport=tcp",
                 "turns:turn.cloudflare.com:5349?transport=tcp",
                 "turn:turn.cloudflare.com:443?transport=udp",
                 "turns:turn.cloudflare.com:443?transport=tcp"],
         "username":"user","credential":"secret"}])");

    REQUIRE(servers.size() == 2);
    CHECK(servers[0].host == "turn.cloudflare.com");
    CHECK(servers[0].port == 3478);
    CHECK(servers[0].username == "user");
    CHECK(servers[0].password == "secret");
    CHECK(servers[1].host == "turn.cloudflare.com");
    CHECK(servers[1].port == 443);
}

TEST_CASE("TURN URL forms", "[ice]") {
    const auto one = [](const char* url) {
        return parseRelayServers(std::string(R"([{"urls":[")") + url +
                                 R"("],"username":"u","credential":"c"}])");
    };

    // No transport means UDP; no port means 3478.
    REQUIRE(one("turn:relay.example").size() == 1);
    CHECK(one("turn:relay.example")[0].port == 3478);
    CHECK(one("turn:relay.example:5000")[0].port == 5000);

    REQUIRE(one("turn:[2001:db8::1]:3479").size() == 1);
    CHECK(one("turn:[2001:db8::1]:3479")[0].host == "2001:db8::1");
    CHECK(one("turn:[2001:db8::1]:3479")[0].port == 3479);

    CHECK(one("turn:relay.example:notaport").empty());
    CHECK(one("turn:relay.example:70000").empty());
    CHECK(one("turn::3478").empty());
    CHECK(one("stun:relay.example:3478").empty());
}

TEST_CASE("an entry without credentials is not a relay", "[ice]") {
    CHECK(parseRelayServers(R"([{"urls":["turn:t:3478"]}])").empty());
    CHECK(parseRelayServers(R"([{"urls":["turn:t:3478"],"username":"u","credential":null}])")
              .empty());
}

TEST_CASE("no more relays than the ICE agent accepts", "[ice]") {
    const auto servers = parseRelayServers(
        R"([{"urls":["turn:a:1","turn:b:2","turn:c:3"],"username":"u","credential":"c"}])");
    CHECK(servers.size() == desktophost::kMaxTurnServers);
}
