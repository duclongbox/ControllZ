package com.remotehost.signaling.repository.jdbc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;

import com.remotehost.signaling.domain.Device;
import com.remotehost.signaling.domain.DeviceType;
import com.remotehost.signaling.domain.Pairing;
import com.remotehost.signaling.domain.User;

/**
 * The Postgres adapters against the real schema (Flyway-migrated embedded Postgres): round trips,
 * and the constraints the in-memory test doubles do not model.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.NONE)
class JdbcRepositoryIntegrationTest {

    // Postgres keeps microseconds; truncate so round-tripped instants compare equal.
    private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.MICROS);

    @Autowired
    JdbcDeviceRepository devices;

    @Autowired
    JdbcPairingRepository pairings;

    @Autowired
    JdbcUserRepository users;

    @Autowired
    JdbcAuditLog audit;

    @Autowired
    JdbcClient jdbc;

    private User user(String subject) {
        User user = users.save(new User(UUID.randomUUID(), "User " + subject, subject + "@example.com", NOW, null));
        users.addIdentity("google", subject + "-" + UUID.randomUUID(), user.id());
        return user;
    }

    private Device device(DeviceType type) {
        return devices.save(new Device(UUID.randomUUID(), type, "salt:hash", type + " device", NOW, null, null));
    }

    @Test
    void deviceRoundTripsAndUpdatesInPlace() {
        Device saved = device(DeviceType.DESKTOP);

        assertThat(devices.findById(saved.id())).contains(saved);

        Device renamed = devices.save(saved.withDisplayName("Studio Mac").withLastSeenAt(NOW.plusSeconds(5)));
        assertThat(devices.findById(saved.id())).contains(renamed);
    }

    @Test
    void unknownDeviceIsEmpty() {
        assertThat(devices.findById(UUID.randomUUID())).isEmpty();
    }

    @Test
    void activePairingIsFoundFromEitherEndUntilRevoked() {
        Device desktop = device(DeviceType.DESKTOP);
        Device phone = device(DeviceType.PHONE);
        Pairing pairing = pairings.save(new Pairing(UUID.randomUUID(), desktop.id(), phone.id(), NOW, null));

        assertThat(pairings.findActiveBetween(desktop.id(), phone.id())).contains(pairing);
        assertThat(pairings.findActiveForDevice(desktop.id())).containsExactly(pairing);
        assertThat(pairings.findActiveForDevice(phone.id())).containsExactly(pairing);

        Pairing revoked = pairings.save(pairing.revoke(NOW.plusSeconds(1)));
        assertThat(pairings.findActiveBetween(desktop.id(), phone.id())).isEmpty();
        assertThat(pairings.findActiveForDevice(phone.id())).isEmpty();
        assertThat(pairings.findById(pairing.id())).contains(revoked);
    }

    @Test
    void secondActivePairingForTheSamePairIsRefusedButRePairingAfterRevokeWorks() {
        Device desktop = device(DeviceType.DESKTOP);
        Device phone = device(DeviceType.PHONE);
        Pairing first = pairings.save(new Pairing(UUID.randomUUID(), desktop.id(), phone.id(), NOW, null));

        assertThatThrownBy(() -> pairings.save(
                new Pairing(UUID.randomUUID(), desktop.id(), phone.id(), NOW, null)))
                .isInstanceOf(DuplicateKeyException.class);

        pairings.save(first.revoke(NOW));
        Pairing again = pairings.save(new Pairing(UUID.randomUUID(), desktop.id(), phone.id(), NOW, null));
        assertThat(pairings.findActiveBetween(desktop.id(), phone.id())).contains(again);
    }

    @Test
    void usersAreFoundByProviderSubjectAndAnIdentityBelongsToOneAccount() {
        String subject = "sub-" + UUID.randomUUID();
        User user = users.save(new User(UUID.randomUUID(), "Alice", "alice@example.com", NOW, null));
        users.addIdentity("google", subject, user.id());

        assertThat(users.findByIdentity("google", subject)).contains(user);
        assertThat(users.findByIdentity("google", "someone-else")).isEmpty();

        User other = users.save(new User(UUID.randomUUID(), "Mallory", null, NOW, null));
        assertThatThrownBy(() -> users.addIdentity("google", subject, other.id()))
                .isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void devicesAreListedByAccountAndDeleted() {
        User user = user("bob");
        Device phone = devices.save(device(DeviceType.PHONE).withUserId(user.id()));
        Device desktop = devices.save(device(DeviceType.DESKTOP).withUserId(user.id()));
        device(DeviceType.PHONE); // signed out, not listed

        assertThat(devices.findByUserId(user.id())).containsExactly(phone, desktop);

        assertThat(devices.delete(desktop.id())).isTrue();
        assertThat(devices.delete(desktop.id())).isFalse();
        assertThat(devices.findByUserId(user.id())).containsExactly(phone);
    }

    @Test
    void auditEventsAreWritten() {
        UUID deviceId = UUID.randomUUID();
        audit.record("signIn", null, deviceId, "203.0.113.7");

        assertThat(jdbc.sql("SELECT kind, ip FROM audit_events WHERE device_id = :id")
                .param("id", deviceId)
                .query((rs, n) -> rs.getString("kind") + "@" + rs.getString("ip"))
                .single()).isEqualTo("signIn@203.0.113.7");
    }

    @Test
    void deletingADeviceCascadesToItsPairings() {
        Device desktop = device(DeviceType.DESKTOP);
        Device phone = device(DeviceType.PHONE);
        Pairing pairing = pairings.save(new Pairing(UUID.randomUUID(), desktop.id(), phone.id(), NOW, null));

        jdbc.sql("DELETE FROM devices WHERE id = :id").param("id", phone.id()).update();

        assertThat(pairings.findById(pairing.id())).isEmpty();
    }
}
