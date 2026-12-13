package com.remotehost.signaling.repository.memory;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.remotehost.signaling.domain.Pairing;
import com.remotehost.signaling.repository.PairingRepository;

/**
 * In-memory pairing store for service-level unit tests. See {@link InMemoryDeviceRepository}.
 *
 * <p>
 * Unlike Postgres it does not enforce {@code pairings_active_uniq}; the services check for an
 * existing active pairing before saving, and the Postgres adapter's tests cover the constraint.
 */
public class InMemoryPairingRepository implements PairingRepository {

    private final Map<UUID, Pairing> pairings = new ConcurrentHashMap<>();

    @Override
    public Pairing save(Pairing pairing) {
        pairings.put(pairing.id(), pairing);
        return pairing;
    }

    @Override
    public Optional<Pairing> findById(UUID id) {
        return Optional.ofNullable(pairings.get(id));
    }

    @Override
    public Optional<Pairing> findActiveBetween(UUID desktopDeviceId, UUID phoneDeviceId) {
        return pairings.values().stream()
                .filter(Pairing::isActive)
                .filter(p -> p.desktopDeviceId().equals(desktopDeviceId)
                        && p.phoneDeviceId().equals(phoneDeviceId))
                .findFirst();
    }

    @Override
    public List<Pairing> findActiveForDevice(UUID deviceId) {
        return pairings.values().stream()
                .filter(Pairing::isActive)
                .filter(p -> p.desktopDeviceId().equals(deviceId) || p.phoneDeviceId().equals(deviceId))
                .sorted(java.util.Comparator.comparing(Pairing::createdAt))
                .toList();
    }

    @Override
    public long count() {
        return pairings.size();
    }
}
