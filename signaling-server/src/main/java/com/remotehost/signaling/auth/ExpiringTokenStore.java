package com.remotehost.signaling.auth;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;

/**
 * Short-lived, single-use random tokens, each carrying a value. In memory for the same reason as
 * {@code PairingCodeStore}: these are ephemeral by definition, and one that survives a restart is a
 * liability rather than a feature.
 *
 * <p>
 * Tokens are 128 random bits, base64url without padding (22 characters) — unguessable, so unlike
 * a pairing code they need no attempt limiting.
 */
public class ExpiringTokenStore<V> {

    /** An outstanding token and what it stands for. */
    public record Entry<V>(String token, V value, Instant expiresAt) {
        boolean isExpired(Instant now) {
            return !now.isBefore(expiresAt);
        }
    }

    private static final Base64.Encoder ENCODER = Base64.getUrlEncoder().withoutPadding();

    private final Map<String, Entry<V>> entries = new ConcurrentHashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final Duration ttl;
    private final Clock clock;

    public ExpiringTokenStore(Duration ttl, Clock clock) {
        this.ttl = ttl;
        this.clock = clock;
    }

    public Entry<V> issue(V value) {
        purgeExpired();
        byte[] bytes = new byte[16];
        random.nextBytes(bytes);
        Entry<V> entry = new Entry<>(ENCODER.encodeToString(bytes), value, clock.instant().plus(ttl));
        entries.put(entry.token(), entry);
        return entry;
    }

    /** Looks a token up without using it. Empty when unknown or expired. */
    public Optional<Entry<V>> peek(String token) {
        if (token == null) {
            return Optional.empty();
        }
        Entry<V> entry = entries.get(token);
        return entry == null || entry.isExpired(clock.instant()) ? Optional.empty() : Optional.of(entry);
    }

    /** Uses a token up. Empty when unknown, expired or already used — indistinguishably. */
    public Optional<Entry<V>> consume(String token) {
        if (token == null) {
            return Optional.empty();
        }
        Entry<V> entry = entries.remove(token);
        return entry == null || entry.isExpired(clock.instant()) ? Optional.empty() : Optional.of(entry);
    }

    /** Drops every outstanding token whose value matches, e.g. when its owner asks for a new one. */
    public void revokeIf(Predicate<V> matches) {
        entries.values().removeIf(e -> matches.test(e.value()));
    }

    private void purgeExpired() {
        Instant now = clock.instant();
        entries.values().removeIf(e -> e.isExpired(now));
    }
}
