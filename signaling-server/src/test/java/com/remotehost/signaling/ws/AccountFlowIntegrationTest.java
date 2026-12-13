package com.remotehost.signaling.ws;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import org.awaitility.Awaitility;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;

import com.remotehost.signaling.ice.IceServer;
import com.remotehost.signaling.ice.IceServerProvider;
import com.remotehost.signaling.support.TestIdTokens;

import tools.jackson.databind.ObjectMapper;

/**
 * Accounts over real connections: a phone signs in with Google, a desktop is added to the account
 * through a link request, and same-account access replaces the pairing code.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import({TestIdTokens.Config.class, AccountFlowIntegrationTest.Relay.class})
class AccountFlowIntegrationTest {

    /** A relay that needs no network: every session is handed this one list. */
    @TestConfiguration
    static class Relay {
        @Bean
        @Primary
        IceServerProvider testIceServerProvider() {
            return () -> List.of(
                    new IceServer(List.of("stun:relay.test:3478"), null, null),
                    new IceServer(
                            List.of("turn:relay.test:3478?transport=udp", "turns:relay.test:443?transport=tcp"),
                            "session-user",
                            "session-credential"));
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    ObjectMapper objectMapper;

    private static Map<String, Object> relayEntry(List<String> urls, String username, String credential) {
        Map<String, Object> entry = new java.util.HashMap<>();
        entry.put("urls", urls);
        entry.put("username", username);
        entry.put("credential", credential);
        return entry;
    }

    private TestSignalingClient connect() throws Exception {
        return new TestSignalingClient("ws://localhost:" + port + "/ws", objectMapper);
    }

    private Map<String, Object> register(TestSignalingClient client, String deviceType, String name) {
        client.send("register", Map.of("deviceType", deviceType, "displayName", name));
        Map<String, Object> registered = client.await("registered");
        assertThat(registered).containsEntry("account", null);
        return registered;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> signIn(TestSignalingClient client, String subject) {
        client.send("authNonceRequest");
        String nonce = (String) client.await("authNonce").get("nonce");
        client.send("signInWithGoogle", Map.of("idToken", TestIdTokens.token(subject, nonce)));
        return (Map<String, Object>) client.await("signedIn").get("account");
    }

    /** Desktop asks for a link request, the phone approves it; returns the desktop's id. */
    private String link(TestSignalingClient desktop, TestSignalingClient phone) {
        String desktopId = (String) register(desktop, "desktop", "Studio Mac").get("deviceId");
        desktop.send("linkRequestCreate");
        String token = (String) desktop.await("linkRequestIssued").get("token");

        phone.send("linkRequestLookup", Map.of("token", token));
        assertThat(phone.await("linkRequestInfo")).containsEntry("desktopDisplayName", "Studio Mac");

        phone.send("linkRequestApprove", Map.of("token", token));
        assertThat(phone.await("linkApproved")).containsEntry("deviceId", desktopId);
        return desktopId;
    }

    @Test
    void signedInPhoneConnectsToItsAccountsDesktopWithoutACode() throws Exception {
        try (TestSignalingClient desktop = connect();
                TestSignalingClient phone = connect()) {
            register(phone, "phone", "Pixel");
            Map<String, Object> account = signIn(phone, "alice");
            assertThat(account).containsEntry("displayName", "User alice");

            String desktopId = link(desktop, phone);
            assertThat(desktop.await("accountLinked").get("account")).isEqualTo(account);

            phone.send("connectRequest", Map.of("targetDeviceId", desktopId));
            Map<String, Object> desktopStart = desktop.await("sessionStarted");
            Map<String, Object> phoneStart = phone.await("sessionStarted");
            assertThat(desktopStart).containsEntry("role", "desktop");
            assertThat(phoneStart).containsEntry("role", "phone");

            // Both peers are handed the same relay list, credentials included.
            List<Map<String, Object>> expected = List.of(
                    relayEntry(List.of("stun:relay.test:3478"), null, null),
                    relayEntry(
                            List.of("turn:relay.test:3478?transport=udp", "turns:relay.test:443?transport=tcp"),
                            "session-user",
                            "session-credential"));
            assertThat(desktopStart.get("iceServers")).isEqualTo(expected);
            assertThat(phoneStart.get("iceServers")).isEqualTo(expected);
        }
    }

    @Test
    void aPhoneInAnotherAccountIsRejectedAsNotPaired() throws Exception {
        try (TestSignalingClient desktop = connect();
                TestSignalingClient alice = connect();
                TestSignalingClient bob = connect()) {
            register(alice, "phone", "Alice's phone");
            signIn(alice, "alice");
            String desktopId = link(desktop, alice);

            register(bob, "phone", "Bob's phone");
            signIn(bob, "bob");
            bob.send("connectRequest", Map.of("targetDeviceId", desktopId));

            assertThat(bob.await("connectRejected")).containsEntry("reason", "notPaired");
        }
    }

    @Test
    void reconnectingCarriesTheAccountInAuthenticated() throws Exception {
        Map<String, Object> registered;
        Map<String, Object> account;
        try (TestSignalingClient phone = connect()) {
            registered = register(phone, "phone", "Pixel");
            account = signIn(phone, "carol");
        }
        try (TestSignalingClient phone = connect()) {
            phone.send("authenticate", Map.of(
                    "deviceId", registered.get("deviceId"), "credential", registered.get("credential")));

            assertThat(phone.await("authenticated").get("account")).isEqualTo(account);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void removingADeviceCutsItOffImmediately() throws Exception {
        try (TestSignalingClient desktop = connect();
                TestSignalingClient phone = connect()) {
            String phoneId = (String) register(phone, "phone", "Pixel").get("deviceId");
            signIn(phone, "dave");
            String desktopId = link(desktop, phone);
            desktop.await("accountLinked");

            phone.send("listDevices");
            List<Map<String, Object>> devices = (List<Map<String, Object>>) phone.await("deviceList").get("devices");
            assertThat(devices).extracting(d -> d.get("deviceId")).containsExactly(phoneId, desktopId);
            assertThat(devices.get(0)).containsEntry("thisDevice", true).containsEntry("online", true);

            phone.send("removeDevice", Map.of("deviceId", desktopId));
            assertThat(phone.await("deviceRemoved")).containsEntry("deviceId", desktopId);
            assertThat(desktop.await("deviceRemoved")).containsEntry("deviceId", desktopId);

            Awaitility.await().atMost(Duration.ofSeconds(5)).until(() -> !desktop.isOpen());

            phone.send("connectRequest", Map.of("targetDeviceId", desktopId));
            assertThat(phone.await("connectRejected")).containsEntry("reason", "notPaired");
        }
    }

    @Test
    void accountMessagesNeedASignedInDevice() throws Exception {
        try (TestSignalingClient phone = connect()) {
            register(phone, "phone", "Pixel");

            phone.send("listDevices");
            assertThat(phone.await("error")).containsEntry("code", "notSignedIn");
            phone.send("linkRequestApprove", Map.of("token", "x"));
            assertThat(phone.await("error")).containsEntry("code", "notSignedIn");
        }
    }

    @Test
    void aForgedOrReplayedTokenIsRefused() throws Exception {
        try (TestSignalingClient phone = connect()) {
            register(phone, "phone", "Pixel");

            phone.send("signInWithGoogle", Map.of("idToken", TestIdTokens.token("eve", "never-issued")));
            assertThat(phone.await("error")).containsEntry("code", "invalidIdToken");

            phone.send("authNonceRequest");
            String nonce = (String) phone.await("authNonce").get("nonce");
            String forged = TestIdTokens.sign(TestIdTokens.claims("eve", nonce).build(), TestIdTokens.FOREIGN_KEY);
            phone.send("signInWithGoogle", Map.of("idToken", forged));
            assertThat(phone.await("error")).containsEntry("code", "invalidIdToken");
        }
    }
}
