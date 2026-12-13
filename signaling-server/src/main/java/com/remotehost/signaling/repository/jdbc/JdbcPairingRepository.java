package com.remotehost.signaling.repository.jdbc;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.remotehost.signaling.domain.Pairing;
import com.remotehost.signaling.repository.PairingRepository;

/**
 * Postgres adapter for {@link PairingRepository}, against the {@code pairings} table.
 *
 * <p>
 * {@code pairings_active_uniq} enforces at most one active pairing per (desktop, phone); a save
 * that would break it surfaces as Spring's {@code DuplicateKeyException}.
 */
@Repository
public class JdbcPairingRepository implements PairingRepository {

    private final JdbcClient jdbc;

    public JdbcPairingRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Insert-or-update by id; the only field that changes after creation is {@code revoked_at}. */
    @Override
    public Pairing save(Pairing pairing) {
        jdbc.sql("""
                INSERT INTO pairings (id, desktop_device_id, phone_device_id, created_at, revoked_at)
                VALUES (:id, :desktop, :phone, :createdAt, :revokedAt)
                ON CONFLICT (id) DO UPDATE SET revoked_at = EXCLUDED.revoked_at
                """)
                .param("id", pairing.id())
                .param("desktop", pairing.desktopDeviceId())
                .param("phone", pairing.phoneDeviceId())
                .param("createdAt", Timestamps.toSql(pairing.createdAt()))
                .param("revokedAt", Timestamps.toSql(pairing.revokedAt()))
                .update();
        return pairing;
    }

    @Override
    public Optional<Pairing> findById(UUID id) {
        return jdbc.sql("SELECT * FROM pairings WHERE id = :id")
                .param("id", id)
                .query(JdbcPairingRepository::map)
                .optional();
    }

    @Override
    public Optional<Pairing> findActiveBetween(UUID desktopDeviceId, UUID phoneDeviceId) {
        return jdbc.sql("""
                SELECT * FROM pairings
                WHERE phone_device_id = :phone AND desktop_device_id = :desktop AND revoked_at IS NULL
                """)
                .param("phone", phoneDeviceId)
                .param("desktop", desktopDeviceId)
                .query(JdbcPairingRepository::map)
                .optional();
    }

    @Override
    public List<Pairing> findActiveForDevice(UUID deviceId) {
        return jdbc.sql("""
                SELECT * FROM pairings
                WHERE (desktop_device_id = :id OR phone_device_id = :id) AND revoked_at IS NULL
                ORDER BY created_at
                """)
                .param("id", deviceId)
                .query(JdbcPairingRepository::map)
                .list();
    }

    @Override
    public long count() {
        return jdbc.sql("SELECT count(*) FROM pairings").query(Long.class).single();
    }

    private static Pairing map(ResultSet rs, int row) throws SQLException {
        return new Pairing(
                rs.getObject("id", UUID.class),
                rs.getObject("desktop_device_id", UUID.class),
                rs.getObject("phone_device_id", UUID.class),
                Timestamps.fromSql(rs, "created_at"),
                Timestamps.fromSql(rs, "revoked_at"));
    }
}
