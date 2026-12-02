package com.remotehost.signaling.support;

import java.time.Instant;
import java.util.Date;
import java.util.UUID;

import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.remotehost.signaling.auth.GoogleIdTokenVerifier;
import com.remotehost.signaling.auth.IdTokenVerifier;

/**
 * Google-shaped ID tokens signed with a key generated per JVM, and a verifier that trusts it.
 *
 * <p>
 * {@code @Import(TestIdTokens.Config.class)} in a Spring test swaps the real verifier (which would
 * fetch Google's keys) for one that checks these tokens with exactly the same code path.
 */
public final class TestIdTokens {

    public static final String CLIENT_ID = "test-client.apps.googleusercontent.com";
    public static final RSAKey KEY = generate();
    /** A second key Google never published: tokens signed with it must be rejected. */
    public static final RSAKey FOREIGN_KEY = generate();

    private TestIdTokens() {
    }

    private static RSAKey generate() {
        try {
            return new RSAKeyGenerator(2048).keyID(UUID.randomUUID().toString()).generate();
        } catch (JOSEException e) {
            throw new IllegalStateException(e);
        }
    }

    public static GoogleIdTokenVerifier verifier() {
        return new GoogleIdTokenVerifier(CLIENT_ID, new ImmutableJWKSet<>(new JWKSet(KEY.toPublicJWK())));
    }

    /** The claims a real Google ID token carries; tests break one at a time. */
    public static JWTClaimsSet.Builder claims(String subject, String nonce) {
        Instant now = Instant.now();
        return new JWTClaimsSet.Builder()
                .issuer("https://accounts.google.com")
                .subject(subject)
                .audience(CLIENT_ID)
                .issueTime(Date.from(now))
                .expirationTime(Date.from(now.plusSeconds(3600)))
                .claim("nonce", nonce)
                .claim("email", subject + "@example.com")
                .claim("name", "User " + subject);
    }

    public static String sign(JWTClaimsSet claims, RSAKey key) {
        try {
            SignedJWT jwt = new SignedJWT(
                    new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(key.getKeyID()).build(), claims);
            jwt.sign(new RSASSASigner(key));
            return jwt.serialize();
        } catch (JOSEException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String token(String subject, String nonce) {
        return sign(claims(subject, nonce).build(), KEY);
    }

    @TestConfiguration
    public static class Config {
        @Bean
        @Primary
        IdTokenVerifier testIdTokenVerifier() {
            return verifier();
        }
    }
}
