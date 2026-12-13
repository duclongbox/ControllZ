package com.remotehost.signaling.ice;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/**
 * Asks Cloudflare's TURN service for a fresh, short-lived credential per session.
 * <p>
 * The API token never leaves this server; what goes to the peers is only the generated username
 * and credential, which expire on their own. A failure here must not fail the session — most
 * sessions connect directly and never touch the relay — so every error path returns null and the
 * peers carry on with STUN alone.
 */
public class CloudflareTurnProvider implements IceServerProvider {

    private static final Logger log = LoggerFactory.getLogger(CloudflareTurnProvider.class);

    /** The call sits in front of every session start, so it gets a short leash. */
    private static final Duration TIMEOUT = Duration.ofSeconds(3);

    private final TurnProperties properties;
    private final ObjectMapper objectMapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(TIMEOUT).build();

    public CloudflareTurnProvider(TurnProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Generated(List<IceServer> iceServers) {
    }

    @Override
    public List<IceServer> issue() {
        if (!properties.configured()) {
            return null;
        }
        try {
            String body = objectMapper.writeValueAsString(
                    Map.of("ttl", properties.credentialTtl().toSeconds()));
            HttpRequest request = HttpRequest.newBuilder(URI.create(properties.apiBase()
                    + "/v1/turn/keys/"
                    + properties.cloudflareKeyId()
                    + "/credentials/generate-ice-servers"))
                    .timeout(TIMEOUT)
                    .header("Authorization", "Bearer " + properties.cloudflareApiToken())
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(body))
                    .build();
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() / 100 != 2) {
                // The body can echo the request; the status alone says enough.
                log.warn("TURN provider answered HTTP {}; this session is direct-only", response.statusCode());
                return null;
            }
            List<IceServer> servers = usable(objectMapper.readValue(response.body(), Generated.class));
            return servers.isEmpty() ? null : servers;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } catch (IOException | JacksonException | IllegalArgumentException e) {
            log.warn("TURN provider unreachable ({}); this session is direct-only", e.toString());
            return null;
        }
    }

    /**
     * Drops what no peer can use: entries with no URLs, and URLs on port 53, which browsers refuse
     * to connect to and would otherwise sit timing out during gathering.
     */
    private static List<IceServer> usable(Generated generated) {
        List<IceServer> servers = new ArrayList<>();
        if (generated == null || generated.iceServers() == null) {
            return servers;
        }
        for (IceServer server : generated.iceServers()) {
            if (server == null || server.urls() == null) {
                continue;
            }
            List<String> urls = server.urls().stream()
                    .filter(url -> url != null && !url.matches("^[a-z]+:[^?]*:53(\\?.*)?$"))
                    .toList();
            if (!urls.isEmpty()) {
                servers.add(new IceServer(urls, server.username(), server.credential()));
            }
        }
        return servers;
    }
}
