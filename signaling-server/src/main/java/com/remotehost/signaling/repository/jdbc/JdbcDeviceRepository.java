package com.remotehost.signaling.repository.jdbc;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.remotehost.signaling.domain.Device;
import com.remotehost.signaling.domain.DeviceType;
import com.remotehost.signaling.repository.DeviceRepository;

/** Postgres adapter for {@link DeviceRepository}, against the {@code devices} table. */
@Repository
public class JdbcDeviceRepository implements DeviceRepository {

    private final JdbcClient jdbc;

    public JdbcDeviceRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Insert-or-update by id. The services treat {@code save} as "persist this record as it now is",
     * which is an upsert; {@code created_at} and {@code device_type} never change after enrolment.
     */
    @Override
    public Device save(Device device) {
        jdbc.sql("""
                INSERT INTO devices (id, device_type, credential_hash, display_name, created_at, last_seen_at, user_id)
                VALUES (:id, CAST(:deviceType AS device_type), :credentialHash, :displayName, :createdAt, :lastSeenAt,
                        :userId)
                ON CONFLICT (id) DO UPDATE SET
                    credential_hash = EXCLUDED.credential_hash,
                    display_name    = EXCLUDED.display_name,
                    last_seen_at    = EXCLUDED.last_seen_at,
                    user_id         = EXCLUDED.user_id
                """)
                .param("id", device.id())
                .param("deviceType", device.deviceType().wireName())
                .param("credentialHash", device.credentialHash())
                .param("displayName", device.displayName())
                .param("createdAt", Timestamps.toSql(device.createdAt()))
                .param("lastSeenAt", Timestamps.toSql(device.lastSeenAt()))
                .param("userId", device.userId())
                .update();
        return device;
    }

    @Override
    public Optional<Device> findById(UUID id) {
        return jdbc.sql("SELECT * FROM devices WHERE id = :id")
                .param("id", id)
                .query(JdbcDeviceRepository::map)
                .optional();
    }

    @Override
    public List<Device> findByUserId(UUID userId) {
        return jdbc.sql("SELECT * FROM devices WHERE user_id = :userId ORDER BY created_at")
                .param("userId", userId)
                .query(JdbcDeviceRepository::map)
                .list();
    }

    @Override
    public boolean delete(UUID id) {
        return jdbc.sql("DELETE FROM devices WHERE id = :id").param("id", id).update() > 0;
    }

    @Override
    public long count() {
        return jdbc.sql("SELECT count(*) FROM devices").query(Long.class).single();
    }

    static Device map(ResultSet rs, int row) throws SQLException {
        return new Device(
                rs.getObject("id", UUID.class),
                DeviceType.fromWire(rs.getString("device_type")),
                rs.getString("credential_hash"),
                rs.getString("display_name"),
                Timestamps.fromSql(rs, "created_at"),
                Timestamps.fromSql(rs, "last_seen_at"),
                rs.getObject("user_id", UUID.class));
    }
}
