package com.remotehost.signaling.ice;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import tools.jackson.databind.ObjectMapper;

/** Wires the relay provider. With no TURN key configured it issues nothing. */
@Configuration
@EnableConfigurationProperties(TurnProperties.class)
public class IceConfig {

    @Bean
    public IceServerProvider iceServerProvider(TurnProperties properties, ObjectMapper objectMapper) {
        return new CloudflareTurnProvider(properties, objectMapper);
    }
}
