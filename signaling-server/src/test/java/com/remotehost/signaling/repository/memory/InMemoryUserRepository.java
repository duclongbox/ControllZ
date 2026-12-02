package com.remotehost.signaling.repository.memory;

import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import com.remotehost.signaling.domain.User;
import com.remotehost.signaling.repository.UserRepository;

/** In-memory account store for service-level unit tests. See {@link InMemoryDeviceRepository}. */
public class InMemoryUserRepository implements UserRepository {

    private final Map<UUID, User> users = new ConcurrentHashMap<>();
    private final Map<String, UUID> identities = new ConcurrentHashMap<>();

    @Override
    public User save(User user) {
        users.put(user.id(), user);
        return user;
    }

    @Override
    public Optional<User> findById(UUID id) {
        return Optional.ofNullable(users.get(id));
    }

    @Override
    public Optional<User> findByIdentity(String provider, String subject) {
        return Optional.ofNullable(identities.get(provider + "|" + subject)).map(users::get);
    }

    @Override
    public void addIdentity(String provider, String subject, UUID userId) {
        if (identities.putIfAbsent(provider + "|" + subject, userId) != null) {
            throw new IllegalStateException("identity already linked");
        }
    }
}
