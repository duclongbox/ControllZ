package com.remotehost.signaling.domain;

import java.time.Instant;
import java.util.UUID;

/**
 * An account. It owns devices; how it signs in lives in {@code user_identities}, keyed by the
 * provider's subject, never by {@code email} — that is display-only.
 */
public record User(UUID id, String displayName, String email, Instant createdAt, Instant disabledAt) {

    public boolean isActive() {
        return disabledAt == null;
    }
}
