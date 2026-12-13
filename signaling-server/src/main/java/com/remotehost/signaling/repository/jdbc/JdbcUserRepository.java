package com.remotehost.signaling.repository.jdbc;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import com.remotehost.signaling.domain.User;
import com.remotehost.signaling.repository.UserRepository;

/** Postgres adapter for {@link UserRepository}, against {@code users} and {@code user_identities}. */
@Repository
public class JdbcUserRepository implements UserRepository {

    private final JdbcClient jdbc;

    public JdbcUserRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public User save(User user) {
        jdbc.sql("""
                INSERT INTO users (id, display_name, email, created_at, disabled_at)
                VALUES (:id, :displayName, :email, :createdAt, :disabledAt)
                ON CONFLICT (id) DO UPDATE SET
                    display_name = EXCLUDED.display_name,
                    email        = EXCLUDED.email,
                    disabled_at  = EXCLUDED.disabled_at
                """)
                .param("id", user.id())
                .param("displayName", user.displayName())
                .param("email", user.email())
                .param("createdAt", Timestamps.toSql(user.createdAt()))
                .param("disabledAt", Timestamps.toSql(user.disabledAt()))
                .update();
        return user;
    }

    @Override
    public Optional<User> findById(UUID id) {
        return jdbc.sql("SELECT * FROM users WHERE id = :id")
                .param("id", id)
                .query(JdbcUserRepository::map)
                .optional();
    }

    @Override
    public Optional<User> findByIdentity(String provider, String subject) {
        return jdbc.sql("""
                SELECT u.* FROM users u
                JOIN user_identities i ON i.user_id = u.id
                WHERE i.provider = CAST(:provider AS identity_provider) AND i.subject = :subject
                """)
                .param("provider", provider)
                .param("subject", subject)
                .query(JdbcUserRepository::map)
                .optional();
    }

    @Override
    public void addIdentity(String provider, String subject, UUID userId) {
        jdbc.sql("""
                INSERT INTO user_identities (provider, subject, user_id)
                VALUES (CAST(:provider AS identity_provider), :subject, :userId)
                """)
                .param("provider", provider)
                .param("subject", subject)
                .param("userId", userId)
                .update();
    }

    private static User map(ResultSet rs, int row) throws SQLException {
        return new User(
                rs.getObject("id", UUID.class),
                rs.getString("display_name"),
                rs.getString("email"),
                Timestamps.fromSql(rs, "created_at"),
                Timestamps.fromSql(rs, "disabled_at"));
    }
}
