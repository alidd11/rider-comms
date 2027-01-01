import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIRECT_MESSAGE_RETENTION_MS,
  MODERATION_RECORD_RETENTION_MS,
  MOVEMENT_ANCHOR_RETENTION_MS,
  PRESENCE_RETENTION_MS,
  PUSH_SUBSCRIPTION_IDLE_MS,
  RetentionStore,
  RIDE_LOCATION_RETENTION_MS,
  RIDE_RETENTION_MS,
  SECURITY_EVENT_RETENTION_MS,
} from '../src/retentionStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { CLIENT_ERROR_RETENTION_DAYS, ClientErrorStore } from '../src/clientErrorStore.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const NOW = 5_000_000_000_000;

async function count(table: string): Promise<number> {
  const { rows } = await getPool().query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`);
  return Number(rows[0]!.n);
}

async function ids(sql: string): Promise<string[]> {
  const { rows } = await getPool().query<{ id: string }>(sql);
  return rows.map((row) => row.id).sort();
}

async function insertPresence(riderId: string, updatedAt: number): Promise<void> {
  await getPool().query(
    `INSERT INTO rider_presence (rider_id, lat, lon, radius_miles, accuracy_meters, updated_at)
     VALUES ($1, 51.5, -0.1, 1, 5, $2)`,
    [riderId, updatedAt],
  );
}

async function insertRide(rideId: string, createdAt: number, members: string[]): Promise<void> {
  await getPool().query('INSERT INTO rides (id, created_by, created_at) VALUES ($1, $2, $3)', [rideId, members[0], createdAt]);
  for (const member of members) {
    await getPool().query(
      'INSERT INTO ride_members (ride_id, rider_id, location_sharing_enabled) VALUES ($1, $2, TRUE)',
      [rideId, member],
    );
  }
}

describe('RetentionStore', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed retention tests' }, () => {
  before(async () => {
    await getPool().query('SELECT 1');
    await ensureMigrated();
  });

  beforeEach(async () => {
    await getPool().query(
      'TRUNCATE private_committed_scope_challenges, private_native_open_challenges, private_mls_receipt_challenges, private_mls_accepted_recipients, private_mls_accepted_acks, private_mls_accepted_rosters, private_mls_accepted_transitions, private_mls_promotion_challenges, private_mls_candidate_challenges, private_mls_candidate_acks, private_mls_candidate_deliveries, private_mls_candidate_required_acks, private_mls_candidates, private_mls_claim_receipts, private_key_package_challenges, private_key_package_reservations, private_mls_group_challenges, private_mls_plan_members, private_mls_epoch_plans, private_mls_group_members, private_mls_groups, rider_presence, presence_zone_pairs, presence_movement_anchors, ride_locations, ride_codes, ride_members, ride_removed_members, rides, hazard_reports, hazard_report_votes, client_error_groups, client_error_daily, direct_messages, direct_message_reads, push_subscriptions, safety_reports, safety_report_assignment_events, decision_reviews, data_access_decisions, retention_sweep_status',
    );
    await getPool().query('DELETE FROM moderation_actions; DELETE FROM company_cases');
    await getPool().query("DELETE FROM security_events WHERE rider_id = 'rider_retention'");
  });

  after(async () => {
    await resetDbForTests();
  });

  it('removes stale presence and its zone pairs but keeps recent presence', async () => {
    await insertPresence('rider-a', NOW - PRESENCE_RETENTION_MS - 1);
    await insertPresence('rider-b', NOW - 1_000);
    await insertPresence('rider-c', NOW - 2_000);
    await getPool().query(
      `INSERT INTO presence_zone_pairs (rider_a, rider_b, created_at) VALUES ('rider-a', 'rider-b', 0), ('rider-b', 'rider-c', 0)`,
    );

    const counts = await new RetentionStore().sweep(NOW);

    assert.equal(counts.presence, 1);
    assert.deepEqual(await ids('SELECT rider_id AS id FROM rider_presence'), ['rider-b', 'rider-c']);
    assert.deepEqual(await ids(`SELECT rider_a || '-' || rider_b AS id FROM presence_zone_pairs`), ['rider-b-rider-c']);
  });

  it('removes old ride locations, expired ride codes and abandoned rides', async () => {
    await insertRide('ride-active', NOW - 60_000, ['host-1', 'guest-1']);
    await insertRide('ride-abandoned', NOW - RIDE_RETENTION_MS - 1, ['host-2']);
    await getPool().query(
      `INSERT INTO ride_locations (ride_id, rider_id, lat, lon, updated_at) VALUES
         ('ride-active', 'host-1', 51.5, -0.1, $1),
         ('ride-active', 'guest-1', 51.5, -0.1, $2),
         ('ride-abandoned', 'host-2', 51.5, -0.1, $2)`,
      [NOW - 5_000, NOW - RIDE_LOCATION_RETENTION_MS - 1],
    );
    await getPool().query(
      `INSERT INTO ride_codes (code, ride_id, created_at, expires_at) VALUES
         ('LIVE01', 'ride-active', $1, $2),
         ('OLD001', 'ride-active', $1, $3)`,
      [NOW - 60_000, NOW + 60_000, NOW - 1],
    );

    const counts = await new RetentionStore().sweep(NOW);

    assert.equal(counts.rideLocations, 2);
    assert.equal(counts.rideCodes, 1);
    assert.equal(counts.rides, 1);
    assert.deepEqual(await ids('SELECT id FROM rides'), ['ride-active']);
    assert.deepEqual(await ids('SELECT rider_id AS id FROM ride_members'), ['guest-1', 'host-1']);
    assert.deepEqual(await ids(`SELECT ride_id || ':' || rider_id AS id FROM ride_locations`), ['ride-active:host-1']);
    assert.deepEqual(await ids('SELECT code AS id FROM ride_codes'), ['LIVE01']);
  });

  it('ends rides nobody has used for 12 hours, and keeps young or busy ones', async () => {
    const twelveHours = 12 * 60 * 60 * 1000;
    await insertRide('ride-idle', NOW - twelveHours - 60_000, ['host-idle', 'guest-idle']);
    await insertRide('ride-busy', NOW - 2 * twelveHours, ['host-busy']);
    await insertRide('ride-new', NOW - 60_000, ['host-new']);
    await getPool().query(
      `INSERT INTO ride_codes (code, ride_id, created_at, expires_at) VALUES
         ('IDLE01', 'ride-idle', $1, $2),
         ('BUSY01', 'ride-busy', $1, $3)`,
      [NOW - twelveHours - 60_000, NOW - 1, NOW + twelveHours],
    );

    const counts = await new RetentionStore().sweep(NOW);

    assert.equal(counts.idleRides, 1);
    assert.deepEqual(await ids('SELECT id FROM rides'), ['ride-busy', 'ride-new']);
    assert.deepEqual(await ids("SELECT rider_id AS id FROM ride_members WHERE ride_id = 'ride-idle'"), []);
  });

  it('removes expired hazard reports along with their votes', async () => {
    await getPool().query(
      `INSERT INTO hazard_reports (id, type, lat, lon, reported_by, created_at, expires_at) VALUES
         ('live', 'police', 51.5, -0.1, 'r1', $1, $2),
         ('expired', 'camera', 51.5, -0.1, 'r1', $1, $3)`,
      [NOW - 60_000, NOW + 60_000, NOW],
    );
    await getPool().query(
      `INSERT INTO hazard_report_votes (report_id, rider_id, vote) VALUES
         ('live', 'r2', 'confirm'), ('expired', 'r2', 'confirm'), ('expired', 'r3', 'deny')`,
    );

    const counts = await new RetentionStore().sweep(NOW);

    assert.equal(counts.hazardReports, 1);
    assert.deepEqual(await ids('SELECT id FROM hazard_reports'), ['live']);
    assert.deepEqual(await ids('SELECT report_id AS id FROM hazard_report_votes'), ['live']);
  });

  it('removes movement anchors older than the speed-gate window', async () => {
    await getPool().query(
      `INSERT INTO presence_movement_anchors (rider_id, lat, lon, recorded_at)
       VALUES ('old', 51.5, -0.1, $1), ('recent', 51.5, -0.1, $2)`,
      [NOW - MOVEMENT_ANCHOR_RETENTION_MS - 1, NOW - 60_000],
    );
    const counts = await new RetentionStore().sweep(NOW);
    assert.equal(counts.movementAnchors, 1);
    assert.deepEqual(await ids('SELECT rider_id AS id FROM presence_movement_anchors'), ['recent']);
  });

  it('removes crash report groups and daily counts older than the crash-report window', async () => {
    const store = new ClientErrorStore();
    const day = 24 * 60 * 60 * 1000;
    await store.record({ platform: 'ios', message: 'old crash', stack: '', fatal: true, appVersion: '1.0.0', context: 'render' }, NOW - (CLIENT_ERROR_RETENTION_DAYS + 2) * day);
    await store.record({ platform: 'ios', message: 'recurring', stack: '', fatal: false, appVersion: '1.0.0', context: 'global' }, NOW - (CLIENT_ERROR_RETENTION_DAYS + 2) * day);
    await store.record({ platform: 'ios', message: 'recurring', stack: '', fatal: false, appVersion: '1.0.0', context: 'global' }, NOW - day);
    const counts = await new RetentionStore().sweep(NOW);
    assert.equal(counts.clientErrorGroups, 1);
    assert.deepEqual(await ids('SELECT message AS id FROM client_error_groups'), ['recurring']);
    // The recurring group keeps only its recent day.
    assert.equal(await count('client_error_daily'), 1);
  });

  it('is a no-op on an already clean database', async () => {
    await insertPresence('rider-fresh', NOW);
    const counts = await new RetentionStore().sweep(NOW);
    assert.deepEqual(counts, {
      presence: 0, movementAnchors: 0, rideLocations: 0, rideCodes: 0, rides: 0, idleRides: 0, hazardReports: 0, clientErrorGroups: 0,
      directMessages: 0, messageReadMarkers: 0, securityEvents: 0, privateDeviceChallenges: 0, privateDeviceDirectoryChallenges: 0, privateKeyPackageChallenges: 0, privateKeyPackageReservations: 0, privateKeyPackageDigests: 0, privateMlsGroupChallenges: 0, privateMlsEpochPlans: 0, privateMlsClaimReceipts: 0, privateMlsCandidates: 0, privateMlsCandidateChallenges: 0, privateMlsAcceptedTransitions: 0, privateMlsPromotionChallenges: 0, privateMlsReceiptChallenges: 0, privateNativeOpenChallenges: 0, privateCommittedScopeChallenges: 0, pushSubscriptions: 0, safetyReports: 0, moderationActions: 0,
      supportCases: 0,
      memberInboxItems: 0,
    });
    assert.equal(await count('rider_presence'), 1);
  });

  it('removes direct messages older than 12 months, and read markers left with no messages', async () => {
    await getPool().query(
      `INSERT INTO direct_messages (id, from_rider_id, to_rider_id, text, created_at, conversation_key) VALUES
         ('old', 'a', 'b', 'hi', $1, 'a:b'), ('recent', 'a', 'c', 'hi', $2, 'a:c')`,
      [NOW - DIRECT_MESSAGE_RETENTION_MS - 1, NOW - 1_000],
    );
    await getPool().query(
      `INSERT INTO direct_message_reads (rider_id, conversation_key, last_read_seq, updated_at) VALUES
         ('b', 'a:b', 1, $1), ('c', 'a:c', 1, $1), ('d', 'a:d', 0, $2)`,
      [NOW - DIRECT_MESSAGE_RETENTION_MS - 1, NOW - 1_000],
    );
    const counts = await new RetentionStore().sweep(NOW);
    assert.equal(counts.directMessages, 1);
    assert.deepEqual(await ids('SELECT id FROM direct_messages'), ['recent']);
    // b's marker lost its only message; c's still has one; d's is recent.
    assert.equal(counts.messageReadMarkers, 1);
    assert.deepEqual(await ids('SELECT rider_id AS id FROM direct_message_reads'), ['c', 'd']);
  });

  it('removes security history after 90 days and push addresses unused for 60 days', async () => {
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash) VALUES ('rider_retention', 'tst_retention', 'retention@example.com', 'test-only')
       ON CONFLICT (id) DO NOTHING`,
    );
    await getPool().query(
      `INSERT INTO security_events (rider_id, event, created_at) VALUES ('rider_retention', 'login', $1), ('rider_retention', 'login', $2)`,
      [NOW - SECURITY_EVENT_RETENTION_MS - 1, NOW - 1_000],
    );
    await getPool().query(
      `INSERT INTO push_subscriptions (address, rider_id, kind, created_at, updated_at) VALUES
         ('stale', 'rider_retention', 'expo', $1, $1), ('fresh', 'rider_retention', 'expo', $1, $2)`,
      [NOW - PUSH_SUBSCRIPTION_IDLE_MS - 1, NOW - 1_000],
    );
    const counts = await new RetentionStore().sweep(NOW);
    assert.equal(counts.securityEvents, 1);
    assert.equal(await count("security_events WHERE rider_id = 'rider_retention'"), 1);
    assert.equal(counts.pushSubscriptions, 1);
    assert.deepEqual(await ids('SELECT address AS id FROM push_subscriptions'), ['fresh']);
    await getPool().query("DELETE FROM users WHERE id = 'rider_retention'");
  });

  it('keeps open reports, and removes closed reports and decisions 2 years on', async () => {
    const old = NOW - MODERATION_RECORD_RETENTION_MS - 1;
    await getPool().query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at, status, resolved_at) VALUES
         ('open-old', 'a', 'b', 'abuse', '', $1, 'open', NULL),
         ('closed-old', 'a', 'b', 'abuse', '', $1, 'dismissed', $1),
         ('closed-recent', 'a', 'b', 'abuse', '', $1, 'actioned', $2)`,
      [old, NOW - 1_000],
    );
    await getPool().query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at) VALUES
         ('decision-old', 'staff', 'b', NULL, 'dismiss', 'note', $1), ('decision-recent', 'staff', 'b', NULL, 'suspend', 'note', $2)`,
      [old, NOW - 1_000],
    );
    const counts = await new RetentionStore().sweep(NOW);
    assert.equal(counts.safetyReports, 1);
    assert.deepEqual(await ids('SELECT id FROM safety_reports'), ['closed-recent', 'open-old']);
    assert.equal(counts.moderationActions, 1);
    assert.deepEqual(await ids('SELECT id FROM moderation_actions'), ['decision-recent']);
  });

  it('removes support cases closed more than 2 years ago, with their history, and keeps open ones', async () => {
    const old = NOW - MODERATION_RECORD_RETENTION_MS - 1;
    const id = (n: number) => `00000000-0000-4000-8000-00000000c00${n}`;
    await getPool().query(
      `INSERT INTO company_cases (id, kind, title, description, status, created_by, created_at, updated_at) VALUES
         ($1, 'support', 'Closed long ago', '', 'closed', 'staff', $5, $5),
         ($2, 'privacy', 'Resolved long ago', '', 'resolved', 'staff', $5, $5),
         ($3, 'support', 'Still open', '', 'open', 'staff', $5, $5),
         ($4, 'support', 'Closed recently', '', 'closed', 'staff', $5, $6)`,
      [id(1), id(2), id(3), id(4), old, NOW - 1_000],
    );
    await getPool().query(
      "INSERT INTO company_case_events (id, case_id, actor_id, event, note, created_at) VALUES ($1, $2, 'staff', 'note', 'Old note', $3)",
      [id(5), id(1), old],
    );
    const counts = await new RetentionStore().sweep(NOW);
    assert.equal(counts.supportCases, 2);
    assert.deepEqual(await ids('SELECT title AS id FROM company_cases'), ['Closed recently', 'Still open']);
    assert.equal(await count('company_case_events'), 0);
  });

  it('records the last successful sweep and the last failure for the Staff Hub', async () => {
    const store = new RetentionStore();
    assert.deepEqual(await store.status(), { lastSuccessAt: null, lastCounts: null, lastFailureAt: null });
    await insertPresence('rider-stale', NOW - PRESENCE_RETENTION_MS - 1);
    await store.sweep(NOW);
    await store.recordFailure(NOW + 5);
    const status = await store.status();
    assert.equal(status.lastSuccessAt, NOW);
    assert.equal(status.lastFailureAt, NOW + 5);
    assert.equal(status.lastCounts?.presence, 1);
  });
});
