package com.remotehost.signaling.repository.memory;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.remotehost.signaling.domain.Device;
import com.remotehost.signaling.repository.DeviceRepository;

/**
 * In-memory device store for fast service-level unit tests. The application itself always runs on
 * the Postgres adapter ({@code repository/jdbc}); this is not a bean.
 */
public class InMemoryDeviceRepository implements DeviceRepository {

    private final Map<UUID, Device> devices = new ConcurrentHashMap<>();

    @Override
    public Device save(Device device) {
        devices.put(device.id(), device);
        return device;
    }

    @Override
    public Optional<Device> findById(UUID id) {
        return Optional.ofNullable(devices.get(id));
    }

    @Override
    public List<Device> findByUserId(UUID userId) {
        return devices.values().stream()
                .filter(d -> userId.equals(d.userId()))
                .sorted(Comparator.comparing(Device::createdAt))
                .toList();
    }

    @Override
    public boolean delete(UUID id) {
        return devices.remove(id) != null;
    }

    @Override
    public long count() {
        return devices.size();
    }
}
