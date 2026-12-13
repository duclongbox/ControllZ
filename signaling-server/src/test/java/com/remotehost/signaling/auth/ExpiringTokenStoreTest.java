package com.remotehost.signaling.auth;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

import org.junit.jupiter.api.Test;

class ExpiringTokenStoreTest {

    /** Just enough of a clock to move time forward. */
    private static final class MutableClock extends Clock {
        private Instant now = Instant.parse("2026-01-01T00:00:00Z");

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }
    }

    private final MutableClock clock = new MutableClock();
    private final ExpiringTokenStore<String> store = new ExpiringTokenStore<>(Duration.ofMinutes(10), clock);

    @Test
    void tokensAreUnguessableLengthAndUrlSafe() {
        String token = store.issue("v").token();

        assertThat(token).hasSize(22).matches("[A-Za-z0-9_-]+");
        assertThat(store.issue("v").token()).isNotEqualTo(token);
    }

    @Test
    void consumeIsSingleUseButPeekIsNot() {
        String token = store.issue("v").token();

        assertThat(store.peek(token)).isPresent();
        assertThat(store.peek(token)).isPresent();
        assertThat(store.consume(token)).map(ExpiringTokenStore.Entry::value).contains("v");
        assertThat(store.consume(token)).isEmpty();
        assertThat(store.peek(token)).isEmpty();
    }

    @Test
    void expiredTokensAreGone() {
        String token = store.issue("v").token();

        clock.now = clock.now.plus(Duration.ofMinutes(10));

        assertThat(store.peek(token)).isEmpty();
        assertThat(store.consume(token)).isEmpty();
    }

    @Test
    void revokeIfDropsMatchingTokens() {
        String keep = store.issue("keep").token();
        String drop = store.issue("drop").token();

        store.revokeIf("drop"::equals);

        assertThat(store.peek(keep)).isPresent();
        assertThat(store.peek(drop)).isEmpty();
    }

    @Test
    void unknownAndNullAreEmpty() {
        assertThat(store.consume("nope")).isEmpty();
        assertThat(store.consume(null)).isEmpty();
        assertThat(store.peek(null)).isEmpty();
    }
}
