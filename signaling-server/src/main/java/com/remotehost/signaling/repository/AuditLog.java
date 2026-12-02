package com.remotehost.signaling.repository;

import java.util.UUID;

/**
 * Append-only trail of security-relevant events: sign-ins, devices added to or removed from an
 * account, sessions started. Either id may be null when the event has none.
 */
public interface AuditLog {

    void record(String kind, UUID userId, UUID deviceId, String ip);
}
