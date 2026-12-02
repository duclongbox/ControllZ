#include <catch2/catch_test_macros.hpp>

#include <chrono>
#include <cstddef>
#include <condition_variable>
#include <mutex>
#include <map>
#include <vector>
#include <memory>
#include <set>
#include <string>

#include <rtc/rtc.hpp>

#include "desktophost/encode/encoded_frame.h"
#include "desktophost/transport/mdns_candidate.h"
#include "desktophost/input/input_protocol.h"
#include "desktophost/transport/peer_connection.h"

using namespace desktophost;

namespace {

/// Gathering host candidates needs no network, so this runs in CI.
PeerConnectionConfig offlineConfig() {
    PeerConnectionConfig config;
    config.iceServers.clear();
    return config;
}

}  // namespace

// The default ICE servers are a networking decision, not an incidental. A STUN
// server on a nonstandard port gathers fine on the network it was written on
// and silently yields no reflexive candidate on a hotspot that permits only
// 3478 — which is how the widely copied ":19302" default wastes an afternoon.
// Pinning the port here stops a well-meaning edit from reintroducing it.
TEST_CASE("the default STUN servers sit on port 3478 across distinct hosts", "[transport]") {
    const PeerConnectionConfig config;

    REQUIRE(config.iceServers.size() >= 3);

    std::set<std::string> hosts;
    for (const std::string& server : config.iceServers) {
        // "stun:<host>:<port>"
        const std::size_t scheme = server.find(':');
        REQUIRE(scheme != std::string::npos);
        const std::size_t port = server.rfind(':');
        REQUIRE(port > scheme);
        CHECK(server.substr(port + 1) == "3478");
        hosts.insert(server.substr(scheme + 1, port - scheme - 1));
    }

    // Distinct operators, so one provider being down cannot stop gathering.
    CHECK(hosts.size() == config.iceServers.size());
}

// The offer is the contract with the browser: get a line of it wrong and the
// phone answers with something the encoder never produces, or silently renders
// nothing. Cheap to assert here, expensive to debug on a phone.
TEST_CASE("the offer advertises send-only H.264 at a level that covers 1080p", "[transport]") {
    auto peer = makePeerConnection(offlineConfig());
    REQUIRE(peer != nullptr);

    std::mutex mutex;
    std::condition_variable ready;
    std::string sdp;
    std::string type;

    PeerConnectionCallbacks callbacks;
    callbacks.onLocalDescription = [&](const std::string& localSdp, const std::string& localType) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            sdp = localSdp;
            type = localType;
        }
        ready.notify_all();
    };

    const Status status = peer->start(std::move(callbacks));
    INFO(status.message());
    REQUIRE(static_cast<bool>(status));

    {
        std::unique_lock<std::mutex> lock(mutex);
        REQUIRE(ready.wait_for(lock, std::chrono::seconds(5), [&] { return !sdp.empty(); }));
    }

    CHECK(type == "offer");
    INFO(sdp);
    CHECK(sdp.find("m=video") != std::string::npos);
    CHECK(sdp.find("H264/90000") != std::string::npos);
    // The desktop never receives media; a recvonly or sendrecv line here would
    // have the phone waiting for a track it must instead publish.
    CHECK(sdp.find("a=sendonly") != std::string::npos);
    // Constrained Baseline 4.1. libdatachannel's default is 3.1, which caps at
    // 720p — a promise this side would break on its first 1080p frame.
    CHECK(sdp.find("profile-level-id=42e029") != std::string::npos);
    CHECK(sdp.find("packetization-mode=1") != std::string::npos);

    peer->close();
}

namespace {

/// Blocks until the offer this side generates arrives, and returns it.
std::string offerFor(const PeerConnectionConfig& config) {
    auto peer = makePeerConnection(config);
    REQUIRE(peer != nullptr);

    std::mutex mutex;
    std::condition_variable ready;
    std::string sdp;

    PeerConnectionCallbacks callbacks;
    callbacks.onLocalDescription = [&](const std::string& localSdp, const std::string&) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            sdp = localSdp;
        }
        ready.notify_all();
    };

    const Status status = peer->start(std::move(callbacks));
    INFO(status.message());
    REQUIRE(static_cast<bool>(status));

    {
        std::unique_lock<std::mutex> lock(mutex);
        REQUIRE(ready.wait_for(lock, std::chrono::seconds(5), [&] { return !sdp.empty(); }));
    }
    peer->close();
    return sdp;
}

}  // namespace

// The input channel has to be in the *offer*. This side offers, and an answerer
// cannot add an m-line the offer did not carry — so a channel created even one
// statement after setLocalDescription() would need a whole second negotiation
// before the phone could send a single tap. That mistake is invisible here and
// looks like "input silently does nothing" on the phone.
TEST_CASE("the offer carries the input DataChannel", "[transport]") {
    const std::string sdp = offerFor(offlineConfig());
    INFO(sdp);

    CHECK(sdp.find("m=application") != std::string::npos);
    CHECK(sdp.find("webrtc-datachannel") != std::string::npos);
    // Same transport as the media: one ICE/DTLS session, bundled.
    CHECK(sdp.find("m=video") != std::string::npos);
}

// A session's TURN relay is handed to the ICE agent as a TURN-over-UDP
// server. The address here answers nothing; the point is that the connection
// accepts the configuration and still produces its offer.
TEST_CASE("a peer connection starts with a TURN relay configured", "[transport]") {
    PeerConnectionConfig config = offlineConfig();
    config.turnServers.push_back(TurnServer{"127.0.0.1", 9, "user", "secret"});

    const std::string sdp = offerFor(config);
    INFO(sdp);

    CHECK(sdp.find("m=video") != std::string::npos);
    // The credential is for the relay, never for the peer.
    CHECK(sdp.find("secret") == std::string::npos);
}

// --no-input, all the way down to the SDP: a channel the host would only ignore
// is worse than no channel, because the phone would draw a live cursor that
// does nothing.
TEST_CASE("input can be left out of the offer entirely", "[transport]") {
    PeerConnectionConfig config = offlineConfig();
    config.enableInputChannel = false;

    const std::string sdp = offerFor(config);
    INFO(sdp);

    CHECK(sdp.find("m=application") == std::string::npos);
    CHECK(sdp.find("m=video") != std::string::npos);
}

// The keyboard/pointer split, checked from the far side of a real connection:
// a loopback viewer answers the host's offer and reports what it was given.
// Keys must arrive ordered and reliable (typing needs every keystroke, in
// order); pointer input must stay unordered with no retransmits (a resent
// coordinate is already wrong). One channel cannot be both, and a mistake in
// either direction is invisible until someone types "teh" or the cursor lags
// behind a retransmit.
TEST_CASE("keys ride their own ordered, reliable channel; pointer stays unordered and lossy",
          "[transport]") {
    PeerConnectionConfig config = offlineConfig();
    config.keyChannelHello = encodeHostInfo(HostPlatform::mac);
    auto host = makePeerConnection(config);
    REQUIRE(host != nullptr);

    auto viewer = std::make_shared<rtc::PeerConnection>(rtc::Configuration{});

    std::mutex mutex;
    std::condition_variable changed;
    std::map<std::string, rtc::Reliability> offered;
    std::vector<std::shared_ptr<rtc::DataChannel>> keepAlive;
    std::string keyMessage;
    std::vector<std::string> viewerReceived;

    viewer->onLocalDescription([&](rtc::Description answer) {
        host->setRemoteDescription(std::string(answer), answer.typeString());
    });
    viewer->onLocalCandidate([&](rtc::Candidate candidate) {
        host->addRemoteCandidate(candidate.candidate(), candidate.mid());
    });
    viewer->onDataChannel([&](std::shared_ptr<rtc::DataChannel> channel) {
        if (channel->label() == "keys") {
            std::weak_ptr<rtc::DataChannel> weak = channel;
            channel->onOpen([weak] {
                if (auto open = weak.lock()) {
                    open->send(std::string(R"({"type":"keyDown","code":"KeyA","t":1})"));
                }
            });
            channel->onMessage([&](rtc::message_variant message) {
                if (const auto* text = std::get_if<std::string>(&message)) {
                    std::lock_guard<std::mutex> lock(mutex);
                    viewerReceived.push_back(*text);
                }
                changed.notify_all();
            });
        }
        {
            std::lock_guard<std::mutex> lock(mutex);
            offered[channel->label()] = channel->reliability();
            keepAlive.push_back(channel);
        }
        changed.notify_all();
    });

    PeerConnectionCallbacks callbacks;
    callbacks.onLocalDescription = [&](const std::string& sdp, const std::string& type) {
        viewer->setRemoteDescription(rtc::Description(sdp, type));
    };
    callbacks.onLocalCandidate = [&](const std::string& candidate, const std::string& mid) {
        viewer->addRemoteCandidate(rtc::Candidate(candidate, mid));
    };
    callbacks.onKeyMessage = [&](std::string message) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            keyMessage = std::move(message);
        }
        changed.notify_all();
    };

    const Status status = host->start(std::move(callbacks));
    INFO(status.message());
    REQUIRE(static_cast<bool>(status));

    {
        std::unique_lock<std::mutex> lock(mutex);
        REQUIRE(changed.wait_for(lock, std::chrono::seconds(10), [&] {
            return offered.size() == 2 && !keyMessage.empty() && !viewerReceived.empty();
        }));

        REQUIRE(offered.count("keys") == 1);
        const rtc::Reliability& keys = offered["keys"];
        CHECK_FALSE(keys.unordered);
        CHECK_FALSE(keys.maxRetransmits.has_value());
        CHECK_FALSE(keys.maxPacketLifeTime.has_value());

        REQUIRE(offered.count("input") == 1);
        const rtc::Reliability& input = offered["input"];
        CHECK(input.unordered);
        REQUIRE(input.maxRetransmits.has_value());
        CHECK(*input.maxRetransmits == 0u);

        // And a key sent by the viewer comes out of the keys callback.
        CHECK(keyMessage == R"({"type":"keyDown","code":"KeyA","t":1})");

        // The host's hello is the first thing the viewer sees on the keys
        // channel: the one desktop -> phone message on an input channel, sent
        // on open so it beats any keystroke the phone could send.
        REQUIRE(viewerReceived.size() == 1);
        CHECK(viewerReceived.front() == R"({"platform":"mac","type":"hostInfo"})");
    }

    host->close();
    viewer->close();
    std::lock_guard<std::mutex> lock(mutex);
    keepAlive.clear();
}

// Frames arrive from the encoder as soon as capture starts, which is long
// before DTLS finishes. Dropping them must be uneventful.
TEST_CASE("frames sent before the track opens are dropped, not fatal", "[transport]") {
    auto peer = makePeerConnection(offlineConfig());
    REQUIRE(peer != nullptr);
    REQUIRE(static_cast<bool>(peer->start({})));

    EncodedFrame frame;
    frame.isKeyframe = true;
    frame.ptsUs = 0;
    frame.annexB = {std::byte{0x00}, std::byte{0x00}, std::byte{0x00}, std::byte{0x01},
                    std::byte{0x65}};

    CHECK_NOTHROW(peer->sendFrame(frame));
    CHECK_NOTHROW(peer->close());
}

// ---------------------------------------------------------------------------
// mDNS candidates
// ---------------------------------------------------------------------------
// The failure this guards, seen with both devices on one home wifi: the phone
// offered "<uuid>.local" for its host candidate, libjuice discarded it, and
// every pair left needed the router to hairpin — so ICE failed with a full
// candidate list on both sides. Resolving the name is what keeps the direct
// path available.

TEST_CASE("an mDNS candidate is rewritten with the resolved address", "[transport]") {
    const std::string candidate =
        "candidate:447675652 1 udp 2113937151 86f9b910-7d59-4a86-a2f6-af2f6c2c44de.local 56268 "
        "typ host generation 0 ufrag gQ8s network-cost 999";

    std::string asked;
    const auto resolved = resolveMdnsCandidate(candidate, [&](const std::string& host) {
        asked = host;
        return "192.168.2.37";
    });

    REQUIRE(resolved.has_value());
    CHECK(asked == "86f9b910-7d59-4a86-a2f6-af2f6c2c44de.local");
    CHECK(*resolved ==
          "candidate:447675652 1 udp 2113937151 192.168.2.37 56268 typ host generation 0 ufrag "
          "gQ8s network-cost 999");
}

TEST_CASE("a numeric candidate is handed on untouched", "[transport]") {
    const std::string candidate =
        "candidate:1 1 UDP 2114977791 192.168.2.24 52345 typ host";

    bool resolverCalled = false;
    const auto resolved = resolveMdnsCandidate(candidate, [&](const std::string&) {
        resolverCalled = true;
        return "10.0.0.1";
    });

    REQUIRE(resolved.has_value());
    CHECK(*resolved == candidate);
    CHECK_FALSE(resolverCalled);
}

// A reflexive candidate carries "raddr 0.0.0.0" further along the line. Only
// the connection address is ever a name, so nothing past field five may move.
TEST_CASE("only the connection address is rewritten", "[transport]") {
    const std::string candidate =
        "candidate:2 1 UDP 1678769919 host.local 63819 typ srflx raddr 0.0.0.0 rport 0";

    const auto resolved =
        resolveMdnsCandidate(candidate, [](const std::string&) { return "192.168.2.37"; });

    REQUIRE(resolved.has_value());
    CHECK(*resolved ==
          "candidate:2 1 UDP 1678769919 192.168.2.37 63819 typ srflx raddr 0.0.0.0 rport 0");
}

// Dropping it is the point: a candidate still naming an unresolvable host
// gives ICE a pair it can only spend its timeout on.
TEST_CASE("an unresolvable mDNS candidate is dropped", "[transport]") {
    const std::string candidate =
        "candidate:447675652 1 udp 2113937151 nothing-here.local 56268 typ host";

    CHECK_FALSE(resolveMdnsCandidate(candidate, [](const std::string&) { return std::string(); })
                    .has_value());
    CHECK_FALSE(resolveMdnsCandidate(candidate, nullptr).has_value());
}

TEST_CASE("a line too short to carry an address is left alone", "[transport]") {
    const std::string candidate = "candidate:1 1 UDP 2114977791";

    const auto resolved =
        resolveMdnsCandidate(candidate, [](const std::string&) { return "192.168.2.37"; });

    REQUIRE(resolved.has_value());
    CHECK(*resolved == candidate);
}

// The audio track is the second half of the media contract. Everything the
// phone needs to hear anything is in these lines: an audio m-line it can
// answer, Opus at 48 kHz stereo, and an msid shared with the video so the
// browser hands both tracks over as one MediaStream — without that the phone
// sees two streams and plays whichever arrived last, which is a coin toss
// between picture-without-sound and sound-without-picture.
TEST_CASE("the offer advertises send-only stereo Opus grouped with the video", "[transport]") {
    const std::string sdp = offerFor(offlineConfig());
    INFO(sdp);

    CHECK(sdp.find("m=audio") != std::string::npos);
    CHECK(sdp.find("opus/48000/2") != std::string::npos);
    CHECK(sdp.find("stereo=1") != std::string::npos);
    CHECK(sdp.find("sprop-stereo=1") != std::string::npos);
    CHECK(sdp.find("usedtx=1") != std::string::npos);
    // Matches the encoder's default of 128 kb/s.
    CHECK(sdp.find("maxaveragebitrate=128000") != std::string::npos);

    // Both tracks carry the same msid.
    const std::string msid = "a=msid:desktop ";
    const std::size_t first = sdp.find(msid);
    REQUIRE(first != std::string::npos);
    CHECK(sdp.find(msid, first + 1) != std::string::npos);

    // The video m-line comes first, so a phone built before audio existed —
    // which took the first track it was given — still gets the picture.
    CHECK(sdp.find("m=video") < sdp.find("m=audio"));
}

TEST_CASE("with audio disabled the offer carries no audio m-line at all", "[transport]") {
    PeerConnectionConfig config = offlineConfig();
    config.enableAudio = false;
    const std::string sdp = offerFor(config);
    INFO(sdp);
    CHECK(sdp.find("m=audio") == std::string::npos);
    CHECK(sdp.find("opus") == std::string::npos);
    CHECK(sdp.find("m=video") != std::string::npos);
}

// Packets handed over before DTLS is up, or after audio was never offered,
// are dropped rather than queued or crashed on. Live audio delivered late is
// worse than a gap, and this is the path every session takes for the first
// few hundred milliseconds.
TEST_CASE("sendAudio before the track opens, or with audio off, is a safe no-op",
          "[transport]") {
    EncodedAudioFrame frame;
    frame.data.assign(100, std::byte{0x5A});
    frame.ptsUs = 20'000;

    SECTION("audio offered, not yet connected") {
        auto peer = makePeerConnection(offlineConfig());
        PeerConnectionCallbacks callbacks;
        REQUIRE(static_cast<bool>(peer->start(std::move(callbacks))));
        peer->sendAudio(frame);
        peer->sendAudio(frame);
        peer->close();
        peer->sendAudio(frame);
    }
    SECTION("audio not offered") {
        PeerConnectionConfig config = offlineConfig();
        config.enableAudio = false;
        auto peer = makePeerConnection(config);
        PeerConnectionCallbacks callbacks;
        REQUIRE(static_cast<bool>(peer->start(std::move(callbacks))));
        peer->sendAudio(frame);
        peer->close();
    }
    SUCCEED("no crash, no hang");
}
