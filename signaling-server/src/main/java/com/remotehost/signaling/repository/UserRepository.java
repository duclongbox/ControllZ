package com.remotehost.signaling.repository;

import java.util.Optional;
import java.util.UUID;

import com.remotehost.signaling.domain.User;

/** Port for accounts and the identities they sign in with. See {@link DeviceRepository}. */
public interface UserRepository {

    User save(User user);

    Optional<User> findById(UUID id);

    /** The account an identity provider's subject belongs to, if it has signed in before. */
    Optional<User> findByIdentity(String provider, String subject);

    /** Records that this provider subject signs in as this account. */
    void addIdentity(String provider, String subject, UUID userId);
}
