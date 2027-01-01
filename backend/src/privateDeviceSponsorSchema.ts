/** Non-authorizing sponsorship proof staging only. Nothing here joins the
 * live device directory, key package admission, or MLS membership. */
export const PRIVATE_DEVICE_SPONSOR_SCHEMA = `
  CREATE TABLE private_device_sponsor_ceremonies (
    id UUID PRIMARY KEY,
    rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    audience TEXT NOT NULL CHECK (audience = 'rider-comms'),
    sponsor_device_id UUID NOT NULL REFERENCES private_device_identities(id) ON DELETE CASCADE,
    sponsor_public_key BYTEA NOT NULL CHECK (octet_length(sponsor_public_key)=32),
    target_device_id UUID NOT NULL UNIQUE,
    target_public_key BYTEA NOT NULL CHECK (octet_length(target_public_key)=32),
    target_session_hash TEXT NOT NULL REFERENCES account_sessions(token_hash) ON DELETE CASCADE,
    target_session_id TEXT NOT NULL CHECK (char_length(target_session_id) BETWEEN 1 AND 128),
    sponsor_session_hash TEXT REFERENCES account_sessions(token_hash) ON DELETE CASCADE,
    sponsor_session_id TEXT CHECK (char_length(sponsor_session_id) BETWEEN 1 AND 128),
    nonce TEXT NOT NULL CHECK (char_length(nonce)=43),
    sponsor_nonce TEXT CHECK (char_length(sponsor_nonce)=43),
    expires_at TIMESTAMPTZ NOT NULL,
    proven_at TIMESTAMPTZ,
    CHECK (target_device_id <> sponsor_device_id AND target_public_key <> sponsor_public_key),
    CHECK ((sponsor_session_hash IS NULL) = (sponsor_session_id IS NULL) AND
           (sponsor_session_hash IS NULL) = (sponsor_nonce IS NULL)),
    CHECK (sponsor_session_hash IS NULL OR sponsor_session_hash <> target_session_hash),
    CHECK (proven_at IS NULL OR sponsor_session_hash IS NOT NULL)
  );
  CREATE UNIQUE INDEX private_device_sponsor_one_pending ON private_device_sponsor_ceremonies(rider_id) WHERE proven_at IS NULL;
  CREATE UNIQUE INDEX private_device_sponsor_target_proof ON private_device_sponsor_ceremonies(target_public_key);
  CREATE INDEX private_device_sponsor_expiry ON private_device_sponsor_ceremonies(expires_at);
`;
