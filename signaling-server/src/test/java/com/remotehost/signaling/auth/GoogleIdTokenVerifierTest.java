package com.remotehost.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.Date;

import org.junit.jupiter.api.Test;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.remotehost.signaling.support.TestIdTokens;

/** Every way a Google ID token can be wrong must be refused, and refused the same way. */
class GoogleIdTokenVerifierTest {

    private final GoogleIdTokenVerifier verifier = TestIdTokens.verifier();

    @Test
    void acceptsAWellFormedToken() throws Exception {
        VerifiedIdentity identity = verifier.verify(TestIdTokens.token("alice", "n-1"));

        assertThat(identity.provider()).isEqualTo("google");
        assertThat(identity.subject()).isEqualTo("alice");
        assertThat(identity.email()).isEqualTo("alice@example.com");
        assertThat(identity.name()).isEqualTo("User alice");
        assertThat(identity.nonce()).isEqualTo("n-1");
    }

    @Test
    void acceptsTheSchemelessIssuerGoogleAlsoUses() throws Exception {
        String token = TestIdTokens.sign(
                TestIdTokens.claims("alice", "n").issuer("accounts.google.com").build(), TestIdTokens.KEY);

        assertThat(verifier.verify(token).subject()).isEqualTo("alice");
    }

    @Test
    void rejectsATokenSignedWithAKeyGoogleDidNotPublish() {
        String forged = TestIdTokens.sign(TestIdTokens.claims("alice", "n").build(), TestIdTokens.FOREIGN_KEY);

        assertThatThrownBy(() -> verifier.verify(forged)).isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void rejectsATokenIssuedForAnotherApp() {
        String token = TestIdTokens.sign(
                TestIdTokens.claims("alice", "n").audience("someone-else.apps.googleusercontent.com").build(),
                TestIdTokens.KEY);

        assertThatThrownBy(() -> verifier.verify(token)).isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void rejectsAnotherIssuer() {
        String token = TestIdTokens.sign(
                TestIdTokens.claims("alice", "n").issuer("https://evil.example").build(), TestIdTokens.KEY);

        assertThatThrownBy(() -> verifier.verify(token)).isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void rejectsAnExpiredToken() {
        Instant past = Instant.now().minusSeconds(7200);
        String token = TestIdTokens.sign(
                TestIdTokens.claims("alice", "n")
                        .issueTime(Date.from(past))
                        .expirationTime(Date.from(past.plusSeconds(3600)))
                        .build(),
                TestIdTokens.KEY);

        assertThatThrownBy(() -> verifier.verify(token)).isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void rejectsATokenWithoutANonce() {
        String token = TestIdTokens.sign(TestIdTokens.claims("alice", null).build(), TestIdTokens.KEY);

        assertThatThrownBy(() -> verifier.verify(token)).isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void rejectsGarbage() {
        assertThatThrownBy(() -> verifier.verify("not.a.jwt"))
                .isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
        assertThatThrownBy(() -> verifier.verify(null)).isInstanceOf(IdTokenVerifier.InvalidIdTokenException.class);
    }

    @Test
    void isUnavailableWithoutAClientId() {
        GoogleIdTokenVerifier unconfigured = new GoogleIdTokenVerifier(
                null, new ImmutableJWKSet<>(new JWKSet(TestIdTokens.KEY.toPublicJWK())));

        assertThatThrownBy(() -> unconfigured.verify(TestIdTokens.token("alice", "n")))
                .isInstanceOf(IdTokenVerifier.SignInUnavailableException.class);
    }
}
