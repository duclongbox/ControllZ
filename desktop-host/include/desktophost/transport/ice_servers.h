#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

namespace desktophost {

/// A TURN relay this host can allocate on, with the short-lived credentials
/// the signaling server issued for one session.
struct TurnServer {
    std::string host;
    uint16_t port = 3478;
    std::string username;
    /// A secret, even though it expires. Never log it.
    std::string password;
};

/// libjuice, the ICE agent inside libdatachannel, takes at most this many.
inline constexpr size_t kMaxTurnServers = 2;

/// Picks the relays this host can use out of `sessionStarted.iceServers`
/// (shared/schemas/sessionStarted.schema.json), given as its JSON text.
///
/// The list is written for a browser, so most of it does not apply here:
/// libjuice speaks TURN over UDP only, so `turns:` URLs and `?transport=tcp`
/// ones are skipped, as are the `stun:` entries (the host keeps its own STUN
/// list). That is enough — a relay allocated by either peer carries the
/// session, and the browser can reach the relay over TCP or TLS when its
/// network blocks UDP. What stays uncovered is a *host* on a network with no
/// UDP at all.
///
/// Returns an empty list for null, missing or malformed input: a session
/// without a relay is direct-only, never an error.
std::vector<TurnServer> parseRelayServers(std::string_view iceServersJson);

}  // namespace desktophost
