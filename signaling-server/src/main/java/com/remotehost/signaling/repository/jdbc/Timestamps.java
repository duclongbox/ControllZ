package com.remotehost.signaling.repository.jdbc;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;

/**
 * {@link Instant} ↔ {@code timestamptz}. The Postgres driver binds and reads {@link OffsetDateTime}
 * and {@link Timestamp} but not {@code Instant}, so every adapter converts through here.
 */
final class Timestamps {

    private Timestamps() {
    }

    static Timestamp toSql(Instant instant) {
        return instant == null ? null : Timestamp.from(instant);
    }

    static Instant fromSql(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }
}
