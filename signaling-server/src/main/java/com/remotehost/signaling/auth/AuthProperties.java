package com.remotehost.signaling.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Sign-in configuration.
 *
 * @param googleClientId
 *            the OAuth client id ID tokens must be issued for ({@code aud}). Unset means sign-in is
 *            unavailable: {@code signInWithGoogle} answers {@code signInUnavailable} and everything
 *            else keeps working. Set {@code GOOGLE_CLIENT_ID} in each environment.
 * @param googleJwksUri
 *            where Google publishes its signing keys; only overridden in tests
 */
@ConfigurationProperties(prefix = "signaling.auth")
public record AuthProperties(String googleClientId, String googleJwksUri) {

    public AuthProperties {
        if (googleJwksUri == null || googleJwksUri.isBlank()) {
            googleJwksUri = "https://www.googleapis.com/oauth2/v3/certs";
        }
    }
}
