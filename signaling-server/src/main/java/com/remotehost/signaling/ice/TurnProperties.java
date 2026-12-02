package com.remotehost.signaling.ice;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * TURN relay configuration (Cloudflare Realtime TURN).
 *
 * @param cloudflareKeyId
 *            the TURN key's id. Unset (with the token) means no relay: sessions carry no
 *            {@code iceServers} and connect directly or not at all. Set {@code TURN_KEY_ID}.
 * @param cloudflareApiToken
 *            the TURN key's API token; a secret. Set {@code TURN_KEY_API_TOKEN}.
 * @param credentialTtl
 *            how long issued credentials stay valid. Longer than any expected session, short enough
 *            that a leaked one is useless the next day.
 * @param apiBase
 *            the provider's API; only overridden in tests
 */
@ConfigurationProperties(prefix = "signaling.turn")
public record TurnProperties(String cloudflareKeyId, String cloudflareApiToken, Duration credentialTtl,
        String apiBase) {

    public TurnProperties {
        if (credentialTtl == null) {
            credentialTtl = Duration.ofHours(12);
        }
        if (apiBase == null || apiBase.isBlank()) {
            apiBase = "https://rtc.live.cloudflare.com";
        }
    }

    public boolean configured() {
        return cloudflareKeyId != null
                && !cloudflareKeyId.isBlank()
                && cloudflareApiToken != null
                && !cloudflareApiToken.isBlank();
    }
}
