package com.remotehost.signaling.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import com.remotehost.signaling.domain.Device;

/**
 * Port for the durable device store.
 *
 * <p>
 * Deliberately not a Spring Data interface: the JPA/Postgres adapter arrives when Neon is
 * provisioned, and keeping the port hand-written means the services never learn about JPA.
 */
public interface DeviceRepository {

    Device save(Device device);

    Optional<Device> findById(UUID id);

    /** Every device signed in to this account, oldest first. */
    List<Device> findByUserId(UUID userId);

    /** Deletes a device; its pairings go with it. False when there was no such device. */
    boolean delete(UUID id);

    long count();
}
