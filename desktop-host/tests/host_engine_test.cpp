#include <catch2/catch_test_macros.hpp>

#include <chrono>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "desktophost/app/host_engine.h"

using namespace desktophost;
using namespace std::chrono_literals;

namespace {

/// Records every request and lets the test play the server's half.
class FakeSignaling final : public ISignalingClient {
public:
    Status connect(SignalingCallbacks callbacks) override {
        ++connects;
        if (failConnect) {
            return Status::error("unreachable");
        }
        cb = std::move(callbacks);
        if (cb.onAuthenticated) cb.onAuthenticated("desk-1");
        if (cb.onAccountChanged) cb.onAccountChanged(accountOnConnect);
        return Status::ok();
    }
    void requestPairCode() override { calls.push_back("pairCode"); }
    void requestLinkRequest() override { calls.push_back("link"); }
    void endSession(const std::string& id) override { calls.push_back("end:" + id); }
    void requestDeviceList() override { calls.push_back("devices"); }
    void removeDevice(const std::string& id) override { calls.push_back("remove:" + id); }
    void sendOffer(const std::string& id, const std::string&) override {
        calls.push_back("offer:" + id);
    }
    void sendIceCandidate(const std::string&, const std::string&, const std::string&) override {}
    void close() override { ++closes; }

    std::size_t count(const std::string& call) const {
        std::size_t n = 0;
        for (const auto& c : calls) n += c == call ? 1 : 0;
        return n;
    }

    SignalingCallbacks cb;
    std::vector<std::string> calls;
    std::optional<AccountInfo> accountOnConnect;
    bool failConnect = false;
    int connects = 0;
    int closes = 0;
};

struct FakeSession final : IHostSession {
    void setRemoteAnswer(const std::string& sdp) override { answers.push_back(sdp); }
    void addRemoteCandidate(const std::string& c, const std::string&) override {
        candidates.push_back(c);
    }
    void tick(std::chrono::steady_clock::time_point) override { ++ticks; }
    void stop() override { ++stops; }
    SessionInfo info() const override { return SessionInfo{1920, 1080, true, true}; }

    std::vector<std::string> answers;
    std::vector<std::string> candidates;
    int ticks = 0;
    int stops = 0;
};

struct Fixture {
    Fixture() {
        auto owned = std::make_unique<FakeSignaling>();
        signaling = owned.get();
        HostEngineConfig config;
        config.webUrl = "https://app.example";
        config.reconnectDelay = 5s;
        engine = std::make_unique<HostEngine>(
            config, std::move(owned),
            [this](const std::string&, SessionTransport t) -> std::shared_ptr<IHostSession> {
                transport = std::move(t);
                if (failSessions) return nullptr;
                auto session = std::make_shared<FakeSession>();
                sessions.push_back(session);
                return session;
            });
        engine->setListener([this](const HostState& s) {
            std::lock_guard<std::mutex> lock(mutex);
            ++notifications;
            last = s;
        });
    }

    // The engine's shutdown notifies the listener, which locks `mutex`, so the
    // engine has to go first.
    ~Fixture() { engine.reset(); }

    FakeSignaling* signaling = nullptr;
    std::unique_ptr<HostEngine> engine;
    std::vector<std::shared_ptr<FakeSession>> sessions;
    SessionTransport transport;
    bool failSessions = false;
    std::mutex mutex;
    int notifications = 0;
    HostState last;
};

const AccountInfo kAlice{"u-1", "Alice", "alice@example.com"};

}  // namespace

TEST_CASE("a signed-out desktop asks for a link and shows its URL", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());

    CHECK(f.engine->state().phase == HostPhase::online);
    CHECK(f.engine->state().deviceId == "desk-1");
    CHECK(f.signaling->count("link") == 1);
    CHECK(f.signaling->count("pairCode") == 1);

    f.signaling->cb.onLinkRequestIssued("TOKEN", "2026-01-01T00:10:00Z");
    CHECK(f.engine->state().linkUrl == "https://app.example/link?req=TOKEN");
    CHECK(f.last.linkUrl == "https://app.example/link?req=TOKEN");
}

TEST_CASE("being added to an account clears the link and loads the devices", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());
    f.signaling->cb.onLinkRequestIssued("TOKEN", "2026-01-01T00:10:00Z");

    f.signaling->cb.onAccountChanged(kAlice);

    const HostState state = f.engine->state();
    REQUIRE(state.account.has_value());
    CHECK(state.account->displayName == "Alice");
    CHECK(state.linkUrl.empty());
    CHECK(f.signaling->count("devices") == 1);

    f.signaling->cb.onDeviceList({AccountDevice{"p-1", "phone", "Pixel", true, "", false}});
    CHECK(f.engine->state().devices.size() == 1);
}

TEST_CASE("the relay a session was started with reaches the session", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());

    f.signaling->cb.onSessionStarted(
        "s-1", "p-1", {desktophost::TurnServer{"relay.test", 3478, "user", "secret"}});

    REQUIRE(f.transport.relayServers.size() == 1);
    CHECK(f.transport.relayServers[0].host == "relay.test");
    CHECK(f.transport.relayServers[0].username == "user");

    // The next session has none; nothing is carried over.
    f.signaling->cb.onSessionStarted("s-2", "p-1", {});
    CHECK(f.transport.relayServers.empty());
}

TEST_CASE("a session runs from sessionStarted to peerDisconnected", "[engine]") {
    Fixture f;
    f.signaling->accountOnConnect = kAlice;
    REQUIRE(f.engine->connect().ok());
    f.signaling->cb.onDeviceList({AccountDevice{"p-1", "phone", "Pixel", true, "", false}});

    f.signaling->cb.onSessionStarted("s-1", "p-1", {});
    REQUIRE(f.sessions.size() == 1);
    auto session = f.sessions[0];

    HostState state = f.engine->state();
    REQUIRE(state.session.has_value());
    CHECK(state.session->peerDisplayName == "Pixel");
    CHECK(state.session->info.width == 1920);
    CHECK_FALSE(state.session->connected);

    // The offer goes out through the engine, tagged with the session.
    f.transport.sendOffer("v=0");
    CHECK(f.signaling->count("offer:s-1") == 1);

    f.signaling->cb.onSdpAnswer("s-1", "answer-sdp");
    f.signaling->cb.onIceCandidate("s-1", "candidate:1", "0");
    f.signaling->cb.onSdpAnswer("someone-else", "ignored");
    CHECK(session->answers == std::vector<std::string>{"answer-sdp"});
    CHECK(session->candidates == std::vector<std::string>{"candidate:1"});

    f.transport.onConnected();
    CHECK(f.engine->state().session->connected);

    const auto codesBefore = f.signaling->count("pairCode");
    f.signaling->cb.onPeerDisconnected("s-1");
    CHECK(session->stops == 1);
    CHECK_FALSE(f.engine->state().session.has_value());
    // The code aged through the session; a fresh one is issued right away.
    CHECK(f.signaling->count("pairCode") == codesBefore + 1);
}

TEST_CASE("Stop ends the session for the phone too", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());
    f.signaling->cb.onSessionStarted("s-1", "p-1", {});

    f.engine->stopSession();

    CHECK(f.signaling->count("end:s-1") == 1);
    CHECK(f.sessions[0]->stops == 1);
    CHECK_FALSE(f.engine->state().session.has_value());
}

TEST_CASE("a session that cannot start is ended rather than left hanging", "[engine]") {
    Fixture f;
    f.failSessions = true;
    REQUIRE(f.engine->connect().ok());

    f.signaling->cb.onSessionStarted("s-1", "p-1", {});

    CHECK(f.signaling->count("end:s-1") == 1);
    CHECK_FALSE(f.engine->state().session.has_value());
    CHECK_FALSE(f.engine->state().lastError.empty());
}

TEST_CASE("timers refresh the code, the link and the device list", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());
    const auto now = std::chrono::steady_clock::now();

    f.engine->tick(now + 1min);
    CHECK(f.signaling->count("pairCode") == 1);
    CHECK(f.signaling->count("link") == 1);

    f.engine->tick(now + 5min);
    CHECK(f.signaling->count("pairCode") == 2);

    f.engine->tick(now + 10min);
    CHECK(f.signaling->count("link") == 2);

    f.signaling->cb.onAccountChanged(kAlice);
    const auto devicesBefore = f.signaling->count("devices");
    f.engine->tick(now + 11min);
    CHECK(f.signaling->count("devices") == devicesBefore + 1);
    // Signed in: no more link requests.
    f.engine->tick(now + 30min);
    CHECK(f.signaling->count("link") == 2);
}

TEST_CASE("the input deadman ticks the live session", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());
    f.signaling->cb.onSessionStarted("s-1", "p-1", {});

    f.engine->tick(std::chrono::steady_clock::now());
    f.engine->tick(std::chrono::steady_clock::now());

    CHECK(f.sessions[0]->ticks == 2);
}

TEST_CASE("a dropped connection ends the session and reconnects after a delay", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());
    f.signaling->cb.onSessionStarted("s-1", "p-1", {});

    f.signaling->cb.onClosed(Status::error("socket reset"));

    CHECK(f.engine->state().phase == HostPhase::offline);
    CHECK(f.sessions[0]->stops == 1);
    CHECK(f.engine->state().pairCode.empty());

    const auto now = std::chrono::steady_clock::now();
    f.engine->tick(now + 1s);
    CHECK(f.signaling->connects == 1);

    f.engine->tick(now + 6s);
    CHECK(f.signaling->connects == 2);
    CHECK(f.engine->state().phase == HostPhase::online);
}

TEST_CASE("a failed reconnect schedules another", "[engine]") {
    Fixture f;
    f.signaling->failConnect = true;

    CHECK(f.engine->connect().failed());
    CHECK(f.engine->state().phase == HostPhase::offline);
    CHECK(f.engine->state().lastError == "unreachable");

    f.signaling->failConnect = false;
    f.engine->tick(std::chrono::steady_clock::now() + 6s);
    CHECK(f.engine->state().phase == HostPhase::online);
}

TEST_CASE("signing out removes this desktop and forgets the account", "[engine]") {
    Fixture f;
    f.signaling->accountOnConnect = kAlice;
    REQUIRE(f.engine->connect().ok());

    f.engine->signOut();
    CHECK(f.signaling->count("remove:desk-1") == 1);

    f.signaling->cb.onDeviceRemoved("desk-1");
    CHECK_FALSE(f.engine->state().account.has_value());
}

TEST_CASE("shutdown ends a live session for the phone and closes", "[engine]") {
    Fixture f;
    REQUIRE(f.engine->connect().ok());
    f.signaling->cb.onSessionStarted("s-1", "p-1", {});

    f.engine->shutdown();
    f.engine->shutdown();  // idempotent

    CHECK(f.signaling->count("end:s-1") == 1);
    CHECK(f.sessions[0]->stops == 1);
    CHECK(f.signaling->closes == 1);
    // After shutdown a late close callback must not schedule a reconnect.
    f.signaling->cb.onClosed(Status::ok());
    CHECK(f.engine->state().phase != HostPhase::offline);
}

TEST_CASE("pairing codes are shown in two groups of four", "[engine]") {
    CHECK(formatPairCode("ABCD2345") == "ABCD-2345");
    CHECK(formatPairCode("ABC") == "ABC");
}
