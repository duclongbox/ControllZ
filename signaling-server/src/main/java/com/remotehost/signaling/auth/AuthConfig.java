package com.remotehost.signaling.auth;

import java.net.MalformedURLException;
import java.net.URI;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.SecurityContext;

/**
 * Wires the Google verifier. Tests add a {@code @Primary} {@link IdTokenVerifier} that trusts a
 * locally generated key instead.
 */
@Configuration
@EnableConfigurationProperties(AuthProperties.class)
public class AuthConfig {

    @Bean
    public IdTokenVerifier idTokenVerifier(AuthProperties properties) throws MalformedURLException {
        return new GoogleIdTokenVerifier(
                properties.googleClientId(),
                JWKSourceBuilder.<SecurityContext>create(URI.create(properties.googleJwksUri()).toURL()).build());
    }
}
