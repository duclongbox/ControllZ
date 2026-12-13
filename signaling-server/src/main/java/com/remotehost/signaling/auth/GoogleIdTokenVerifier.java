package com.remotehost.signaling.auth;

import java.util.Set;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.DefaultJWTClaimsVerifier;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;

/**
 * Verifies Google Identity Services ID tokens.
 *
 * <p>
 * Checks, in order: RS256 signature against Google's published keys, {@code aud} is our client id,
 * {@code exp}/{@code nbf} (with the library's default skew), {@code iss} is Google, and the claims
 * we rely on are present. The {@code nonce} is returned for the caller to match against one it
 * issued — that is what makes a token single-use and bound to the device that asked.
 *
 * <p>
 * The key source is injected so tests can sign tokens with a local key; production passes Google's
 * JWKS endpoint, which the library fetches lazily and caches.
 */
public class GoogleIdTokenVerifier implements IdTokenVerifier {

    /** Google issues with and without the scheme; both are documented as valid. */
    private static final Set<String> ISSUERS = Set.of("https://accounts.google.com", "accounts.google.com");

    private final DefaultJWTProcessor<SecurityContext> processor;
    private final boolean configured;

    public GoogleIdTokenVerifier(String clientId, JWKSource<SecurityContext> keys) {
        this.configured = clientId != null && !clientId.isBlank();
        this.processor = new DefaultJWTProcessor<>();
        processor.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, keys));
        processor.setJWTClaimsSetVerifier(new DefaultJWTClaimsVerifier<>(
                configured ? clientId : "unconfigured",
                null,
                Set.of("iss", "sub", "aud", "exp", "iat", "nonce")));
    }

    @Override
    public VerifiedIdentity verify(String idToken) throws InvalidIdTokenException, SignInUnavailableException {
        if (!configured) {
            throw new SignInUnavailableException();
        }
        if (idToken == null || idToken.isBlank()) {
            throw new InvalidIdTokenException("Missing ID token", null);
        }
        JWTClaimsSet claims;
        try {
            claims = processor.process(idToken, null);
        } catch (Exception e) {
            throw new InvalidIdTokenException("ID token rejected", e);
        }
        if (!ISSUERS.contains(claims.getIssuer())) {
            throw new InvalidIdTokenException("Unexpected issuer " + claims.getIssuer(), null);
        }
        try {
            return new VerifiedIdentity(
                    "google",
                    claims.getSubject(),
                    claims.getStringClaim("email"),
                    claims.getStringClaim("name"),
                    claims.getStringClaim("nonce"));
        } catch (java.text.ParseException e) {
            throw new InvalidIdTokenException("Malformed claims", e);
        }
    }
}
