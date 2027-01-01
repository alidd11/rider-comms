/** The only retained value is a hash of a random v2 identifier. The table has
 * no account FK, profile, email, timestamp or reversible identity material. */
export const RIDER_ID_NONREUSE_SCHEMA = `
  CREATE TABLE issued_v2_rider_id_digests (
    digest BYTEA PRIMARY KEY CHECK (octet_length(digest) = 32)
  );
  -- Block concurrent user writes while backfill and trigger installation share
  -- the migration transaction; there is no unguarded insert window.
  LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE;
  -- Explicit backfill includes any staged v2 users already present; malformed
  -- IDs in this reserved namespace abort migration rather than silently escape.
  DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM users WHERE left(id, 9) = 'rider_v2_' AND
      (octet_length(id) <> 45 OR id !~ '^rider_v2_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')) THEN
      RAISE EXCEPTION 'Invalid reserved rider ID namespace';
    END IF;
  END $$;
  INSERT INTO issued_v2_rider_id_digests(digest)
    SELECT sha256(convert_to(id, 'UTF8')) FROM users WHERE left(id, 9) = 'rider_v2_';
  CREATE FUNCTION enforce_v2_rider_id_nonreuse() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'UPDATE' THEN
      IF OLD.id IS DISTINCT FROM NEW.id AND
        (left(OLD.id, 9) = 'rider_v2_' OR left(NEW.id, 9) = 'rider_v2_') THEN
        RAISE EXCEPTION 'Versioned rider IDs are immutable' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END IF;
    IF left(NEW.id, 9) = 'rider_v2_' THEN
      IF octet_length(NEW.id) <> 45 OR NEW.id !~ '^rider_v2_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'Invalid reserved rider ID namespace' USING ERRCODE = '23514';
      END IF;
      INSERT INTO issued_v2_rider_id_digests(digest) VALUES (sha256(convert_to(NEW.id, 'UTF8')));
    END IF;
    RETURN NEW;
  END $$;
  -- AFTER INSERT: failed transactions and ON CONFLICT DO NOTHING cannot
  -- register an ID that never became a user. Concurrent reused IDs conflict.
  CREATE TRIGGER users_v2_rider_id_nonreuse AFTER INSERT OR UPDATE OF id ON users
    FOR EACH ROW EXECUTE FUNCTION enforce_v2_rider_id_nonreuse();
  CREATE FUNCTION reject_v2_rider_id_digest_removal() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'Issued rider IDs cannot be released' USING ERRCODE = '23514'; END $$;
  CREATE TRIGGER issued_v2_rider_id_digests_no_remove BEFORE UPDATE OR DELETE OR TRUNCATE ON issued_v2_rider_id_digests
    FOR EACH STATEMENT EXECUTE FUNCTION reject_v2_rider_id_digest_removal();
`;
