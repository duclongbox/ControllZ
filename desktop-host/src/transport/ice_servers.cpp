#include "desktophost/transport/ice_servers.h"

#include <charconv>

#include <nlohmann/json.hpp>

namespace desktophost {
namespace {

/// "turn:host:port?transport=udp" -> host and port, or false when this is not
/// a TURN-over-UDP URL.
bool parseTurnUdpUrl(const std::string& url, std::string* host, uint16_t* port) {
    constexpr std::string_view scheme = "turn:";
    if (url.compare(0, scheme.size(), scheme) != 0) return false;  // also rejects "turns:"

    std::string_view rest(url);
    rest.remove_prefix(scheme.size());

    const size_t query = rest.find('?');
    if (query != std::string_view::npos) {
        // No transport means UDP (RFC 7065); anything else named is not ours.
        const std::string_view params = rest.substr(query + 1);
        const size_t at = params.find("transport=");
        if (at != std::string_view::npos && params.substr(at + 10, 3) != "udp") return false;
        rest = rest.substr(0, query);
    }

    std::string_view hostPart = rest;
    std::string_view portPart;
    if (!rest.empty() && rest.front() == '[') {  // IPv6 literal
        const size_t close = rest.find(']');
        if (close == std::string_view::npos) return false;
        hostPart = rest.substr(1, close - 1);
        if (close + 1 < rest.size() && rest[close + 1] == ':') portPart = rest.substr(close + 2);
    } else if (const size_t colon = rest.rfind(':'); colon != std::string_view::npos) {
        hostPart = rest.substr(0, colon);
        portPart = rest.substr(colon + 1);
    }
    if (hostPart.empty()) return false;

    unsigned value = 3478;
    if (!portPart.empty()) {
        const auto result =
            std::from_chars(portPart.data(), portPart.data() + portPart.size(), value);
        if (result.ec != std::errc() || result.ptr != portPart.data() + portPart.size() ||
            value == 0 || value > 65535) {
            return false;
        }
    }
    *host = std::string(hostPart);
    *port = static_cast<uint16_t>(value);
    return true;
}

}  // namespace

std::vector<TurnServer> parseRelayServers(std::string_view iceServersJson) {
    std::vector<TurnServer> servers;
    const nlohmann::json list = nlohmann::json::parse(iceServersJson, nullptr, false);
    if (!list.is_array()) return servers;

    for (const nlohmann::json& entry : list) {
        if (!entry.is_object()) continue;
        const auto username = entry.find("username");
        const auto credential = entry.find("credential");
        const auto urls = entry.find("urls");
        if (username == entry.end() || !username->is_string() || credential == entry.end() ||
            !credential->is_string() || urls == entry.end() || !urls->is_array()) {
            continue;
        }
        for (const nlohmann::json& url : *urls) {
            if (servers.size() >= kMaxTurnServers) return servers;
            if (!url.is_string()) continue;
            TurnServer server;
            if (!parseTurnUdpUrl(url.get<std::string>(), &server.host, &server.port)) continue;
            server.username = username->get<std::string>();
            server.password = credential->get<std::string>();
            servers.push_back(std::move(server));
        }
    }
    return servers;
}

}  // namespace desktophost
