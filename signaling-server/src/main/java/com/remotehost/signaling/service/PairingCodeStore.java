package com.remotehost.signaling.service;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.stereotype.Component;

/**
 * Short-lived, single-use pairing codes.
 *
 * <p>
 * In memory on purpose, and not in Postgres: a code is ephemeral by definition, and one that
 * survives a server restart is a liability rather than a feature.
 *
 * <p>
 * Codes are eight characters from a 31-symbol alphabet with the look-alikes ({@code 0 O 1 I L})
 * removed — about 8.5 × 10¹¹ values. The space matters because a code is not tied to the desktop
 * it was issued for: a guess succeeds against <em>any</em> outstanding code, so the odds scale
 * with how many desktops are showing one. Single use, the ~5 minute expiry and the per-IP attempt
 * limiting applied at the edge keep that from being brute-forceable.
 */
@Component
public class PairingCodeStore {

    public static final Duration TTL = Duration.ofMinutes(5);
    public static final String ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    public static final int LENGTH = 8;

    private final Map<String, Entry> codes = new ConcurrentHashMap<>();
    private final SecureRandom random = new SecureRandom();
    private final Clock clock;

    public PairingCodeStore(Clock clock) {
        this.clock = clock;
    }

    /** An outstanding code and the desktop that owns it. */
    public record Entry(String code, UUID desktopDeviceId, Instant expiresAt) {
        public boolean isExpired(Instant now) {
            return !now.isBefore(expiresAt);
        }
    }

    /**
     * Issues a code for a desktop, replacing any code that desktop already had outstanding — a desktop
     * showing a new code on screen must invalidate the old one.
     */
    public Entry issue(UUID desktopDeviceId) {
        codes.values().removeIf(e -> e.desktopDeviceId().equals(desktopDeviceId));
        purgeExpired();

        String code;
        do {
            code = generate();
        } while (codes.containsKey(code));

        Entry entry = new Entry(code, desktopDeviceId, clock.instant().plus(TTL));
        codes.put(code, entry);
        return entry;
    }

    /**
     * Redeems a code, removing it. Empty when unknown, expired or malformed — the caller cannot tell
     * which. Accepts the displayed {@code XXXX-XXXX} form and lowercase, see {@link #normalise}.
     */
    public Optional<Entry> consume(String code) {
        String normalised = normalise(code);
        if (normalised == null) {
            return Optional.empty();
        }
        Entry entry = codes.remove(normalised);
        if (entry == null || entry.isExpired(clock.instant())) {
            return Optional.empty();
        }
        return Optional.of(entry);
    }

    /** Drops an outstanding code, e.g. when the issuing desktop disconnects. */
    public void revokeFor(UUID desktopDeviceId) {
        codes.values().removeIf(e -> e.desktopDeviceId().equals(desktopDeviceId));
    }

    public int outstandingCount() {
        purgeExpired();
        return codes.size();
    }

    /**
     * The canonical form of a typed code: uppercase, with the separator and any whitespace dropped.
     * Null when what is left is not a well-formed code.
     */
    public static String normalise(String code) {
        if (code == null) {
            return null;
        }
        String canonical = code.replaceAll("[\\s-]", "").toUpperCase(Locale.ROOT);
        if (canonical.length() != LENGTH) {
            return null;
        }
        for (int i = 0; i < canonical.length(); i++) {
            if (ALPHABET.indexOf(canonical.charAt(i)) < 0) {
                return null;
            }
        }
        return canonical;
    }

    private String generate() {
        StringBuilder code = new StringBuilder(LENGTH);
        for (int i = 0; i < LENGTH; i++) {
            code.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        }
        return code.toString();
    }

    private void purgeExpired() {
        Instant now = clock.instant();
        codes.values().removeIf(e -> e.isExpired(now));
    }
}
