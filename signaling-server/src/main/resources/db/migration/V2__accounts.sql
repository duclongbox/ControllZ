-- Accounts. An account owns devices; a device enrols anonymously exactly as before and is bound to
-- an account when it signs in (phone/browser) or when a signed-in device approves its link request
-- (desktop). Signed-in devices of the same account may connect without a pairing code; the pairings
-- table stays for granting access across accounts later.

CREATE TYPE identity_provider AS ENUM ('google');

CREATE TABLE users (
    id           uuid        PRIMARY KEY,
    display_name text        NOT NULL,
    -- From the identity provider, for display only. Never a lookup key: emails get reassigned, and
    -- merging accounts on a matching email is an account-takeover hole.
    email        text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    disabled_at  timestamptz
);

-- How an account signs in. Keyed by the provider's stable subject (`sub`), so adding a second
-- provider later is new rows, not a migration of existing users.
CREATE TABLE user_identities (
    provider   identity_provider NOT NULL,
    subject    text              NOT NULL,
    user_id    uuid              NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_at timestamptz       NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
);

-- Null until the device is signed in. Deleting the account deletes its devices, and with them
-- their credentials and pairings.
ALTER TABLE devices ADD COLUMN user_id uuid REFERENCES users (id) ON DELETE CASCADE;

CREATE INDEX devices_by_user ON devices (user_id) WHERE user_id IS NOT NULL;

-- Security-relevant events, for the user's own history and for investigating misuse. Ids are not
-- foreign keys: the trail has to outlive the devices and accounts it mentions.
CREATE TABLE audit_events (
    id         uuid        PRIMARY KEY,
    user_id    uuid,
    device_id  uuid,
    kind       text        NOT NULL,
    ip         text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_events_by_user ON audit_events (user_id, created_at DESC);
