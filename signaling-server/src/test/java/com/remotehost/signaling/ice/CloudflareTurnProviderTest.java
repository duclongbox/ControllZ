package com.remotehost.signaling.ice;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.sun.net.httpserver.HttpServer;

import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

/** The provider against a local stand-in for Cloudflare's credential endpoint. */
class CloudflareTurnProviderTest {

    private final ObjectMapper objectMapper = JsonMapper.builder().build();
    private HttpServer server;
    private final AtomicReference<String> seenPath = new AtomicReference<>();
    private final AtomicReference<String> seenAuth = new AtomicReference<>();
    private final AtomicReference<String> seenBody = new AtomicReference<>();
    private volatile int status = 201;
    private volatile String reply = "{}";

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", exchange -> {
            seenPath.set(exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath());
            seenAuth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            seenBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = reply.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private CloudflareTurnProvider provider(String keyId, String token) {
        return new CloudflareTurnProvider(
                new TurnProperties(
                        keyId, token, Duration.ofHours(2), "http://127.0.0.1:" + server.getAddress().getPort()),
                objectMapper);
    }

    @Test
    void asksForACredentialAndReturnsTheListWithoutPort53() {
        reply = """
                {"iceServers":[
                  {"urls":["stun:stun.cloudflare.com:3478","stun:stun.cloudflare.com:53"]},
                  {"urls":["turn:turn.cloudflare.com:3478?transport=udp",
                           "turn:turn.cloudflare.com:53?transport=udp",
                           "turns:turn.cloudflare.com:443?transport=tcp"],
                   "username":"u","credential":"c"}]}""";

        List<IceServer> servers = provider("key-1", "secret-token").issue();

        assertThat(seenPath.get()).isEqualTo("POST /v1/turn/keys/key-1/credentials/generate-ice-servers");
        assertThat(seenAuth.get()).isEqualTo("Bearer secret-token");
        assertThat(seenBody.get()).isEqualTo("{\"ttl\":7200}");
        assertThat(servers)
                .containsExactly(
                        new IceServer(List.of("stun:stun.cloudflare.com:3478"), null, null),
                        new IceServer(
                                List.of(
                                        "turn:turn.cloudflare.com:3478?transport=udp",
                                        "turns:turn.cloudflare.com:443?transport=tcp"),
                                "u",
                                "c"));
    }

    @Test
    void issuesNothingAndCallsNoOneWhenNoKeyIsConfigured() {
        assertThat(provider("", "").issue()).isNull();
        assertThat(provider(null, "token").issue()).isNull();
        assertThat(seenPath.get()).isNull();
    }

    @Test
    void aRefusalOrGarbageLeavesTheSessionDirectOnlyRatherThanFailingIt() {
        status = 401;
        assertThat(provider("key-1", "wrong").issue()).isNull();

        status = 201;
        reply = "not json";
        assertThat(provider("key-1", "token").issue()).isNull();

        reply = "{\"iceServers\":[]}";
        assertThat(provider("key-1", "token").issue()).isNull();
    }

    @Test
    void anUnreachableProviderLeavesTheSessionDirectOnly() {
        CloudflareTurnProvider provider = provider("key-1", "token");
        server.stop(0);
        assertThat(provider.issue()).isNull();
    }

    @Test
    void theCredentialNeverAppearsWhenAnEntryIsPrinted() {
        assertThat(new IceServer(List.of("turn:t:3478"), "u", "very-secret").toString())
                .doesNotContain("very-secret");
    }
}
