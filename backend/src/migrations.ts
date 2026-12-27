import { APPLE_ACCOUNT_SCHEMA, APPLE_LIFECYCLE_SCHEMA, APPLE_REVOCATION_SCHEMA, APPLE_SIGN_IN_CHALLENGE_SCHEMA } from './appleSchema.ts';

/**
 * Ordered, idempotent migrations. Each entry runs once, tracked by name in
 * schema_migrations, inside the same transaction as the tracking insert.
 * This is intentionally not a full migration framework -- just enough to
 * grow the schema safely across deploys.
 */
export interface Migration {
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    name: '0001_create_users',
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));
    `,
  },
  {
    // Adds email + verification to the existing `users` table (created by
    // 0001, which is already applied in production — so this only ever
    // ADDs, never recreates, and every statement is idempotent). A brand
    // new signup writes both id/username/password_hash and email in one
    // INSERT, but the column has to allow NULL at the ALTER TABLE step so
    // this migration doesn't fail against any pre-existing rows; the
    // application layer (authStore.ts) is what actually requires an email
    // for every *new* signup.
    name: '0002_add_email_verification',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (lower(email));
      CREATE TABLE IF NOT EXISTS email_verifications (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS email_verifications_user_id_idx ON email_verifications (user_id);
    `,
  },
  {
    name: '0003_create_friend_tables',
    sql: `
      CREATE TABLE IF NOT EXISTS friend_requests (
        id TEXT PRIMARY KEY,
        from_rider_id TEXT NOT NULL,
        to_rider_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS friend_requests_to_rider_idx ON friend_requests (to_rider_id, status);
      CREATE INDEX IF NOT EXISTS friend_requests_from_rider_idx ON friend_requests (from_rider_id, status);

      -- Symmetric adjacency: an accepted friendship is stored as both
      -- (a, b) and (b, a) rows so lookups from either side are a plain
      -- indexed equality query, same shape as the in-memory Map<Set> it replaces.
      CREATE TABLE IF NOT EXISTS friendships (
        rider_id TEXT NOT NULL,
        friend_id TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (rider_id, friend_id)
      );
    `,
  },
  {
    name: '0004_create_hazard_reports',
    sql: `
      CREATE TABLE IF NOT EXISTS hazard_reports (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        reported_by TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        confirmations INTEGER NOT NULL DEFAULT 0,
        denials INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS hazard_reports_reported_by_idx ON hazard_reports (reported_by);

      CREATE TABLE IF NOT EXISTS hazard_report_votes (
        report_id TEXT NOT NULL,
        rider_id TEXT NOT NULL,
        vote TEXT NOT NULL,
        PRIMARY KEY (report_id, rider_id, vote)
      );
    `,
  },
  {
    name: '0005_create_messages',
    sql: `
      CREATE TABLE IF NOT EXISTS direct_messages (
        id TEXT PRIMARY KEY,
        from_rider_id TEXT NOT NULL,
        to_rider_id TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        -- Surrogate insertion-order tiebreaker: createdAt is millisecond
        -- resolution, so two messages sent in the same millisecond need a
        -- stable secondary sort key to preserve send order (matches the
        -- stable Array.sort the in-memory version relied on).
        seq BIGSERIAL NOT NULL
      );
      CREATE INDEX IF NOT EXISTS direct_messages_thread_idx ON direct_messages (from_rider_id, to_rider_id, created_at, seq);
    `,
  },
  {
    name: '0006_create_moderation_tables',
    sql: `
      CREATE TABLE IF NOT EXISTS rider_blocks (
        rider_id TEXT NOT NULL,
        blocked_rider_id TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (rider_id, blocked_rider_id)
      );

      CREATE TABLE IF NOT EXISTS safety_reports (
        id TEXT PRIMARY KEY,
        reporter_id TEXT NOT NULL,
        reported_rider_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        details TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
    `,
  },
  {
    name: '0007_create_hideouts',
    sql: `
      CREATE TABLE IF NOT EXISTS hideouts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        created_by TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS hideout_participants (
        hideout_id TEXT NOT NULL REFERENCES hideouts (id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL,
        PRIMARY KEY (hideout_id, rider_id)
      );
      CREATE INDEX IF NOT EXISTS hideout_participants_rider_idx ON hideout_participants (rider_id);
    `,
  },
  {
    name: '0008_create_scenic_routes',
    sql: `
      -- User-submitted scenic routes only (see scenicRouteStore.ts) — the
      -- static motorbike-first route catalogue added in PR #48 is unrelated
      -- client-side reference content in mobile/src/routes/curatedRoutes.ts
      -- and never touches this table.
      CREATE TABLE IF NOT EXISTS scenic_routes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        vehicle_suitability TEXT[] NOT NULL,
        road_type TEXT NOT NULL,
        distance_miles DOUBLE PRECISION NOT NULL,
        estimated_duration_minutes DOUBLE PRECISION NOT NULL,
        difficulty TEXT NOT NULL,
        surface_quality TEXT NOT NULL,
        avoids_tolls BOOLEAN NOT NULL,
        avoids_motorways BOOLEAN NOT NULL,
        scenic_rating INTEGER NOT NULL,
        safety_notices TEXT[] NOT NULL,
        start_lat DOUBLE PRECISION NOT NULL,
        start_lon DOUBLE PRECISION NOT NULL,
        end_lat DOUBLE PRECISION NOT NULL,
        end_lon DOUBLE PRECISION NOT NULL,
        created_by TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scenic_routes_created_by_idx ON scenic_routes (created_by);
    `,
  },
  {
    name: '0009_create_account_sessions',
    sql: `
      CREATE TABLE IF NOT EXISTS account_sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS account_sessions_user_id_idx ON account_sessions (user_id);
      CREATE INDEX IF NOT EXISTS account_sessions_expires_at_idx ON account_sessions (expires_at);
    `,
  },
  {
    name: '0010_add_is_admin',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT false;
    `,
  },
  {
    name: '0011_create_rider_profiles',
    sql: `
      CREATE TABLE IF NOT EXISTS rider_profiles (
        rider_id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        handle TEXT NOT NULL,
        avatar_id TEXT NOT NULL,
        zone_tier TEXT NOT NULL,
        unit_system TEXT NOT NULL,
        notify_nearby BOOLEAN NOT NULL,
        notify_invites BOOLEAN NOT NULL,
        notify_chat BOOLEAN NOT NULL,
        share_location BOOLEAN NOT NULL,
        instagram_username TEXT NOT NULL,
        instagram_visibility TEXT NOT NULL,
        tiktok_username TEXT NOT NULL,
        tiktok_visibility TEXT NOT NULL,
        updated_at BIGINT NOT NULL
      );
    `,
  },
  {
    name: '0012_create_rides',
    sql: `
      CREATE TABLE IF NOT EXISTS rides (
        id TEXT PRIMARY KEY,
        created_by TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS rides_created_by_idx ON rides (created_by);

      CREATE TABLE IF NOT EXISTS ride_members (
        ride_id TEXT NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL,
        PRIMARY KEY (ride_id, rider_id)
      );
      CREATE INDEX IF NOT EXISTS ride_members_rider_idx ON ride_members (rider_id);

      CREATE TABLE IF NOT EXISTS ride_codes (
        code TEXT PRIMARY KEY,
        ride_id TEXT NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ride_codes_ride_id_idx ON ride_codes (ride_id);
    `,
  },
  {
    name: '0013_create_rider_presence',
    sql: `
      CREATE TABLE IF NOT EXISTS rider_presence (
        rider_id TEXT PRIMARY KEY,
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        radius_miles DOUBLE PRECISION NOT NULL,
        updated_at BIGINT NOT NULL
      );
    `,
  },
  {
    // Deliberately separate from rider_presence above: that table is the
    // *public* nearby-riders channel, gated on profile.share_location and
    // matched by anonymous zone buckets (see presenceStore.ts) — it never
    // exposes a raw coordinate to anyone. A ride is different: its members
    // already know exactly who else is in it (they typed/shared a join
    // code), so sharing real coordinates within that small, explicit group
    // is the whole point, and it has to work regardless of whether the
    // rider has the public toggle on. Reusing rider_presence for this would
    // leak a ride member into public zone-matching even with sharing off.
    name: '0014_create_ride_locations',
    sql: `
      CREATE TABLE IF NOT EXISTS ride_locations (
        ride_id TEXT NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (ride_id, rider_id)
      );
    `,
  },
  {
    // Handles were never unique — every profile defaulted to the literal
    // string "@rider" until someone customized it in Settings, so most
    // accounts still collide on it today. Adding a friend by handle (see
    // profileStore.findRiderIdByHandle) needs a handle to resolve to
    // exactly one rider, so this first renames every duplicate but the
    // oldest to `<handle>_<last 4 chars of riderId>` (riderId is already
    // globally unique, so this is guaranteed to be too) before adding the
    // real constraint — a plain CREATE UNIQUE INDEX would just fail
    // outright against the existing duplicate "@rider" rows.
    name: '0015_unique_rider_profile_handles',
    sql: `
      WITH ranked AS (
        SELECT rider_id, ROW_NUMBER() OVER (
          PARTITION BY lower(handle) ORDER BY updated_at ASC, rider_id ASC
        ) AS rn
        FROM rider_profiles
      )
      UPDATE rider_profiles rp
      SET handle = rp.handle || '_' || right(rp.rider_id, 4)
      FROM ranked
      WHERE rp.rider_id = ranked.rider_id AND ranked.rn > 1;
      CREATE UNIQUE INDEX IF NOT EXISTS rider_profiles_handle_lower_idx ON rider_profiles (lower(handle));
    `,
  },
  {
    name: '0016_private_ride_location_consent',
    sql: `
      ALTER TABLE ride_members
        ADD COLUMN IF NOT EXISTS location_sharing_enabled BOOLEAN NOT NULL DEFAULT FALSE;

      -- Existing rows were collected before per-ride consent existed. Do
      -- not grandfather them into the new model: every member starts with
      -- sharing off and must opt in again.
      DELETE FROM ride_locations;

      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conname = 'ride_locations_current_member_fk'
        ) THEN
          ALTER TABLE ride_locations
            ADD CONSTRAINT ride_locations_current_member_fk
            FOREIGN KEY (ride_id, rider_id)
            REFERENCES ride_members (ride_id, rider_id)
            ON DELETE CASCADE;
        END IF;
      END $$;
    `,
  },
  {
    name: '0017_transactional_integrity',
    sql: `
      -- Older builds allowed the same rider to cast one confirmation and one
      -- denial because vote was part of the primary key. Keep one
      -- deterministic vote per rider/report, then rebuild the aggregates so
      -- existing counts match the surviving source-of-truth rows.
      DELETE FROM hazard_report_votes kept
      USING hazard_report_votes duplicate
      WHERE kept.report_id = duplicate.report_id
        AND kept.rider_id = duplicate.rider_id
        AND kept.vote = 'deny'
        AND duplicate.vote = 'confirm';

      ALTER TABLE hazard_report_votes DROP CONSTRAINT IF EXISTS hazard_report_votes_pkey;
      ALTER TABLE hazard_report_votes
        ADD CONSTRAINT hazard_report_votes_pkey PRIMARY KEY (report_id, rider_id);
      ALTER TABLE hazard_report_votes DROP CONSTRAINT IF EXISTS hazard_report_votes_vote_check;
      ALTER TABLE hazard_report_votes
        ADD CONSTRAINT hazard_report_votes_vote_check CHECK (vote IN ('confirm', 'deny'));

      DELETE FROM hazard_report_votes votes
      WHERE NOT EXISTS (SELECT 1 FROM hazard_reports report WHERE report.id = votes.report_id);

      ALTER TABLE hazard_report_votes DROP CONSTRAINT IF EXISTS hazard_report_votes_report_fk;
      ALTER TABLE hazard_report_votes
        ADD CONSTRAINT hazard_report_votes_report_fk
        FOREIGN KEY (report_id) REFERENCES hazard_reports (id) ON DELETE CASCADE;

      UPDATE hazard_reports report
      SET confirmations = (
            SELECT COUNT(*)::integer FROM hazard_report_votes vote
            WHERE vote.report_id = report.id AND vote.vote = 'confirm'
          ),
          denials = (
            SELECT COUNT(*)::integer FROM hazard_report_votes vote
            WHERE vote.report_id = report.id AND vote.vote = 'deny'
          );

      -- Collapse any pre-existing duplicate pending requests before adding
      -- an undirected uniqueness rule for future concurrent inserts.
      WITH ranked AS (
        SELECT id, ROW_NUMBER() OVER (
          PARTITION BY LEAST(from_rider_id, to_rider_id), GREATEST(from_rider_id, to_rider_id)
          ORDER BY created_at ASC, id ASC
        ) AS position
        FROM friend_requests
        WHERE status = 'pending'
      )
      UPDATE friend_requests request
      SET status = 'declined'
      FROM ranked
      WHERE request.id = ranked.id AND ranked.position > 1;

      CREATE UNIQUE INDEX IF NOT EXISTS friend_requests_pending_pair_idx
        ON friend_requests (
          LEAST(from_rider_id, to_rider_id),
          GREATEST(from_rider_id, to_rider_id)
        )
        WHERE status = 'pending';
    `,
  },
  {
    name: '0018_presence_evidence_and_pairs',
    sql: `
      ALTER TABLE rider_presence
        ADD COLUMN IF NOT EXISTS accuracy_meters DOUBLE PRECISION NOT NULL DEFAULT 0;

      ALTER TABLE rider_presence DROP CONSTRAINT IF EXISTS rider_presence_lat_check;
      ALTER TABLE rider_presence
        ADD CONSTRAINT rider_presence_lat_check CHECK (lat BETWEEN -90 AND 90);
      ALTER TABLE rider_presence DROP CONSTRAINT IF EXISTS rider_presence_lon_check;
      ALTER TABLE rider_presence
        ADD CONSTRAINT rider_presence_lon_check CHECK (lon BETWEEN -180 AND 180);
      ALTER TABLE rider_presence DROP CONSTRAINT IF EXISTS rider_presence_accuracy_check;
      ALTER TABLE rider_presence
        ADD CONSTRAINT rider_presence_accuracy_check CHECK (accuracy_meters BETWEEN 0 AND 100);
      ALTER TABLE rider_presence DROP CONSTRAINT IF EXISTS rider_presence_radius_check;
      ALTER TABLE rider_presence
        ADD CONSTRAINT rider_presence_radius_check CHECK (radius_miles > 0 AND radius_miles <= 20);

      CREATE INDEX IF NOT EXISTS rider_presence_lat_lon_idx
        ON rider_presence (lat, lon);
      CREATE INDEX IF NOT EXISTS rider_presence_updated_at_idx
        ON rider_presence (updated_at);

      CREATE TABLE IF NOT EXISTS presence_zone_pairs (
        rider_a TEXT NOT NULL REFERENCES rider_presence (rider_id) ON DELETE CASCADE,
        rider_b TEXT NOT NULL REFERENCES rider_presence (rider_id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (rider_a, rider_b),
        CONSTRAINT presence_zone_pairs_order_check CHECK (rider_a < rider_b)
      );
      CREATE INDEX IF NOT EXISTS presence_zone_pairs_rider_b_idx
        ON presence_zone_pairs (rider_b);
    `,
  },
  {
    name: '0019_account_session_management',
    sql: `
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS password_algorithm TEXT NOT NULL DEFAULT 'scrypt-v1';

      ALTER TABLE account_sessions ADD COLUMN IF NOT EXISTS id TEXT;
      ALTER TABLE account_sessions
        ADD COLUMN IF NOT EXISTS device_name TEXT NOT NULL DEFAULT 'Unknown device';
      ALTER TABLE account_sessions
        ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
      UPDATE account_sessions SET id = md5(token_hash) WHERE id IS NULL;
      ALTER TABLE account_sessions ALTER COLUMN id SET NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS account_sessions_id_idx ON account_sessions (id);
      ALTER TABLE account_sessions DROP CONSTRAINT IF EXISTS account_sessions_device_name_check;
      ALTER TABLE account_sessions
        ADD CONSTRAINT account_sessions_device_name_check CHECK (char_length(device_name) BETWEEN 1 AND 120);
    `,
  },
  {
    name: '0020_password_recovery',
    sql: `
      CREATE TABLE IF NOT EXISTS password_resets (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS password_resets_user_id_idx ON password_resets (user_id);
      CREATE INDEX IF NOT EXISTS password_resets_expires_at_idx ON password_resets (expires_at);
    `,
  },
  {
    name: '0021_hazard_spatial_integrity',
    sql: `
      DELETE FROM hazard_reports
      WHERE NOT (lat BETWEEN -90 AND 90)
         OR NOT (lon BETWEEN -180 AND 180)
         OR type NOT IN ('police', 'accident', 'hazard', 'road_closure', 'camera')
         OR confirmations < 0 OR denials < 0;

      ALTER TABLE hazard_reports DROP CONSTRAINT IF EXISTS hazard_reports_lat_check;
      ALTER TABLE hazard_reports ADD CONSTRAINT hazard_reports_lat_check CHECK (lat BETWEEN -90 AND 90);
      ALTER TABLE hazard_reports DROP CONSTRAINT IF EXISTS hazard_reports_lon_check;
      ALTER TABLE hazard_reports ADD CONSTRAINT hazard_reports_lon_check CHECK (lon BETWEEN -180 AND 180);
      ALTER TABLE hazard_reports DROP CONSTRAINT IF EXISTS hazard_reports_type_check;
      ALTER TABLE hazard_reports ADD CONSTRAINT hazard_reports_type_check
        CHECK (type IN ('police', 'accident', 'hazard', 'road_closure', 'camera'));
      ALTER TABLE hazard_reports DROP CONSTRAINT IF EXISTS hazard_reports_vote_counts_check;
      ALTER TABLE hazard_reports ADD CONSTRAINT hazard_reports_vote_counts_check
        CHECK (confirmations >= 0 AND denials >= 0);

      CREATE INDEX IF NOT EXISTS hazard_reports_lat_lon_idx ON hazard_reports (lat, lon);
      CREATE INDEX IF NOT EXISTS hazard_reports_expires_at_idx ON hazard_reports (expires_at);
    `,
  },
  {
    name: '0022_message_cursor_pagination',
    sql: `
      ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS conversation_key TEXT;
      UPDATE direct_messages
      SET conversation_key = LEAST(from_rider_id, to_rider_id) || ':' || GREATEST(from_rider_id, to_rider_id)
      WHERE conversation_key IS NULL;
      ALTER TABLE direct_messages ALTER COLUMN conversation_key SET NOT NULL;
      CREATE INDEX IF NOT EXISTS direct_messages_conversation_cursor_idx
        ON direct_messages (conversation_key, seq DESC);
    `,
  },
  {
    name: '0023_friend_cursor_pagination',
    sql: `
      CREATE INDEX IF NOT EXISTS friendships_rider_cursor_idx
        ON friendships (rider_id, created_at DESC, friend_id DESC);
      CREATE INDEX IF NOT EXISTS friend_requests_rider_cursor_idx
        ON friend_requests (created_at DESC, id DESC)
        WHERE status = 'pending';
    `,
  },
  {
    name: '0024_direct_message_read_state',
    sql: `
      CREATE TABLE IF NOT EXISTS direct_message_reads (
        rider_id TEXT NOT NULL,
        conversation_key TEXT NOT NULL,
        last_read_seq BIGINT NOT NULL DEFAULT 0 CHECK (last_read_seq >= 0),
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (rider_id, conversation_key)
      );
      CREATE INDEX IF NOT EXISTS direct_messages_incoming_unread_idx
        ON direct_messages (conversation_key, to_rider_id, seq DESC);
      CREATE INDEX IF NOT EXISTS direct_messages_recipient_unread_idx
        ON direct_messages (to_rider_id, seq DESC);
    `,
  },
  {
    name: '0025_rider_blocks_reverse_lookup',
    sql: `
      CREATE INDEX IF NOT EXISTS rider_blocks_blocked_rider_idx
        ON rider_blocks (blocked_rider_id, rider_id);
    `,
  },
  {
    name: '0026_social_rate_events',
    sql: `
      CREATE TABLE IF NOT EXISTS social_rate_events (
        id BIGSERIAL PRIMARY KEY,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('friend_request', 'direct_message', 'safety_report')),
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS social_rate_events_actor_action_idx
        ON social_rate_events (actor_id, action, created_at);
      CREATE INDEX IF NOT EXISTS social_rate_events_created_at_idx
        ON social_rate_events (created_at);
    `,
  },
  {
    name: '0027_social_activity_realtime',
    sql: `
      CREATE TABLE IF NOT EXISTS rider_activity (
        rider_id TEXT PRIMARY KEY,
        last_seen_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS rider_activity_last_seen_idx
        ON rider_activity (last_seen_at);

      CREATE TABLE IF NOT EXISTS social_events (
        seq BIGSERIAL PRIMARY KEY,
        rider_id TEXT NOT NULL,
        event_type TEXT NOT NULL CHECK (
          event_type IN ('message', 'message_read', 'friend_request', 'friend_request_resolved', 'friend_removed')
        ),
        actor_id TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS social_events_rider_seq_idx
        ON social_events (rider_id, seq);
      CREATE INDEX IF NOT EXISTS social_events_created_at_idx
        ON social_events (created_at);
    `,
  },
  {
    name: '0028_social_refresh_events',
    sql: `
      ALTER TABLE social_events DROP CONSTRAINT IF EXISTS social_events_event_type_check;
      ALTER TABLE social_events ADD CONSTRAINT social_events_event_type_check CHECK (
        event_type IN ('message', 'message_read', 'friend_request', 'friend_request_resolved', 'friend_removed', 'social_refresh')
      );
    `,
  },
  {
    name: '0029_social_event_actor_index',
    sql: `
      CREATE INDEX IF NOT EXISTS social_events_actor_idx
        ON social_events (actor_id);
    `,
  },
  {
    name: '0030_scrypt_v2_default',
    sql: `
      ALTER TABLE users ALTER COLUMN password_algorithm SET DEFAULT 'scrypt-v2';
    `,
  },
  {
    // Adds two new police-presence report types (distinct from the generic
    // `police` type: out-of-sight vs. a staffed roadside checkpoint) without
    // touching any existing row -- this only widens the CHECK constraint
    // from #0021, same DROP/ADD pattern it used.
    name: '0031_widen_hazard_report_types',
    sql: `
      ALTER TABLE hazard_reports DROP CONSTRAINT IF EXISTS hazard_reports_type_check;
      ALTER TABLE hazard_reports ADD CONSTRAINT hazard_reports_type_check
        CHECK (type IN ('police', 'accident', 'hazard', 'road_closure', 'camera', 'hidden_police', 'police_checkpoint'));
    `,
  },
  {
    name: '0032_durable_api_rate_limits',
    sql: `
      CREATE TABLE IF NOT EXISTS rate_limit_events (
        id BIGSERIAL PRIMARY KEY,
        subject_key TEXT NOT NULL,
        action TEXT NOT NULL CHECK (
          action IN ('auth', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'verification_resend', 'password_reset_request')
        ),
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS rate_limit_events_subject_action_idx
        ON rate_limit_events (subject_key, action, created_at);
      CREATE INDEX IF NOT EXISTS rate_limit_events_created_at_idx
        ON rate_limit_events (created_at);
    `,
  },
  {
    // The durable API limiter's action column is constrained so unknown
    // limiter buckets fail closed. Widen it explicitly for the authenticated
    // server-side Directions proxy rather than weakening the constraint.
    name: '0033_add_directions_rate_limit_action',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'verification_resend', 'password_reset_request')
        );
    `,
  },
  {
    // Potholes are no longer a Rider Comms report category. Reports are
    // short-lived, so remove any remaining legacy rows before tightening the
    // database constraint to the six supported categories.
    name: '0034_remove_pothole_reports',
    sql: `
      DELETE FROM hazard_reports WHERE type = 'hazard';
      ALTER TABLE hazard_reports DROP CONSTRAINT IF EXISTS hazard_reports_type_check;
      ALTER TABLE hazard_reports ADD CONSTRAINT hazard_reports_type_check
        CHECK (type IN ('police', 'accident', 'road_closure', 'camera', 'hidden_police', 'police_checkpoint'));
    `,
  },
  {
    // Server-side Places proxy gets its own durable limiter bucket, widened
    // explicitly the same way 0033 added the Directions bucket.
    name: '0035_add_places_rate_limit_action',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'verification_resend', 'password_reset_request')
        );
    `,
  },
  {
    // Staffed moderation workflow: reports get a review status, riders can be
    // suspended (sign-in refused, sessions revoked), and every moderator
    // decision is kept in an append-only audit log.
    name: '0036_moderation_queue',
    sql: `
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'open';
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS resolved_at BIGINT;
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS resolved_by TEXT;
      ALTER TABLE safety_reports DROP CONSTRAINT IF EXISTS safety_reports_status_check;
      ALTER TABLE safety_reports ADD CONSTRAINT safety_reports_status_check
        CHECK (status IN ('open', 'dismissed', 'actioned'));
      CREATE INDEX IF NOT EXISTS safety_reports_status_created_idx ON safety_reports (status, created_at);
      CREATE INDEX IF NOT EXISTS safety_reports_reported_rider_idx ON safety_reports (reported_rider_id);

      ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at BIGINT;

      CREATE TABLE IF NOT EXISTS moderation_actions (
        id TEXT PRIMARY KEY,
        moderator_id TEXT NOT NULL,
        target_rider_id TEXT NOT NULL,
        report_id TEXT,
        action TEXT NOT NULL CHECK (action IN ('dismiss', 'suspend', 'unsuspend')),
        note TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS moderation_actions_target_idx ON moderation_actions (target_rider_id, created_at);
    `,
  },
  {
    // Rate-limit bucket for the unauthenticated client crash-report endpoint.
    name: '0037_add_client_error_rate_limit_action',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'client_error', 'verification_resend', 'password_reset_request')
        );
    `,
  },
  {
    // Last accepted public-presence fix per rider, kept for 30 minutes so
    // POST /presence can reject physically impossible jumps. Deliberately
    // separate from rider_presence, which is deleted 30 seconds after a
    // rider stops sending: a rider could otherwise go quiet, wait out the
    // lease and "teleport" anywhere to probe who is nearby. Never served by
    // any endpoint.
    name: '0038_create_presence_movement_anchors',
    sql: `
      CREATE TABLE IF NOT EXISTS presence_movement_anchors (
        rider_id TEXT PRIMARY KEY,
        lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
        lon DOUBLE PRECISION NOT NULL CHECK (lon BETWEEN -180 AND 180),
        recorded_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS presence_movement_anchors_recorded_at_idx
        ON presence_movement_anchors (recorded_at);
    `,
  },
  {
    name: '0039_add_presence_rate_limit_action',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'client_error', 'presence', 'verification_resend', 'password_reset_request')
        );
    `,
  },
  {
    // Aggregate daily business metrics for the staff dashboard: a date, a
    // metric name and a number. No rider identifiers, so it is kept
    // indefinitely. 'active_riders' is a snapshot raised through the day;
    // 'rides_started' is incremented per ride (ended rides are deleted, so
    // they cannot be counted afterwards).
    name: '0040_create_daily_metrics',
    sql: `
      CREATE TABLE IF NOT EXISTS daily_metrics (
        day DATE NOT NULL,
        metric TEXT NOT NULL CHECK (metric IN ('active_riders', 'rides_started')),
        value INTEGER NOT NULL CHECK (value >= 0),
        PRIMARY KEY (day, metric)
      );
    `,
  },
  {
    // Growth-funnel milestones for the staff dashboard. Rides and presence
    // rows are deleted when they end, so "has this rider ever ridden" needs
    // its own record. Part of the account: deleted with it.
    name: '0041_add_rider_milestones',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS first_ride_at TIMESTAMPTZ;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS first_nearby_at TIMESTAMPTZ;
    `,
  },
  {
    // Per-rider limits on creating rides and hideouts.
    name: '0042_rate_limit_ride_and_hideout_create',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'ride_create', 'hideout_create')
        );
    `,
  },  {
    // Which version of the Terms and Community Guidelines each rider agreed
    // to, and when (App Store guideline 1.2). Existing accounts start with
    // none and are asked to agree before posting or joining voice.
    name: '0043_add_terms_acceptance',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_version TEXT;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS terms_accepted_at TIMESTAMPTZ;
    `,
  },
  {
    // Staff dashboard: daily count of names, messages and hideouts the
    // content filter rejected (App Store guideline 1.2 evidence).
    name: '0044_daily_metric_filter_rejections',
    sql: `
      ALTER TABLE daily_metrics DROP CONSTRAINT IF EXISTS daily_metrics_metric_check;
      ALTER TABLE daily_metrics ADD CONSTRAINT daily_metrics_metric_check
        CHECK (metric IN ('active_riders', 'rides_started', 'filter_rejections'));
    `,
  },
  {
    // Per-account login attempt limit (in addition to the per-address one).
    name: '0045_rate_limit_auth_account',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'auth_account', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'ride_create', 'hideout_create')
        );
    `,
  },
  {
    name: '0046_rate_limit_signup_ip',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'auth_account', 'signup_ip', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'ride_create', 'hideout_create')
        );
    `,
  },
  {
    // Staff can mark a rider's email verified; recorded in the audit log.
    name: '0047_moderation_action_verify_email',
    sql: `
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email'));
    `,
  },
  {
    // App Store and Google Play subscriptions, verified with the store. A
    // rider's zone tier is the best active one; zone_tier_expires_at lets a
    // read fall back to Free the moment a paid period ends, even before the
    // renewal sweep has run.
    name: '0048_create_store_subscriptions',
    sql: `
      CREATE TABLE IF NOT EXISTS store_subscriptions (
        platform TEXT NOT NULL CHECK (platform IN ('apple', 'google')),
        original_id TEXT NOT NULL,
        rider_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        tier TEXT NOT NULL CHECK (tier IN ('premium', 'premium_plus')),
        expires_at BIGINT NOT NULL,
        active BOOLEAN NOT NULL,
        will_renew BOOLEAN NOT NULL,
        environment TEXT NOT NULL CHECK (environment IN ('production', 'sandbox')),
        verified_at BIGINT NOT NULL,
        PRIMARY KEY (platform, original_id)
      );
      CREATE INDEX IF NOT EXISTS store_subscriptions_rider_idx ON store_subscriptions (rider_id);
      CREATE INDEX IF NOT EXISTS store_subscriptions_due_idx ON store_subscriptions (expires_at) WHERE active;
      ALTER TABLE rider_profiles ADD COLUMN IF NOT EXISTS zone_tier_expires_at BIGINT;
    `,
  },
  {
    // A rider the host removed can't rejoin the same ride with its code.
    // Two more rate-limited actions: purchase verification per rider (each
    // costs App Store / Play API calls) and password-reset emails per
    // account (so a reset flood can't be spread across many addresses).
    name: '0049_ride_removed_members_and_limits',
    sql: `
      CREATE TABLE IF NOT EXISTS ride_removed_members (
        ride_id TEXT NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL,
        removed_at BIGINT NOT NULL,
        PRIMARY KEY (ride_id, rider_id)
      );
      CREATE INDEX IF NOT EXISTS ride_removed_members_rider_idx ON ride_removed_members (rider_id);
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'auth_account', 'signup_ip', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'password_reset_account', 'billing_verify', 'ride_create', 'hideout_create')
        );
    `,
  },  {
    // Push notifications. One row per device: a browser's Web Push
    // subscription or a phone's Expo push token. server_keys holds this
    // server's VAPID key pair, generated on first use. The notification
    // preferences had no effect before (no push existed and their toggles
    // were removed as dead features), so they start on for everyone; the
    // device's own permission prompt is the real opt-in.
    name: '0050_push_notifications',
    sql: `
      CREATE TABLE IF NOT EXISTS server_keys (
        name TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        created_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        address TEXT PRIMARY KEY,
        rider_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('web', 'expo')),
        p256dh TEXT,
        auth TEXT,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS push_subscriptions_rider_idx ON push_subscriptions (rider_id, updated_at DESC);
      UPDATE rider_profiles SET notify_invites = TRUE, notify_chat = TRUE;
    `,
  },
  {
    // Which sign-in registered each device, so revoking that session (a lost
    // phone, a password reset, a suspension) also stops its lock-screen
    // message previews. NULL for devices registered before this.
    name: '0051_push_subscription_sessions',
    sql: `
      ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS session_token_hash TEXT;
      CREATE INDEX IF NOT EXISTS push_subscriptions_session_idx ON push_subscriptions (session_token_hash);
    `,
  },
  {
    // Search-as-you-type suggestions get their own rate limit (cheap,
    // frequent), separate from billed place searches and details.
    name: '0052_rate_limit_place_suggestions',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'auth_account', 'signup_ip', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'place_suggestions', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'password_reset_account', 'billing_verify', 'ride_create', 'hideout_create')
        );
    `,
  },
  {
    // The host's regroup point for the group (a place, not anyone's
    // position); it goes when the ride ends, with the row.
    name: '0053_ride_regroup_point',
    sql: `
      ALTER TABLE rides ADD COLUMN IF NOT EXISTS regroup_lat DOUBLE PRECISION;
      ALTER TABLE rides ADD COLUMN IF NOT EXISTS regroup_lon DOUBLE PRECISION;
      ALTER TABLE rides ADD COLUMN IF NOT EXISTS regroup_label TEXT;
      ALTER TABLE rides ADD COLUMN IF NOT EXISTS regroup_set_at BIGINT;
    `,
  },
  {
    // A rider's phone says its battery is nearly flat (and not charging),
    // so the group knows why that rider may soon stop updating.
    name: '0054_ride_location_battery_low',
    sql: `
      ALTER TABLE ride_locations ADD COLUMN IF NOT EXISTS battery_low BOOLEAN NOT NULL DEFAULT FALSE;
    `,
  },
  {
    // Rider Social posts: photos and Reels. Media is processed on the
    // server (metadata stripped, re-encoded) before it is stored privately;
    // the app only ever gets short-lived signed links. Deleting a post or an
    // account queues its stored files for deletion in the same transaction.
    name: '0055_social_posts',
    sql: `
      CREATE TABLE IF NOT EXISTS social_media (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id TEXT NOT NULL,
        post_id UUID,
        kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
        object_key TEXT NOT NULL UNIQUE,
        poster_key TEXT UNIQUE,
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms > 0),
        bytes INTEGER NOT NULL CHECK (bytes > 0),
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS social_media_post_idx ON social_media (post_id);
      CREATE INDEX IF NOT EXISTS social_media_unattached_idx ON social_media (created_at) WHERE post_id IS NULL;
      CREATE TABLE IF NOT EXISTS social_posts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        author_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('photo', 'reel')),
        caption TEXT NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        hidden_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS social_posts_recent_idx ON social_posts (created_at DESC, id DESC) WHERE hidden_at IS NULL;
      CREATE INDEX IF NOT EXISTS social_posts_author_idx ON social_posts (author_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS social_post_media (
        post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
        position SMALLINT NOT NULL CHECK (position >= 0),
        media_id UUID NOT NULL UNIQUE REFERENCES social_media(id) ON DELETE CASCADE,
        PRIMARY KEY (post_id, position)
      );
      CREATE TABLE IF NOT EXISTS social_post_reports (
        post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
        reporter_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (post_id, reporter_id)
      );
      CREATE INDEX IF NOT EXISTS social_post_reports_reporter_idx ON social_post_reports (reporter_id);
      CREATE TABLE IF NOT EXISTS social_media_delete_outbox (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        object_key TEXT NOT NULL UNIQUE CHECK (
          object_key ~ '^social/processed/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp|mp4)$'
        ),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        lease_until TIMESTAMPTZ,
        lease_token UUID,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS social_media_delete_pending_idx
        ON social_media_delete_outbox (next_attempt_at, id) WHERE completed_at IS NULL;
      ALTER TABLE social_rate_events DROP CONSTRAINT IF EXISTS social_rate_events_action_check;
      ALTER TABLE social_rate_events ADD CONSTRAINT social_rate_events_action_check
        CHECK (action IN ('friend_request', 'direct_message', 'safety_report', 'social_upload', 'social_post'));
      -- A moderator's decision on a hidden post goes in the same audit log.
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove'));
    `,
  },
  {
    // A short public bio on the shared profile, edited in either app.
    name: '0056_rider_profile_bio',
    sql: `
      ALTER TABLE rider_profiles ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    // Staff roles below admin (see staffRoles.ts). Admins stay users.is_admin;
    // each grant and removal goes in the moderation audit log with its note.
    name: '0057_staff_roles',
    sql: `
      CREATE TABLE IF NOT EXISTS staff_roles (
        rider_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('moderator', 'support', 'analyst')),
        granted_by TEXT NOT NULL,
        granted_at BIGINT NOT NULL
      );
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove', 'staff_grant', 'staff_revoke'));
    `,
  },
  {
    // Account security history (sign-ins, failed passwords, resets, revoked
    // devices) for riders and staff, kept 180 days (authStore cleanup), and
    // the time each session last re-entered its password, which staff
    // actions require within the last 15 minutes.
    name: '0058_security_events_and_reauth',
    sql: `
      CREATE TABLE IF NOT EXISTS security_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        event TEXT NOT NULL CHECK (event IN (
          'account_created', 'login', 'login_failed', 'signed_out', 'session_revoked',
          'password_reset', 'reauthenticated', 'reauth_failed'
        )),
        session_id TEXT,
        device TEXT,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS security_events_rider_idx ON security_events (rider_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS security_events_created_idx ON security_events (created_at);
      ALTER TABLE account_sessions ADD COLUMN IF NOT EXISTS reauthenticated_at TIMESTAMPTZ;
    `,
  },
  {
    // Staff exporting a rider's data (a data access request) is recorded, and
    // recurring jobs are claimed per interval so one replica runs each (jobLease.ts).
    name: '0059_data_export_action_and_job_runs',
    sql: `
      CREATE TABLE IF NOT EXISTS job_runs (
        job TEXT PRIMARY KEY,
        last_run_at BIGINT NOT NULL
      );
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove', 'staff_grant', 'staff_revoke', 'data_export'));
    `,
  },
  {
    // Staff tools: suspensions that end on their own, moderators claiming a
    // report so two don't work the same one, and support's account actions.
    name: '0060_staff_tools',
    sql: `
      ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_until BIGINT;
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS claimed_by TEXT;
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS claimed_at BIGINT;
      CREATE INDEX IF NOT EXISTS users_suspended_until_idx ON users (suspended_until) WHERE suspended_until IS NOT NULL;
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent'));
    `,
  },
  {
    // Chat: "typing…" travels as a social event, so every replica's
    // long-poll wakes for it the same way a new message does.
    name: '0061_typing_event',
    sql: `
      ALTER TABLE social_events DROP CONSTRAINT IF EXISTS social_events_event_type_check;
      ALTER TABLE social_events ADD CONSTRAINT social_events_event_type_check CHECK (
        event_type IN ('message', 'message_read', 'friend_request', 'friend_request_resolved', 'friend_removed', 'social_refresh', 'typing')
      );
    `,
  },
  {
    // A Social post report also creates a general safety report. Retain a
    // source identifier after deletion so post decisions close linked cases.
    name: '0062_social_safety_report_link',
    sql: `
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS source_post_id UUID;
      CREATE INDEX IF NOT EXISTS safety_reports_source_post_open_idx
        ON safety_reports (source_post_id)
        WHERE source_post_id IS NOT NULL AND status = 'open';
      -- Backfill only when reporter, author, reason, time AND structured
      -- prefix agree; a user-written report alone must not create a link.
      UPDATE safety_reports r SET source_post_id = spr.post_id
        FROM social_post_reports spr JOIN social_posts p ON p.id = spr.post_id
       WHERE r.source_post_id IS NULL
         AND r.reporter_id = spr.reporter_id
         AND r.reported_rider_id = p.author_id
         AND r.reason = spr.reason
         AND r.created_at = spr.created_at
         AND (r.details = 'Rider Social post ' || spr.post_id::text
           OR r.details LIKE 'Rider Social post ' || spr.post_id::text || ':%');
    `,
  },
  {
    // Durable moderation-case ownership is separate from the existing
    // 30-minute quick claim. Assignment transitions have append-only history.
    name: '0063_safety_report_assignment_history',
    sql: `
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS assigned_to TEXT;
      ALTER TABLE safety_reports ADD COLUMN IF NOT EXISTS assigned_at BIGINT;
      CREATE INDEX IF NOT EXISTS safety_reports_open_assignee_idx
        ON safety_reports (assigned_to, created_at)
        WHERE status = 'open' AND assigned_to IS NOT NULL;
      CREATE TABLE IF NOT EXISTS safety_report_assignment_events (
        id UUID PRIMARY KEY,
        report_id TEXT NOT NULL REFERENCES safety_reports(id) ON DELETE CASCADE,
        actor_id TEXT NOT NULL,
        previous_assignee TEXT,
        assignee_id TEXT,
        event TEXT NOT NULL CHECK (event IN ('assigned', 'transferred', 'released')),
        note TEXT NOT NULL CHECK (length(note) BETWEEN 1 AND 1000),
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS safety_report_assignment_events_report_idx
        ON safety_report_assignment_events (report_id, created_at DESC, id DESC);
    `,
  },  {
    // Internal cases have no customer-visible messaging; edits are attributable.
    // Subject references clear when a rider account is deleted.
    name: '0064_company_work_cases',
    sql: `
      CREATE TABLE IF NOT EXISTS company_cases (
        id UUID PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('support', 'appeal', 'privacy', 'incident')),
        title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
        description TEXT NOT NULL CHECK (char_length(description) <= 2000),
        status TEXT NOT NULL DEFAULT 'open'
          CHECK (status IN ('open', 'in_progress', 'waiting', 'resolved', 'closed')),
        priority TEXT NOT NULL DEFAULT 'normal'
          CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
        subject_rider_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_by TEXT NOT NULL,
        assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        due_at BIGINT,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS company_cases_kind_updated_idx
        ON company_cases (kind, updated_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS company_cases_open_assignee_idx
        ON company_cases (assigned_to, status, updated_at DESC)
        WHERE status NOT IN ('resolved', 'closed');
      CREATE TABLE IF NOT EXISTS company_case_events (
        id UUID PRIMARY KEY,
        seq BIGSERIAL NOT NULL UNIQUE,
        case_id UUID NOT NULL REFERENCES company_cases(id) ON DELETE CASCADE,
        actor_id TEXT NOT NULL,
        event TEXT NOT NULL CHECK (event IN ('created', 'note', 'assigned', 'released', 'status', 'priority')),
        note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 2000),
        from_value TEXT,
        to_value TEXT,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS company_case_events_case_seq_idx
        ON company_case_events (case_id, seq DESC);
    `,
  },
  {
    name: '0065_internal_company_case_targets',
    sql: `
      -- Targets are internal follow-up reminders, not rider-visible SLAs
      -- and never statutory deadlines. A row-level reason is always recorded.
      ALTER TABLE company_case_events DROP CONSTRAINT IF EXISTS company_case_events_event_check;
      ALTER TABLE company_case_events ADD CONSTRAINT company_case_events_event_check
        CHECK (event IN ('created', 'note', 'assigned', 'released', 'status', 'priority', 'target'));
      CREATE INDEX IF NOT EXISTS company_cases_internal_targets_idx
        ON company_cases (due_at, id)
        WHERE due_at IS NOT NULL AND status NOT IN ('resolved', 'closed');
    `,
  },

  {
    // Seller and advertiser onboarding: public applications reviewed by
    // admins or the new partnerships role. No payments or payouts. Every
    // staff decision carries a note and is kept in an append-only history.
    name: '0066_partner_applications',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT IF EXISTS rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (
          action IN ('auth', 'auth_account', 'signup_ip', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'place_suggestions', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'password_reset_account', 'billing_verify', 'ride_create', 'hideout_create', 'partner_apply')
        );
      ALTER TABLE staff_roles DROP CONSTRAINT IF EXISTS staff_roles_role_check;
      ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_role_check
        CHECK (role IN ('moderator', 'support', 'analyst', 'partnerships'));
      CREATE TABLE IF NOT EXISTS partner_applications (
        id UUID PRIMARY KEY,
        reference TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL CHECK (kind IN ('seller', 'advertiser')),
        business_name TEXT NOT NULL CHECK (char_length(business_name) BETWEEN 2 AND 120),
        contact_name TEXT NOT NULL CHECK (char_length(contact_name) BETWEEN 2 AND 80),
        contact_email TEXT NOT NULL CHECK (char_length(contact_email) BETWEEN 5 AND 254),
        website TEXT CHECK (website IS NULL OR char_length(website) <= 200),
        country TEXT NOT NULL CHECK (char_length(country) = 2),
        category TEXT NOT NULL CHECK (char_length(category) BETWEEN 2 AND 60),
        description TEXT NOT NULL CHECK (char_length(description) BETWEEN 20 AND 2000),
        status TEXT NOT NULL DEFAULT 'submitted'
          CHECK (status IN ('submitted', 'in_review', 'info_requested', 'approved', 'rejected')),
        checklist JSONB NOT NULL DEFAULT '{}'::jsonb,
        assigned_to TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS partner_applications_status_updated_idx
        ON partner_applications (status, updated_at DESC, id DESC);
      CREATE TABLE IF NOT EXISTS partner_application_events (
        id UUID PRIMARY KEY,
        seq BIGSERIAL NOT NULL UNIQUE,
        application_id UUID NOT NULL REFERENCES partner_applications(id) ON DELETE CASCADE,
        actor_id TEXT,
        event TEXT NOT NULL CHECK (event IN ('submitted', 'status', 'note', 'checklist', 'assigned', 'released')),
        note TEXT NOT NULL CHECK (char_length(note) BETWEEN 1 AND 2000),
        from_value TEXT,
        to_value TEXT,
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS partner_application_events_app_seq_idx
        ON partner_application_events (application_id, seq DESC);
    `,
  },
  {
    // Two-step sign-in for staff (authenticator app). The secret may be
    // encrypted (STAFF_MFA_ENCRYPTION_KEY); recovery codes are hashes only.
    // A session that passed a code is marked; staff requests from any other
    // session of an enrolled account are refused.
    name: '0067_staff_two_step_sign_in',
    sql: `
      CREATE TABLE IF NOT EXISTS staff_mfa (
        rider_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        secret TEXT NOT NULL,
        enabled_at BIGINT,
        last_step BIGINT,
        recovery_hashes TEXT[] NOT NULL DEFAULT '{}',
        created_at BIGINT NOT NULL
      );
      ALTER TABLE account_sessions ADD COLUMN IF NOT EXISTS mfa_verified_at TIMESTAMPTZ;
      ALTER TABLE security_events DROP CONSTRAINT IF EXISTS security_events_event_check;
      ALTER TABLE security_events ADD CONSTRAINT security_events_event_check CHECK (event IN (
        'account_created', 'login', 'login_failed', 'signed_out', 'session_revoked',
        'password_reset', 'reauthenticated', 'reauth_failed',
        'mfa_enabled', 'mfa_disabled', 'mfa_verified', 'mfa_failed', 'mfa_reset'
      ));
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset'));
    `,
  },
  {
    // Staff email alerts: each staff member opts in to a morning summary of
    // waiting work and to prompt emails about new urgent cases. Both are off
    // until they turn them on; the last-sent markers stop repeats.
    name: '0068_staff_email_alerts',
    sql: `
      CREATE TABLE IF NOT EXISTS staff_alert_prefs (
        rider_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        daily_digest BOOLEAN NOT NULL DEFAULT false,
        urgent_alerts BOOLEAN NOT NULL DEFAULT false,
        last_digest_day TEXT,
        last_urgent_at BIGINT,
        updated_at BIGINT NOT NULL
      );
    `,
  },
  {
    // Staff push notifications to every rider (admins only). Riders can turn
    // them off in Settings (notify_updates). Each send is kept with who sent
    // it, why, and how many devices it reached, and is in the audit log.
    name: '0069_staff_push_broadcasts',
    sql: `
      ALTER TABLE rider_profiles ADD COLUMN IF NOT EXISTS notify_updates BOOLEAN NOT NULL DEFAULT TRUE;
      CREATE TABLE IF NOT EXISTS push_broadcasts (
        id UUID PRIMARY KEY,
        title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
        body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 180),
        route TEXT NOT NULL,
        sent_by TEXT NOT NULL,
        note TEXT NOT NULL,
        test BOOLEAN NOT NULL DEFAULT FALSE,
        riders INTEGER NOT NULL DEFAULT 0,
        devices INTEGER NOT NULL DEFAULT 0,
        delivered INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
        created_at BIGINT NOT NULL,
        finished_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS push_broadcasts_created_idx ON push_broadcasts (created_at DESC);
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast'));
    `,
  },
  {
    // Staff take down rider-posted map content (hazards, scenic routes) with a
    // note. The audit row keeps which item it was, since the item is deleted.
    name: '0070_staff_content_removal',
    sql: `
      ALTER TABLE moderation_actions ADD COLUMN IF NOT EXISTS content_ref TEXT;
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove'));
    `,
  },
  {
    // Staff Hub switches that pause sign-ups, Social posting or Nearby Voice
    // for everyone. No row means on. Each change is also an audit row whose
    // content_ref names the switch.
    name: '0071_app_switches',
    sql: `
      CREATE TABLE IF NOT EXISTS app_switches (
        key TEXT PRIMARY KEY CHECK (key IN ('signups', 'social_posting', 'nearby_voice')),
        enabled BOOLEAN NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at BIGINT NOT NULL,
        note TEXT NOT NULL
      );
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off'));
    `,
  },
  {
    // In-app announcements staff schedule in the Staff Hub. Publishing and
    // ending one are audit rows whose content_ref is its title.
    name: '0072_announcements',
    sql: `
      CREATE TABLE IF NOT EXISTS announcements (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        tone TEXT NOT NULL CHECK (tone IN ('info', 'warning')),
        starts_at BIGINT NOT NULL,
        ends_at BIGINT NOT NULL CHECK (ends_at > starts_at),
        created_by TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        note TEXT NOT NULL,
        ended_by TEXT,
        ended_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS announcements_live_idx ON announcements (starts_at DESC) WHERE ended_at IS NULL;
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end'));
    `,
  },
  {
    // Staff edit a rider's scenic route or take a hazard off the map without
    // deleting it, from the Staff Hub's Map content page.
    name: '0073_content_edit_actions',
    sql: `
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end', 'scenic_route_edit', 'hazard_expire'));
    `,
  },
  {
    // Staff Hub app settings (hazard lifetimes, the oldest phone-app version
    // allowed and its store links). No row means the built-in default.
    name: '0074_app_settings',
    sql: `
      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at BIGINT NOT NULL,
        note TEXT NOT NULL
      );
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end', 'scenic_route_edit', 'hazard_expire', 'app_setting_change'));
    `,
  },
  {
    name: '0075_social_follows',
    sql: `
      CREATE TABLE IF NOT EXISTS social_follows (
        follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        followed_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (follower_id, followed_id),
        CHECK (follower_id <> followed_id)
      );
      CREATE INDEX IF NOT EXISTS social_follows_followed_idx ON social_follows (followed_id, follower_id);
      ALTER TABLE social_rate_events DROP CONSTRAINT IF EXISTS social_rate_events_action_check;
      ALTER TABLE social_rate_events ADD CONSTRAINT social_rate_events_action_check
        CHECK (action IN ('friend_request', 'direct_message', 'safety_report', 'social_upload', 'social_post', 'social_follow'));
    `,
  },
  {
    name: '0076_social_post_reactions',
    sql: `
      CREATE TABLE social_post_likes (
        post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (post_id, rider_id)
      );
      CREATE INDEX social_post_likes_rider_idx ON social_post_likes (rider_id);
      CREATE TABLE social_post_saves (
        post_id UUID NOT NULL REFERENCES social_posts(id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (post_id, rider_id)
      );
      CREATE INDEX social_post_saves_rider_idx ON social_post_saves (rider_id, created_at DESC, post_id DESC);
      ALTER TABLE social_rate_events DROP CONSTRAINT IF EXISTS social_rate_events_action_check;
      ALTER TABLE social_rate_events ADD CONSTRAINT social_rate_events_action_check
        CHECK (action IN ('friend_request', 'direct_message', 'safety_report', 'social_upload', 'social_post', 'social_follow', 'social_reaction'));
    `,
  },

  {
    name: '0077_social_brand_editorial',
    sql: `
      ALTER TABLE staff_roles DROP CONSTRAINT IF EXISTS staff_roles_role_check;
      ALTER TABLE staff_roles ADD CONSTRAINT staff_roles_role_check
        CHECK (role IN ('moderator', 'support', 'analyst', 'partnerships', 'social_media'));
      CREATE TABLE social_brand_profile (
        singleton BOOLEAN PRIMARY KEY CHECK (singleton),
        bio TEXT NOT NULL CHECK (char_length(bio) BETWEEN 1 AND 300),
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE social_brand_posts (
        id UUID PRIMARY KEY,
        caption TEXT NOT NULL CHECK (char_length(caption) BETWEEN 1 AND 1000),
        asset TEXT CHECK (asset IN ('brand-coast', 'brand-cars', 'brand-cycle', 'brand-gear')),
        published_at BIGINT,
        updated_at BIGINT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX social_brand_published_idx ON social_brand_posts (published_at DESC, id DESC) WHERE published_at IS NOT NULL;
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end', 'scenic_route_edit', 'hazard_expire', 'app_setting_change', 'social_brand_change'));
    `,
  },
  {
    // Internal-only resumable intake manifests. Raw media is not stored in
    // Postgres. Keep a tombstone after account deletion until quarantine
    // cleanup succeeds, so reserved capacity cannot be released early.
    name: '0078_social_upload_sessions',
    sql: `
      CREATE TABLE social_upload_sessions (
        id UUID PRIMARY KEY,
        owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        mime TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/webm')),
        total_bytes INTEGER NOT NULL CHECK (total_bytes BETWEEN 1 AND 209715200),
        received_bytes INTEGER NOT NULL DEFAULT 0 CHECK (received_bytes >= 0 AND received_bytes <= total_bytes),
        receipts JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(receipts) = 'array' AND jsonb_array_length(receipts) <= 50),
        expires_at BIGINT NOT NULL CHECK (expires_at > 0),
        cancelled BOOLEAN NOT NULL DEFAULT FALSE,
        CHECK (mime LIKE 'video/%' OR total_bytes <= 20971520)
      );
      CREATE INDEX social_upload_sessions_owner_idx ON social_upload_sessions(owner_id);
      CREATE INDEX social_upload_sessions_expiry_idx ON social_upload_sessions(expires_at, id);
    `,
  },
  {
    name: '0079_social_discovery_privacy',
    sql: `
      CREATE TABLE social_discovery_members (
        rider_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        discoverable BOOLEAN NOT NULL DEFAULT TRUE,
        joined_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        notice_version INTEGER NOT NULL CHECK (notice_version = 1)
      );
      CREATE INDEX social_discovery_visible_idx ON social_discovery_members(rider_id) WHERE discoverable;
      ALTER TABLE social_rate_events DROP CONSTRAINT IF EXISTS social_rate_events_action_check;
      ALTER TABLE social_rate_events ADD CONSTRAINT social_rate_events_action_check
        CHECK (action IN ('friend_request', 'direct_message', 'safety_report', 'social_upload', 'social_post', 'social_follow', 'social_reaction', 'social_search'));
    `,
  },
  {
    name: '0080_social_upload_finalization',
    sql: `
      ALTER TABLE social_upload_sessions
        ADD COLUMN finalization_token UUID,
        ADD COLUMN finalization_until BIGINT,
        ADD COLUMN finalized_at BIGINT,
        ADD COLUMN finalized_media_id UUID REFERENCES social_media(id) ON DELETE SET NULL,
        ADD COLUMN raw_purged BOOLEAN NOT NULL DEFAULT FALSE,
        ADD CONSTRAINT social_upload_lease_pair CHECK ((finalization_token IS NULL) = (finalization_until IS NULL)),
        ADD CONSTRAINT social_upload_finalized_state CHECK (
          (finalized_media_id IS NULL OR finalized_at IS NOT NULL) AND
          (finalized_at IS NULL OR (received_bytes = total_bytes AND finalization_token IS NULL)) AND
          (NOT raw_purged OR finalized_at IS NOT NULL)
        );
    `,
  },
  {
    name: '0081_social_upload_api_limits',
    sql: `
      ALTER TABLE social_rate_events DROP CONSTRAINT IF EXISTS social_rate_events_action_check;
      ALTER TABLE social_rate_events ADD CONSTRAINT social_rate_events_action_check
        CHECK (action IN ('friend_request', 'direct_message', 'safety_report', 'social_upload', 'social_post',
          'social_follow', 'social_reaction', 'social_search', 'social_upload_start', 'social_upload_chunk', 'social_upload_status'));
    `,
  },
  {
    name: '0082_social_upload_processing_queue',
    sql: `
      CREATE TABLE social_upload_jobs (
        upload_id UUID PRIMARY KEY REFERENCES social_upload_sessions(id) ON DELETE CASCADE,
        requesting_session_id TEXT NOT NULL CHECK (requesting_session_id ~ '^([0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$'),
        attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
        available_at BIGINT NOT NULL,
        lease_token UUID,
        lease_until BIGINT,
        failure_code TEXT CHECK (failure_code IN ('media_rejected', 'invalid_media', 'not_eligible', 'processing_failed')),
        CHECK ((lease_token IS NULL) = (lease_until IS NULL)),
        CHECK (failure_code IS NULL OR lease_token IS NULL)
      );
      CREATE INDEX social_upload_jobs_available_idx ON social_upload_jobs(available_at, upload_id) WHERE failure_code IS NULL;
    `,
  },  {
    // A message sent again after a lost reply (weak signal) carries the same
    // client id, and the server returns the copy it already has.
    name: '0083_direct_message_client_ids',
    sql: `
      ALTER TABLE direct_messages ADD COLUMN client_message_id TEXT
        CHECK (client_message_id IS NULL OR client_message_id ~ '^[A-Za-z0-9_-]{8,64}$');
      CREATE UNIQUE INDEX direct_messages_client_id_idx ON direct_messages(from_rider_id, client_message_id)
        WHERE client_message_id IS NOT NULL;
    `,
  },
  {
    // App crash reports for the Staff Hub, grouped (clientErrorStore.ts).
    name: '0084_client_error_reports',
    sql: `
      CREATE TABLE client_error_groups (
        fingerprint TEXT PRIMARY KEY CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
        platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
        app_version TEXT NOT NULL CHECK (length(app_version) <= 64),
        context TEXT NOT NULL CHECK (length(context) <= 64),
        message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 500),
        sample_stack TEXT NOT NULL CHECK (length(sample_stack) <= 4000),
        first_seen BIGINT NOT NULL,
        last_seen BIGINT NOT NULL
      );
      CREATE INDEX client_error_groups_last_seen_idx ON client_error_groups(last_seen);
      CREATE TABLE client_error_daily (
        fingerprint TEXT NOT NULL REFERENCES client_error_groups(fingerprint) ON DELETE CASCADE,
        day INTEGER NOT NULL,
        reports INTEGER NOT NULL CHECK (reports > 0),
        fatal INTEGER NOT NULL CHECK (fatal BETWEEN 0 AND reports),
        PRIMARY KEY (fingerprint, day)
      );
      CREATE INDEX client_error_daily_day_idx ON client_error_daily(day);
    `,
  },
  {
    name: '0085_apple_sign_in',
    sql: APPLE_ACCOUNT_SCHEMA + APPLE_SIGN_IN_CHALLENGE_SCHEMA + APPLE_REVOCATION_SCHEMA + APPLE_LIFECYCLE_SCHEMA,
  },
  {
    // Retention limits for messages (12 months), the security log (90 days),
    // unused push addresses (60 days), and closed safety reports and
    // moderation decisions (2 years). The indexes keep the sweep's deletes
    // cheap. retention_sweep_status records the last clean-up for the Staff
    // Hub's Data & retention page.
    name: '0086_retention_limits',
    sql: `
      CREATE INDEX IF NOT EXISTS direct_messages_created_idx ON direct_messages (created_at);
      CREATE INDEX IF NOT EXISTS push_subscriptions_updated_idx ON push_subscriptions (updated_at);
      CREATE INDEX IF NOT EXISTS safety_reports_closed_idx ON safety_reports (resolved_at) WHERE status <> 'open';
      CREATE INDEX IF NOT EXISTS moderation_actions_created_idx ON moderation_actions (created_at);
      CREATE TABLE IF NOT EXISTS retention_sweep_status (
        job TEXT PRIMARY KEY,
        last_success_at BIGINT,
        last_counts JSONB,
        last_failure_at BIGINT
      );
    `,
  },
  {
    name: '0087_rider_staff_notes',
    sql: `
      CREATE TABLE IF NOT EXISTS rider_staff_notes (
        id TEXT PRIMARY KEY,
        rider_id TEXT NOT NULL,
        author_id TEXT NOT NULL,
        body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS rider_staff_notes_rider_idx ON rider_staff_notes (rider_id, created_at DESC);
    `,
  },
  {
    name: '0088_decision_reviews',
    sql: `
      CREATE TABLE IF NOT EXISTS decision_reviews (
        id TEXT PRIMARY KEY,
        action_id TEXT NOT NULL UNIQUE REFERENCES moderation_actions(id) ON DELETE CASCADE,
        reviewer_id TEXT NOT NULL,
        verdict TEXT NOT NULL CHECK (verdict IN ('agree', 'disagree')),
        note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
        created_at BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS decision_reviews_created_idx ON decision_reviews (created_at);
      -- The review queue shows each reporter's record, so look reports up by reporter.
      CREATE INDEX IF NOT EXISTS safety_reports_reporter_idx ON safety_reports (reporter_id);
    `,
  },
  {
    // When each subscription began, for the Revenue page's "new" count.
    // Rows from before this point take their last check as an estimate.
    name: '0091_subscription_started_at',
    sql: `
      ALTER TABLE store_subscriptions ADD COLUMN IF NOT EXISTS started_at BIGINT;
      UPDATE store_subscriptions SET started_at = verified_at WHERE started_at IS NULL;
      CREATE INDEX IF NOT EXISTS store_subscriptions_started_idx ON store_subscriptions (started_at) WHERE environment = 'production';
    `,
  },
  {
    // A formal data access request: each record staff removed from the copy,
    // and the exemption relied on, kept with the export's audit-log entry.
    name: '0089_data_access_decisions',
    sql: `
      CREATE TABLE IF NOT EXISTS data_access_decisions (
        action_id TEXT NOT NULL REFERENCES moderation_actions(id) ON DELETE CASCADE,
        item_kind TEXT NOT NULL CHECK (item_kind IN ('staff_note', 'staff_action', 'report', 'case', 'case_note', 'decision_review')),
        item_id TEXT NOT NULL,
        decision TEXT NOT NULL CHECK (decision IN ('edit', 'withhold')),
        exemption TEXT NOT NULL CHECK (exemption IN ('third_party', 'crime_prevention', 'legal_privilege', 'other')),
        PRIMARY KEY (action_id, item_kind, item_id)
      );
    `,
  },
  {
    // Admins delete an account for a rider who can't (right to erasure).
    name: '0090_account_delete_action',
    sql: `
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end', 'scenic_route_edit', 'hazard_expire', 'app_setting_change', 'social_brand_change',
          'account_delete'));
    `,
  },
  {
    // Four-eyes approval: deleting an account or pushing to every rider waits
    // for a second admin. The row is the record of who asked, who decided and
    // why; the action itself is still logged in moderation_actions when it runs.
    name: '0093_staff_approvals',
    sql: `
      CREATE TABLE IF NOT EXISTS staff_approvals (
        id UUID PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('account_delete', 'push_broadcast')),
        payload JSONB NOT NULL,
        summary TEXT NOT NULL CHECK (char_length(summary) BETWEEN 1 AND 300),
        target_rider_id TEXT,
        requested_by TEXT NOT NULL,
        request_note TEXT NOT NULL CHECK (char_length(request_note) BETWEEN 1 AND 2000),
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'failed')),
        decided_by TEXT,
        decision_note TEXT CHECK (decision_note IS NULL OR char_length(decision_note) BETWEEN 1 AND 2000),
        decided_at BIGINT
      );
      CREATE INDEX IF NOT EXISTS staff_approvals_pending_idx ON staff_approvals (created_at) WHERE status = 'pending';
      -- One pending request per rider for a deletion, so two can't race.
      CREATE UNIQUE INDEX IF NOT EXISTS staff_approvals_one_pending_delete
        ON staff_approvals (target_rider_id) WHERE status = 'pending' AND kind = 'account_delete';
    `,
  },
  {
    name: '0094_profile_handle_cooldown',
    sql: `
      ALTER TABLE rider_profiles ADD COLUMN IF NOT EXISTS handle_changed_at BIGINT;
    `,
  },
  {
    // Private Nearby Voice preference; a missing choice keeps the plan default.
    name: '0096_nearby_voice_range',
    sql: `
      ALTER TABLE rider_profiles ADD COLUMN IF NOT EXISTS nearby_range_miles DOUBLE PRECISION
        CHECK (nearby_range_miles IS NULL OR nearby_range_miles IN (0.5, 1, 3, 6, 10, 20));
    `,
  },
  {
    name: '0097_member_inbox',
    sql: `
      CREATE TABLE member_inbox_items (
        id UUID PRIMARY KEY,
        title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
        body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 240),
        kind TEXT NOT NULL CHECK (kind IN ('update', 'offer')),
        starts_at BIGINT NOT NULL,
        ends_at BIGINT NOT NULL CHECK (ends_at > starts_at),
        created_at BIGINT NOT NULL,
        ended_at BIGINT
      );
      CREATE INDEX member_inbox_active_idx ON member_inbox_items (starts_at DESC, created_at DESC, id DESC) WHERE ended_at IS NULL;
      CREATE INDEX member_inbox_retention_idx ON member_inbox_items ((LEAST(ended_at, ends_at)));
      CREATE TABLE member_inbox_preferences (
        rider_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        offers_enabled BOOLEAN NOT NULL DEFAULT false
      );
      CREATE TABLE member_inbox_reads (
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        item_id UUID NOT NULL REFERENCES member_inbox_items(id) ON DELETE CASCADE,
        read_at BIGINT NOT NULL,
        PRIMARY KEY (rider_id, item_id)
      );
      CREATE INDEX member_inbox_reads_item_idx ON member_inbox_reads (item_id);
      ALTER TABLE moderation_actions DROP CONSTRAINT IF EXISTS moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end', 'scenic_route_edit', 'hazard_expire', 'app_setting_change', 'social_brand_change',
          'account_delete', 'member_inbox_publish', 'member_inbox_end'));
    `,
  },
  {
    name: '0098_moderation_decision_notices',
    sql: `
      ALTER TABLE moderation_actions DROP CONSTRAINT moderation_actions_action_check;
      ALTER TABLE moderation_actions ADD CONSTRAINT moderation_actions_action_check
        CHECK (action IN ('dismiss', 'suspend', 'unsuspend', 'verify_email', 'social_post_restore', 'social_post_remove',
          'staff_grant', 'staff_revoke', 'data_export', 'sign_out_everywhere', 'password_reset_sent', 'staff_mfa_reset',
          'push_broadcast', 'hazard_remove', 'scenic_route_remove', 'app_switch_on', 'app_switch_off',
          'announcement_publish', 'announcement_end', 'scenic_route_edit', 'hazard_expire', 'app_setting_change', 'social_brand_change',
          'account_delete', 'member_inbox_publish', 'member_inbox_end', 'appeal_decision'));
      CREATE TABLE decision_notices (
        id UUID PRIMARY KEY,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        moderation_action_id TEXT NOT NULL REFERENCES moderation_actions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN
          ('account_suspended', 'account_reinstated', 'post_removed', 'report_outcome', 'appeal_outcome')),
        report_id TEXT,
        post_id TEXT,
        scope TEXT CHECK (scope IN ('account', 'post')),
        restriction_until BIGINT,
        category TEXT,
        guideline_key TEXT,
        legal_ground TEXT CHECK (char_length(legal_ground) BETWEEN 1 AND 500),
        rider_message TEXT CHECK (char_length(rider_message) BETWEEN 1 AND 1000),
        source TEXT CHECK (source IN ('report', 'staff')),
        automated_detection BOOLEAN NOT NULL DEFAULT FALSE,
        outcome TEXT CHECK (outcome IN
          ('action_taken', 'no_action', 'upheld', 'reversed', 'partly_reversed')),
        created_at BIGINT NOT NULL,
        read_at BIGINT,
        CHECK ((kind = 'report_outcome') = (report_id IS NOT NULL)),
        CHECK (kind <> 'report_outcome' OR (outcome IS NOT NULL AND outcome IN ('action_taken', 'no_action')
          AND scope IS NULL AND post_id IS NULL AND restriction_until IS NULL AND category IS NULL
          AND guideline_key IS NULL AND legal_ground IS NULL AND rider_message IS NULL AND source IS NULL
          AND NOT automated_detection))
      );
      CREATE INDEX decision_notices_action_idx ON decision_notices (moderation_action_id);
      CREATE INDEX decision_notices_inbox_idx ON decision_notices (rider_id, created_at DESC, id DESC);
      CREATE UNIQUE INDEX decision_notices_report_outcome_idx ON decision_notices (report_id) WHERE report_id IS NOT NULL;
      ALTER TABLE users ADD COLUMN active_suspension_notice_id UUID REFERENCES decision_notices(id) ON DELETE SET NULL;
      CREATE TABLE decision_appeal_tokens (
        notice_id UUID PRIMARY KEY REFERENCES decision_notices(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at BIGINT NOT NULL
      );
      CREATE INDEX decision_appeal_tokens_expiry_idx ON decision_appeal_tokens (expires_at);
      CREATE TABLE decision_appeals (
        notice_id UUID PRIMARY KEY REFERENCES decision_notices(id) ON DELETE CASCADE,
        case_id UUID NOT NULL UNIQUE REFERENCES company_cases(id) ON DELETE CASCADE,
        created_at BIGINT NOT NULL,
        outcome TEXT CHECK (outcome IN ('upheld', 'reversed', 'partly_reversed')),
        decided_at BIGINT,
        CHECK ((outcome IS NULL) = (decided_at IS NULL))
      );
    `,
  },
  {
    name: '0100_free_group_ride_host_allowance',
    sql: `
      ALTER TABLE rider_profiles
        ADD COLUMN free_ride_host_month TEXT,
        ADD COLUMN free_ride_hosts_used SMALLINT NOT NULL DEFAULT 0
          CHECK (free_ride_hosts_used BETWEEN 0 AND 2),
        ADD CONSTRAINT free_ride_host_month_count_consistent
          CHECK ((free_ride_host_month IS NULL) = (free_ride_hosts_used = 0));
    `,
  },
  {
    name: '0102_public_support_rate_limits',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (action IN ('auth', 'auth_account', 'signup_ip', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'place_suggestions', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'password_reset_account', 'billing_verify', 'ride_create', 'hideout_create', 'partner_apply', 'support_contact_ip', 'support_contact_global'));
    `,
  },
  {
    name: '0103_staff_passkeys',
    sql: `
      CREATE TABLE staff_passkeys (
        credential_id TEXT PRIMARY KEY,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        mfa_generation BIGINT NOT NULL,
        public_key BYTEA NOT NULL,
        signature_counter BIGINT NOT NULL CHECK (signature_counter BETWEEN 0 AND 4294967295),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_used_at TIMESTAMPTZ
      );
      CREATE INDEX staff_passkeys_owner_idx ON staff_passkeys(rider_id, mfa_generation);
      CREATE TABLE staff_passkey_challenges (
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL CHECK (purpose IN ('enrol', 'sign-in')),
        binding TEXT NOT NULL,
        mfa_generation BIGINT NOT NULL,
        challenge TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (rider_id, purpose, binding)
      );
      CREATE INDEX staff_passkey_challenges_expiry_idx ON staff_passkey_challenges(expires_at);
    `,
  },
  {
    name: '0107_support_reply_preparations',
    sql: `
      CREATE TABLE support_reply_preparations (
        id UUID PRIMARY KEY,
        case_id UUID NOT NULL REFERENCES company_cases(id) ON DELETE CASCADE,
        case_version INTEGER NOT NULL CHECK (case_version >= 1),
        actor_id TEXT NOT NULL,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        review_fingerprint TEXT NOT NULL UNIQUE CHECK (review_fingerprint ~ '^[0-9a-f]{64}$'),
        prepared_at BIGINT NOT NULL
      );
      CREATE INDEX support_reply_preparations_case_idx ON support_reply_preparations (case_id);
      CREATE INDEX support_reply_preparations_rider_idx ON support_reply_preparations (rider_id);
    `,
  },
  {
    name: '0108_rider_passkeys',
    sql: `
      CREATE TABLE rider_passkey_credentials (
        id TEXT PRIMARY KEY,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        public_key BYTEA NOT NULL,
        counter BIGINT NOT NULL CHECK (counter >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_used_at TIMESTAMPTZ
      );
      CREATE INDEX rider_passkey_credentials_owner_idx ON rider_passkey_credentials(rider_id);
      CREATE TABLE rider_passkey_challenges (
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        purpose TEXT NOT NULL CHECK (purpose = 'register'),
        challenge TEXT NOT NULL,
        session_hash TEXT,
        expires_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (rider_id, purpose),
        CHECK ((purpose = 'register') = (session_hash IS NOT NULL))
      );
    `,
  },
  {
    name: '0109_support_reply_delivery_claims',
    sql: `
      CREATE TABLE support_reply_delivery_claims (
        preparation_id UUID PRIMARY KEY REFERENCES support_reply_preparations(id) ON DELETE CASCADE,
        attempt_id UUID NOT NULL UNIQUE,
        state TEXT NOT NULL DEFAULT 'claimed' CHECK (state IN ('claimed', 'provider_accepted', 'provider_refused', 'unknown')),
        claimed_at BIGINT NOT NULL,
        finished_at BIGINT,
        CHECK ((state = 'claimed') = (finished_at IS NULL))
      );
    `,
  },
  {
    name: '0110_support_reply_delivery_outcomes',
    sql: `
      UPDATE support_reply_delivery_claims SET state = 'unknown' WHERE state = 'provider_accepted';
      ALTER TABLE support_reply_delivery_claims
        DROP CONSTRAINT support_reply_delivery_claims_state_check,
        ADD CONSTRAINT support_reply_delivery_claims_state_check
          CHECK (state IN ('claimed', 'not_attempted', 'provider_accepted', 'provider_refused', 'unknown')),
        ADD COLUMN provider_message_id UUID,
        ADD CONSTRAINT support_reply_delivery_claims_provider_message_check
          CHECK ((state = 'provider_accepted') = (provider_message_id IS NOT NULL));
      CREATE UNIQUE INDEX support_reply_delivery_provider_idx ON support_reply_delivery_claims (provider_message_id)
        WHERE provider_message_id IS NOT NULL;
    `,
  },
  {
    name: '0111_rider_support_case_audience',
    sql: `
      CREATE TABLE rider_support_case_audience (
        reference UUID PRIMARY KEY,
        case_id UUID NOT NULL UNIQUE REFERENCES company_cases(id) ON DELETE CASCADE,
        rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        visible_since BIGINT NOT NULL CHECK (visible_since > 0),
        withdrawn_at BIGINT CHECK (withdrawn_at IS NULL OR withdrawn_at >= visible_since)
      );
      CREATE INDEX rider_support_case_audience_rider_idx ON rider_support_case_audience (rider_id);
    `,
  },
  {
    name: '0112_rider_support_published_messages',
    sql: `
      CREATE TABLE rider_support_published_messages (
        preparation_id UUID PRIMARY KEY REFERENCES support_reply_preparations(id) ON DELETE CASCADE,
        audience_reference UUID NOT NULL REFERENCES rider_support_case_audience(reference) ON DELETE CASCADE,
        published_at BIGINT NOT NULL CHECK (published_at > 0),
        sealed_body BYTEA NOT NULL CHECK (octet_length(sealed_body) BETWEEN 29 AND 4828)
      );
      CREATE INDEX rider_support_published_messages_audience_idx
        ON rider_support_published_messages (audience_reference, published_at DESC, preparation_id);
    `,
  },
  {
    name: '0113_audit_rider_support_publication',
    sql: `
      ALTER TABLE rate_limit_events DROP CONSTRAINT rate_limit_events_action_check;
      ALTER TABLE rate_limit_events ADD CONSTRAINT rate_limit_events_action_check
        CHECK (action IN ('auth', 'auth_account', 'signup_ip', 'api', 'ride_join_rider', 'ride_join_ip', 'hazard_create', 'directions', 'places', 'place_suggestions', 'client_error', 'presence', 'verification_resend', 'password_reset_request', 'password_reset_account', 'billing_verify', 'ride_create', 'hideout_create', 'partner_apply', 'support_contact_ip', 'support_contact_global', 'staff_support_publish'));
      ALTER TABLE company_case_events DROP CONSTRAINT company_case_events_event_check;
      ALTER TABLE company_case_events ADD CONSTRAINT company_case_events_event_check
        CHECK (event IN ('created', 'note', 'assigned', 'released', 'status', 'priority', 'target', 'support_reply_published'));
    `,
  },
  {
    name: '0114_support_notification_fixture_outbox',
    sql: `
      CREATE TABLE support_notification_fixture_outbox (
        preparation_id UUID PRIMARY KEY REFERENCES rider_support_published_messages(preparation_id) ON DELETE CASCADE,
        routing_fingerprint BYTEA NOT NULL CHECK (octet_length(routing_fingerprint) = 32),
        state TEXT NOT NULL DEFAULT 'pending'
          CHECK (state IN ('pending','claimed','suppressed','accepted','refused','unknown'))
      );
    `,
  },
  {
    name: '0115_rider_support_fixture_follow_ups',
    sql: `
      CREATE TABLE rider_support_fixture_follow_ups (
        audience_reference UUID NOT NULL REFERENCES rider_support_case_audience(reference) ON DELETE CASCADE,
        submission_id UUID NOT NULL,
        created_at BIGINT NOT NULL CHECK (created_at > 0),
        sealed_body BYTEA NOT NULL CHECK (octet_length(sealed_body) BETWEEN 29 AND 4828),
        PRIMARY KEY (audience_reference, submission_id)
      );
      CREATE INDEX rider_support_fixture_follow_ups_created_idx
        ON rider_support_fixture_follow_ups (audience_reference, created_at DESC);
    `,
  },
  {
    name: '0116_rider_passkey_signin',
    sql: `
      CREATE TABLE rider_passkey_signin_challenges (
        challenge TEXT PRIMARY KEY,
        expires_at TIMESTAMPTZ NOT NULL
      );
      CREATE INDEX rider_passkey_signin_expiry_idx ON rider_passkey_signin_challenges(expires_at);
      ALTER TABLE account_sessions DROP CONSTRAINT account_sessions_sign_in_method_check;
      ALTER TABLE account_sessions ADD CONSTRAINT account_sessions_sign_in_method_check
        CHECK (sign_in_method IN ('password', 'apple', 'passkey'));
    `,
  },
  {
    name: '0117_private_ride_route',
    sql: 'ALTER TABLE rides ADD COLUMN IF NOT EXISTS shared_route JSONB;',
  },
  {
    name: '0118_premium_group_ride_host_allowance',
    sql: `
      ALTER TABLE rider_profiles
        DROP CONSTRAINT rider_profiles_free_ride_hosts_used_check,
        ADD CONSTRAINT rider_profiles_free_ride_hosts_used_check
          CHECK (free_ride_hosts_used BETWEEN 0 AND 10);
    `,
  },
  {
    name: '0119_account_recent_rides',
    sql: `
      CREATE TABLE rider_recent_rides (
        rider_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        entries JSONB NOT NULL CHECK (jsonb_typeof(entries) = 'array' AND jsonb_array_length(entries) BETWEEN 1 AND 10),
        updated_at BIGINT NOT NULL CHECK (updated_at > 0)
      );
    `,
  },
];
