#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "desktophost/encode/audio_encoder.h"
#include "desktophost/encode/encoded_frame.h"
#include "desktophost/status.h"
#include "desktophost/transport/ice_servers.h"

namespace desktophost {

struct PeerConnectionConfig {
    /// ICE servers, in libdatachannel URL form ("stun:host:port"). Host
    /// candidates are gathered regardless; STUN only adds the reflexive ones
    /// needed when the peers are not on the same network.
    ///
    /// Three independent operators, all on port 3478. Restrictive networks
    /// commonly permit the registered STUN port and drop the rest, so the
    /// widely copied "stun.l.google.com:19302" is unreachable on a fair
    /// number of public hotspots while that same host answers on :3478.
    /// Listing several vendors also survives any one of them going down.
    ///
    /// STUN alone cannot connect a pair where either side is behind a
    /// symmetric NAT, or a network that blocks UDP wholesale. Those need the
    /// TURN relay in `turnServers` below.
    std::vector<std::string> iceServers = {
        "stun:stun.cloudflare.com:3478",
        "stun:stun.l.google.com:3478",
        "stun:global.stun.twilio.com:3478",
    };

    /// The session's TURN relay, issued by the signaling server in
    /// `sessionStarted` (see ice_servers.h). Empty means direct-only. ICE
    /// still prefers a direct route and uses the relay only when none works.
    std::vector<TurnServer> turnServers;

    /// Dynamic payload type carried in the offer for H.264.
    int payloadType = 96;

    /// Constrained Baseline, level 4.1 — the profile VideoToolbox is told to
    /// produce, at a level that actually covers 1080p. libdatachannel's own
    /// default says level 3.1, which tops out at 720p and would be a promise
    /// this side breaks on the first frame.
    std::string h264Profile =
        "profile-level-id=42e029;packetization-mode=1;level-asymmetry-allowed=1";

    /// Advertised in the SDP as a hint to the receiver. The real rate control
    /// is the encoder's; this does not throttle anything locally.
    int bitrateKbps = 8000;

    /// Offer a send-only Opus audio track alongside the video.
    ///
    /// Its own RTP track in the same bundle — never a DataChannel, which
    /// would put retransmits and ordering in front of a stream whose next
    /// packet is always a better answer than a resend. Like the video it has
    /// to be in the offer: the phone is the answerer and cannot add it.
    bool enableAudio = true;

    /// Dynamic payload type for Opus. 111 is what browsers themselves use,
    /// which keeps the answer easy to read next to a browser-to-browser SDP.
    int audioPayloadType = 111;

    /// Advertised as `maxaveragebitrate` in the Opus fmtp line, matching what
    /// the encoder is configured to produce.
    int audioBitrateKbps = 128;

    /// Media stream id both tracks are tagged with (`a=msid`). The same id on
    /// both is what makes the browser deliver them as ONE MediaStream, so the
    /// phone's video element gets video and audio together instead of two
    /// streams racing to be the one it plays.
    std::string mediaStreamId = "desktop";

    /// Offer an input DataChannel alongside the video track.
    ///
    /// The channel has to be created before the offer is generated: this side
    /// is the offerer, and an answerer cannot add an m-line the offer did not
    /// carry, so the phone receiving it via `ondatachannel` is the only way to
    /// get one without a second negotiation round-trip. False leaves the SCTP
    /// m-line out entirely, which is what `--no-input` wants — a host that
    /// streams but cannot be controlled.
    bool enableInputChannel = true;

    /// Channel label, matched by the phone. See shared/schemas/input/.
    std::string inputChannelLabel = "input";

    /// The keyboard's own channel, offered whenever the input channel is.
    ///
    /// Ordered and reliable — the opposite of `input`, and deliberately a
    /// separate channel rather than a mode of that one. Typing needs every
    /// keystroke exactly once and in order ("teh" is a bug), which is what
    /// SCTP's reliable ordered delivery is. Pointer samples need the reverse:
    /// a retransmitted coordinate is already wrong. On one channel either the
    /// pointer's retransmits would head-of-line block keystrokes, or keys
    /// would be lost and reordered. Two channels are two SCTP streams, so a
    /// lost key stalls only the keys behind it, never the pointer.
    std::string keyChannelLabel = "keys";

    /// Sent to the phone on the keys channel the moment it opens, before any
    /// key can arrive. main.cpp sets it to the `hostInfo` message
    /// (encodeHostInfo), which tells the phone which OS it is typing into so it
    /// can translate Cmd <-> Ctrl itself. Transport does not know what the text
    /// means; empty sends nothing.
    std::string keyChannelHello;
};

enum class PeerState { connecting, connected, disconnected, failed, closed };

/// All callbacks arrive on libdatachannel's own threads and must not block.
struct PeerConnectionCallbacks {
    /// The offer this side generated, ready to hand to signaling.
    std::function<void(const std::string& sdp, const std::string& type)> onLocalDescription;

    /// One gathered ICE candidate. Trickled as they appear rather than waiting
    /// for gathering to finish, which is what keeps setup latency low.
    std::function<void(const std::string& candidate, const std::string& mid)> onLocalCandidate;

    std::function<void(PeerState)> onStateChange;

    /// The receiver lost enough that it cannot decode until it gets an intra
    /// frame (RTCP PLI or FIR). This is the entire recovery mechanism: the
    /// encoder sends no periodic keyframes, so ignoring this leaves the viewer
    /// frozen until the next explicit one.
    std::function<void()> onKeyframeRequest;

    /// One message from the phone on the input channel, still unparsed —
    /// transport does not know what input looks like. Unordered and
    /// unreliable, so these arrive out of order and with gaps by design.
    std::function<void(std::string message)> onInputMessage;

    /// The input channel closed while the session is otherwise alive. No
    /// further `pointerUp` can arrive, so whatever is held has to be released
    /// here or the desktop is left with a stuck mouse button.
    std::function<void()> onInputChannelClosed;

    /// One message from the `keys` channel, unparsed. Ordered and reliable:
    /// these arrive exactly once, in the order they were typed.
    std::function<void(std::string message)> onKeyMessage;

    /// The keys channel closed. No keyUp can arrive for anything held.
    std::function<void()> onKeyChannelClosed;
};

/// One WebRTC session to one viewer: send-only video and audio out, input
/// messages in.
class IPeerConnection {
public:
    virtual ~IPeerConnection() = default;

    /// Adds the media tracks and generates the offer. `onLocalDescription`
    /// fires before this returns or shortly after.
    virtual Status start(PeerConnectionCallbacks callbacks) = 0;

    /// The viewer's answer.
    virtual void setRemoteDescription(const std::string& sdp, const std::string& type) = 0;

    virtual void addRemoteCandidate(const std::string& candidate, const std::string& mid) = 0;

    /// Packetizes one encoded frame into RTP and sends it. Frames handed over
    /// before the track opens are dropped rather than queued: this is live
    /// video, and a backlog delivered late is worse than a gap.
    virtual void sendFrame(const EncodedFrame& frame) = 0;

    /// One Opus packet onto the audio track. Same drop-don't-queue rule as
    /// sendFrame, and a no-op when audio was not offered.
    virtual void sendAudio(const EncodedAudioFrame& frame) = 0;

    virtual void close() = 0;
};

std::unique_ptr<IPeerConnection> makePeerConnection(const PeerConnectionConfig& config);

}  // namespace desktophost
