package com.remotehost.signaling.repository.jdbc;

import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.remotehost.signaling.repository.AuditLog;

/** Postgres adapter for {@link AuditLog}, against {@code audit_events}. */
@Repository
public class JdbcAuditLog implements AuditLog {

    private final JdbcClient jdbc;

    public JdbcAuditLog(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void record(String kind, UUID userId, UUID deviceId, String ip) {
        jdbc.sql("""
                INSERT INTO audit_events (id, user_id, device_id, kind, ip)
                VALUES (:id, :userId, :deviceId, :kind, :ip)
                """)
                .param("id", UUID.randomUUID())
                .param("userId", userId)
                .param("deviceId", deviceId)
                .param("kind", kind)
                .param("ip", ip)
                .update();
    }
}
