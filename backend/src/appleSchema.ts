export const APPLE_ACCOUNT_SCHEMA = `
  CREATE TABLE apple_account_identities (
    client_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    rider_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    sealed_refresh_credential TEXT NOT NULL,
    authorized_at BIGINT NOT NULL,
    PRIMARY KEY (client_id, subject)
  );
  ALTER TABLE account_sessions ADD COLUMN sign_in_method TEXT NOT NULL DEFAULT 'password'
    CHECK (sign_in_method IN ('password', 'apple'));
  ALTER TABLE account_sessions ADD COLUMN apple_reauthenticated_at TIMESTAMPTZ;
`;

export const APPLE_SIGN_IN_CHALLENGE_SCHEMA = `
  CREATE TABLE apple_sign_in_challenges (
    id_hash TEXT PRIMARY KEY CHECK (id_hash ~ '^[0-9a-f]{64}$'),
    expected_nonce TEXT NOT NULL CHECK (expected_nonce ~ '^[A-Za-z0-9_-]{43}$'),
    scope_hash TEXT NOT NULL CHECK (scope_hash ~ '^[0-9a-f]{64}$'),
    expires_at BIGINT NOT NULL
  );
  CREATE INDEX apple_sign_in_challenges_expiry_idx ON apple_sign_in_challenges (expires_at);
`;

export const APPLE_REVOCATION_SCHEMA = `
  CREATE TABLE apple_revocation_outbox (
    client_id TEXT NOT NULL,
    subject TEXT NOT NULL,
    sealed_refresh_credential TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt BIGINT NOT NULL,
    lease_id TEXT,
    lease_until BIGINT,
    PRIMARY KEY (client_id, subject)
  );
  CREATE INDEX apple_revocation_outbox_due_idx ON apple_revocation_outbox (next_attempt);
`;

export const APPLE_LIFECYCLE_SCHEMA = `
  ALTER TABLE apple_account_identities ADD COLUMN revoked_at BIGINT;
  ALTER TABLE apple_account_identities ADD COLUMN relay_changed_at BIGINT;
  ALTER TABLE apple_account_identities ADD COLUMN relay_enabled BOOLEAN;
  CREATE TABLE apple_lifecycle_events (
    event_digest TEXT PRIMARY KEY,
    processed_at BIGINT NOT NULL
  );
  CREATE INDEX apple_lifecycle_events_age_idx ON apple_lifecycle_events(processed_at);
`;
