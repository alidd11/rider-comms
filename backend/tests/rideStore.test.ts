import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RIDE_LOCATION_LAST_SEEN_MS, RideHostAllowanceError, RideStore } from '../src/rideStore.ts';
import { ProfileStore } from '../src/profileStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';

// RideStore is now Postgres-backed (see db.ts) — these tests need
// DATABASE_URL to point at a reachable Postgres instance and are skipped
// otherwise, rather than failing every run in a sandbox with no database.
const hasDatabase = Boolean(process.env.DATABASE_URL);

describe('RideStore', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed RideStore tests' }, () => {
  before(async () => {
    try {
      await getPool().query('SELECT 1');
      await ensureMigrated();
    } catch (error) {
      throw new Error(`DATABASE_URL is set but Postgres is unreachable: ${(error as Error).message}`);
    }
  });

  beforeEach(async () => {
    await getPool().query('TRUNCATE private_committed_scope_challenges, private_mls_receipt_challenges, private_mls_accepted_recipients, private_mls_accepted_acks, private_mls_accepted_rosters, private_mls_accepted_transitions, private_mls_promotion_challenges, private_mls_candidate_challenges, private_mls_candidate_acks, private_mls_candidate_deliveries, private_mls_candidate_required_acks, private_mls_candidates, private_mls_claim_receipts, private_key_package_challenges, private_key_package_reservations, private_mls_group_challenges, private_mls_plan_members, private_mls_epoch_plans, private_mls_group_members, private_mls_groups, rides, ride_members, ride_removed_members, ride_codes, ride_locations');
    await getPool().query('UPDATE rider_profiles SET free_ride_host_month = NULL, free_ride_hosts_used = 0');
  });

  after(async () => {
    await resetDbForTests();
  });

  it('allows only two concurrent Free hosts, and ending rides cannot refund a slot', async () => {
    const store = new RideStore();
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => store.createRide('allowance-racer')),
    );
    const rides = results.filter((result) => result.status === 'fulfilled');
    assert.equal(rides.length, 2);
    const refused = results.filter((result) => result.status === 'rejected');
    assert.equal(refused.length, 6);
    for (const reply of refused) assert.ok(reply.reason instanceof RideHostAllowanceError);
    assert.equal((await store.endRide(rides[0]!.value.ride.id, 'allowance-racer')).ok, true);
    await assert.rejects(store.createRide('allowance-racer'), RideHostAllowanceError);
    const { codeRecord } = await store.createRide('other-allowance-host');
    assert.equal((await store.joinRide(codeRecord.code, 'allowance-racer')).ok, true);
  });

  it('reads first-time and exhausted hosting allowances without creating or updating a profile', async () => {
    let now = Date.parse('2026-12-30T12:00:00.000Z');
    const store = new RideStore(() => now);
    const rider = 'allowance-meter';
    const free = { mode: 'limited', remaining: 2, limit: 2, resetsOn: '2027-01-01' };
    assert.deepEqual(await store.getHostAllowance(rider), free);
    assert.equal((await getPool().query('SELECT 1 FROM rider_profiles WHERE rider_id = $1', [rider])).rowCount, 0);
    await store.createRide(rider);
    assert.deepEqual(await store.getHostAllowance(rider), { ...free, remaining: 1 });
    await store.createRide(rider);
    assert.deepEqual(await store.getHostAllowance(rider), { ...free, remaining: 0 });
    const expiresAt = now + 1000;
    await getPool().query("UPDATE rider_profiles SET zone_tier = 'premium_plus', zone_tier_expires_at = $1 WHERE rider_id = $2", [expiresAt, rider]);
    assert.deepEqual(await store.getHostAllowance(rider), { mode: 'unlimited' });
    now = expiresAt;
    assert.deepEqual(await store.getHostAllowance(rider), { ...free, remaining: 0 });
  });

  it('resets on UK midnight, including British Summer Time', async () => {
    let now = Date.parse('2026-05-31T22:59:59.999Z');
    const store = new RideStore(() => now);
    await store.createRide('allowance-midnight');
    await store.createRide('allowance-midnight');
    await assert.rejects(store.createRide('allowance-midnight'), RideHostAllowanceError);
    assert.deepEqual(await store.getHostAllowance('allowance-midnight'), { mode: 'limited', remaining: 0, limit: 2, resetsOn: '2026-06-01' });
    now += 1;
    assert.deepEqual(await store.getHostAllowance('allowance-midnight'), { mode: 'limited', remaining: 2, limit: 2, resetsOn: '2026-07-01' });
    await store.createRide('allowance-midnight');
    await store.createRide('allowance-midnight');
    await assert.rejects(store.createRide('allowance-midnight'), RideHostAllowanceError);
  });

  it('counts Premium but not Premium+ hosting, and checks expiry on each creation', async () => {
    const rider = 'allowance-paid';
    let now = Date.parse('2026-07-17T12:00:00Z');
    const store = new RideStore(() => now, true);
    await new ProfileStore().getOrCreate(rider);
    const expiresAt = now + 1000;
    for (const tier of ['premium', 'premium_plus']) {
      await getPool().query('UPDATE rider_profiles SET zone_tier = $1, zone_tier_expires_at = $2 WHERE rider_id = $3', [tier, expiresAt, rider]);
      for (let index = 0; index < 3; index += 1) await store.createRide(rider);
    }
    now = expiresAt;
    assert.equal((await store.getHostAllowance(rider) as { remaining: number }).remaining, 0);
    await assert.rejects(store.createRide(rider), { code: 'free_ride_host_limit_reached' });
    assert.equal((await getPool().query('SELECT free_ride_hosts_used FROM rider_profiles WHERE rider_id = $1', [rider])).rows[0].free_ride_hosts_used, 3);
  });

  it('keeps the Premium cap off until explicitly enabled, preserving earlier counts', async () => {
    const rider = 'allowance-switch';
    const now = Date.parse('2026-07-17T12:00:00Z');
    const db = getPool();
    await new ProfileStore().getOrCreate(rider);
    await db.query("UPDATE rider_profiles SET zone_tier = 'premium', zone_tier_expires_at = $1, free_ride_host_month = '07/2026', free_ride_hosts_used = 9 WHERE rider_id = $2", [now + 60_000, rider]);
    const previous = process.env.PREMIUM_RIDE_HOST_CAP_ENABLED;
    try {
      for (const value of [undefined, 'false', 'TRUE']) {
        if (value === undefined) delete process.env.PREMIUM_RIDE_HOST_CAP_ENABLED;
        else process.env.PREMIUM_RIDE_HOST_CAP_ENABLED = value;
        const store = new RideStore(() => now);
        assert.deepEqual(await store.getHostAllowance(rider), { mode: 'unlimited' });
        await store.createRide(rider);
      }
      process.env.PREMIUM_RIDE_HOST_CAP_ENABLED = 'true';
      const capped = new RideStore(() => now);
      assert.deepEqual(await capped.getHostAllowance(rider), { mode: 'limited', limit: 10, remaining: 1, resetsOn: '2026-08-01' });
      await capped.createRide(rider);
      await assert.rejects(capped.createRide(rider), { code: 'premium_ride_host_limit_reached' });
      process.env.PREMIUM_RIDE_HOST_CAP_ENABLED = 'false';
      const rollback = new RideStore(() => now);
      await rollback.createRide(rider);
      assert.deepEqual(await rollback.getHostAllowance(rider), { mode: 'unlimited' });
      assert.equal((await db.query('SELECT free_ride_hosts_used FROM rider_profiles WHERE rider_id = $1', [rider])).rows[0].free_ride_hosts_used, 10);
      await db.query("UPDATE rider_profiles SET zone_tier = 'free' WHERE rider_id = $1", [rider]);
      assert.deepEqual(await rollback.getHostAllowance(rider), { mode: 'limited', limit: 2, remaining: 0, resetsOn: '2026-08-01' });
    } finally {
      if (previous === undefined) delete process.env.PREMIUM_RIDE_HOST_CAP_ENABLED;
      else process.env.PREMIUM_RIDE_HOST_CAP_ENABLED = previous;
    }
  });

  it('caps a ride at 20 members and returns ride_full past the cap', async () => {
    const store = new RideStore(); // rate limiting lives at the HTTP security boundary; this test is about the size cap
    const { ride, codeRecord } = await store.createRide('host');

    for (let i = 0; i < 19; i++) {
      const result = await store.joinRide(codeRecord.code, `rider_${i}`);
      assert.equal(result.ok, true, `rider_${i} should have joined`);
    }
    const afterJoins = await store.getRide(ride.id);
    assert.equal(afterJoins?.memberIds.size, 20); // host + 19 joiners

    const overflow = await store.joinRide(codeRecord.code, 'rider_20');
    assert.deepEqual(overflow, { ok: false, reason: 'ride_full' });
    const stillCapped = await store.getRide(ride.id);
    assert.equal(stillCapped?.memberIds.size, 20);
  });

  it('never exceeds the member cap when join requests race', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, index) => store.joinRide(codeRecord.code, `racer_${index}`)),
    );
    assert.equal(results.filter((result) => result.ok).length, 19);
    assert.equal(results.filter((result) => !result.ok && result.reason === 'ride_full').length, 11);
    assert.equal((await store.getRide(ride.id))?.memberIds.size, 20);
  });

  it('lets an existing member re-join a full ride without being rejected', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    for (let i = 0; i < 19; i++) await store.joinRide(codeRecord.code, `rider_${i}`);
    const afterJoins = await store.getRide(ride.id);
    assert.equal(afterJoins?.memberIds.size, 20);

    const rejoin = await store.joinRide(codeRecord.code, 'rider_0');
    assert.equal(rejoin.ok, true);
  });

  it('does not let a rider the host removed rejoin with the same code', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    assert.equal((await store.joinRide(codeRecord.code, 'kicked')).ok, true);
    assert.equal((await store.removeMember(ride.id, 'host', 'kicked')).ok, true);

    assert.deepEqual(await store.joinRide(codeRecord.code, 'kicked'), { ok: false, reason: 'removed_by_host' });
    assert.equal((await store.getRide(ride.id))?.memberIds.has('kicked'), false);
    // Anyone else can still join.
    assert.equal((await store.joinRide(codeRecord.code, 'newcomer')).ok, true);
  });

  it('keeps riders apart when either has blocked someone already in the ride', async () => {
    const store = new RideStore();
    await getPool().query('DELETE FROM rider_blocks WHERE rider_id IN ($1, $2, $3)', ['block_host', 'block_member', 'block_joiner']);
    const { ride, codeRecord } = await store.createRide('block_host');
    assert.deepEqual(await store.joinRide(codeRecord.code, 'block_member'), { ok: true, rideId: ride.id });

    // The joiner blocked a member: refused, with the same answer as a wrong code.
    await getPool().query('INSERT INTO rider_blocks (rider_id, blocked_rider_id, created_at) VALUES ($1, $2, $3)', ['block_joiner', 'block_member', Date.now()]);
    assert.deepEqual(await store.joinRide(codeRecord.code, 'block_joiner'), { ok: false, reason: 'invalid_or_expired' });
    // A member blocked the joiner: refused the same way.
    await getPool().query('DELETE FROM rider_blocks WHERE rider_id = $1', ['block_joiner']);
    await getPool().query('INSERT INTO rider_blocks (rider_id, blocked_rider_id, created_at) VALUES ($1, $2, $3)', ['block_host', 'block_joiner', Date.now()]);
    assert.deepEqual(await store.joinRide(codeRecord.code, 'block_joiner'), { ok: false, reason: 'invalid_or_expired' });
    assert.equal((await store.getRide(ride.id))?.memberIds.has('block_joiner'), false);
    // Once the block is lifted the code works.
    await getPool().query('DELETE FROM rider_blocks WHERE rider_id = $1', ['block_host']);
    assert.deepEqual(await store.joinRide(codeRecord.code, 'block_joiner'), { ok: true, rideId: ride.id });
  });

  it('keeps the invite code alive while the ride is in use, and lets it lapse when idle', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('idle_host');
    const expiresAt = async () => Number((await getPool().query('SELECT expires_at FROM ride_codes WHERE code = $1', [codeRecord.code])).rows[0]?.expires_at);

    // Two hours in, the ride is still being used: the code slides to 12 hours from now.
    await getPool().query('UPDATE ride_codes SET expires_at = $2 WHERE code = $1', [codeRecord.code, Date.now() + 10 * 60 * 60 * 1000]);
    await store.getMemberRideSession(ride.id, 'idle_host');
    assert.ok(await expiresAt() > Date.now() + 11.9 * 60 * 60 * 1000);

    // Joining keeps it alive too.
    await getPool().query('UPDATE ride_codes SET expires_at = $2 WHERE code = $1', [codeRecord.code, Date.now() + 60 * 60 * 1000]);
    assert.equal((await store.joinRide(codeRecord.code, 'idle_joiner')).ok, true);
    assert.ok(await expiresAt() > Date.now() + 11.9 * 60 * 60 * 1000);

    // Twelve idle hours: it lapsed, and reading the ride does not revive it.
    await getPool().query('UPDATE ride_codes SET expires_at = $2 WHERE code = $1', [codeRecord.code, Date.now() - 1000]);
    const session = await store.getMemberRideSession(ride.id, 'idle_host');
    assert.equal(session?.code, null);
    assert.ok(await expiresAt() < Date.now());
    assert.deepEqual(await store.joinRide(codeRecord.code, 'late_joiner'), { ok: false, reason: 'invalid_or_expired' });
  });

  it('requires explicit per-ride consent before sharing a member location', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');

    const denied = await store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);
    assert.deepEqual(denied, { ok: false, reason: 'location_sharing_disabled' });
    assert.equal((await store.setMemberLocationSharing(ride.id, 'guest', true)).ok, true);
    const update = await store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);
    assert.equal(update.ok, true);
    if (update.ok) {
      assert.deepEqual(
        update.locations.map((l) => ({ riderId: l.riderId, lat: l.lat, lon: l.lon })),
        [{ riderId: 'guest', lat: 51.5, lon: -0.1 }],
      );
    }

    const read = await store.getMemberLocations(ride.id, 'host');
    assert.equal(read.ok, true);
    if (read.ok) {
      assert.deepEqual(
        read.locations.map((l) => ({ riderId: l.riderId, lat: l.lat, lon: l.lon })),
        [{ riderId: 'guest', lat: 51.5, lon: -0.1 }]
      );
    }
  });

  it('restores only current membership and its own private location consent', async () => {
    const store = new RideStore();
    assert.equal(await store.getCurrentRideForMember('member'), null);
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'member');
    assert.equal((await store.getCurrentRideForMember('member'))?.shareRideLocation, false);
    assert.equal((await store.getCurrentRideForMember('host'))?.shareRideLocation, false);
    await store.setMemberLocationSharing(ride.id, 'member', true);
    const restored = await store.getCurrentRideForMember('member');
    assert.equal(restored?.ride.id, ride.id);
    assert.equal(restored?.code, codeRecord.code);
    assert.equal(restored?.shareRideLocation, true);
    assert.equal((await store.getCurrentRideForMember('host'))?.shareRideLocation, false);
    assert.equal(await store.getMemberRideSession(ride.id, 'outsider'), null);
    await store.removeMember(ride.id, 'host', 'member');
    assert.equal(await store.getCurrentRideForMember('member'), null);
    assert.equal(await store.getMemberRideSession(ride.id, 'member'), null);
  });

  it('purges location when consent is withdrawn or membership ends', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    await store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);

    await store.setMemberLocationSharing(ride.id, 'guest', false);
    const afterWithdrawal = await store.getMemberLocations(ride.id, 'host');
    assert.equal(afterWithdrawal.ok, true);
    if (afterWithdrawal.ok) assert.deepEqual(afterWithdrawal.locations, []);

    await store.setMemberLocationSharing(ride.id, 'guest', true);
    await store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);
    await store.leaveRide(ride.id, 'guest');
    const count = await getPool().query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM ride_locations WHERE ride_id = $1 AND rider_id = $2',
      [ride.id, 'guest']
    );
    assert.equal(count.rows[0]?.count, '0');
  });

  it('serializes a concurrent location upload with withdrawal of consent', { timeout: 10000 }, async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    const db = await getPool().connect();
    let update: ReturnType<RideStore['updateMemberLocation']> | undefined;
    try {
      // Pause the withdrawal transaction after its purge, before commit.
      await db.query('BEGIN');
      await db.query('UPDATE ride_members SET location_sharing_enabled = FALSE WHERE ride_id = $1 AND rider_id = $2', [ride.id, 'guest']);
      await db.query('DELETE FROM ride_locations WHERE ride_id = $1 AND rider_id = $2', [ride.id, 'guest']);
      update = store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i++) {
        const { rows } = await getPool().query<{ waiting: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'WITH permitted AS MATERIALIZED%') AS waiting",
        );
        waiting = rows[0].waiting;
        if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(waiting, true, 'publication must wait for the consent transaction');
      await db.query('COMMIT');
      assert.deepEqual(await update, { ok: false, reason: 'location_sharing_disabled' });
      assert.equal((await getPool().query('SELECT 1 FROM ride_locations WHERE ride_id = $1', [ride.id])).rowCount, 0);
      await store.setMemberLocationSharing(ride.id, 'guest', true);
      assert.deepEqual(await store.getMemberLocations(ride.id, 'host'), { ok: true, locations: [] });
    } finally {
      await db.query('ROLLBACK');
      db.release();
      await update?.catch(() => undefined);
    }
  });

  it('clears a legacy hidden fix when consent resumes without clearing a new fix on repeated enable', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');
    // Simulate a hidden row left by the former concurrent-write bug.
    await getPool().query('INSERT INTO ride_locations (ride_id, rider_id, lat, lon, updated_at) VALUES ($1, $2, $3, $4, $5)',
      [ride.id, 'guest', 51.5, -0.1, Date.now()]);
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    assert.deepEqual(await store.getMemberLocations(ride.id, 'host'), { ok: true, locations: [] });
    assert.equal((await store.updateMemberLocation(ride.id, 'guest', 51.6, -0.1)).ok, true);
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    const current = await store.getMemberLocations(ride.id, 'host');
    assert.equal(current.ok && current.locations[0]?.lat, 51.6);
  });

  it('keeps the newer receipt when an older location request completes later', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    const receivedAt = Date.now() - 10;
    const readMembership = store.getRideForMember.bind(store);
    let release!: () => void;
    let entered!: () => void;
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const waiting = new Promise<void>((resolve) => { entered = resolve; });
    let first = true;
    store.getRideForMember = async (...args) => {
      if (first) { first = false; entered(); await paused; }
      return readMembership(...args);
    };
    const delayed = store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1, true, receivedAt);
    await waiting;
    try {
      const newer = await store.updateMemberLocation(ride.id, 'guest', 51.6, -0.1, false, receivedAt + 1);
      assert.equal(newer.ok, true);
    } finally {
      release();
      await delayed;
    }
    const prior = await delayed;
    assert.equal(prior.ok && prior.locations[0]?.lat, 51.6);
    // Same-millisecond duplicate cannot replace the position or battery state.
    assert.equal((await store.updateMemberLocation(ride.id, 'guest', 51.7, -0.1, true, receivedAt + 1)).ok, true);
    const current = await store.getMemberLocations(ride.id, 'host');
    assert.deepEqual(current, { ok: true, locations: [
      { riderId: 'guest', lat: 51.6, lon: -0.1, updatedAt: receivedAt + 1 },
    ] });
  });

  it('purges a rider location when the host removes that member', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    await store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);

    const removed = await store.removeMember(ride.id, 'host', 'guest');
    assert.equal(removed.ok, true);
    const count = await getPool().query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM ride_locations WHERE ride_id = $1 AND rider_id = $2',
      [ride.id, 'guest']
    );
    assert.equal(count.rows[0]?.count, '0');
  });

  it('keeps a last-seen position for 10 minutes, then neither returns nor retains it', async () => {
    const store = new RideStore();
    const { ride, codeRecord } = await store.createRide('host');
    await store.joinRide(codeRecord.code, 'guest');
    await store.setMemberLocationSharing(ride.id, 'guest', true);
    await store.updateMemberLocation(ride.id, 'guest', 51.5, -0.1);
    const lastSeen = Date.now() - 5 * 60_000;
    await getPool().query(
      'UPDATE ride_locations SET updated_at = $3 WHERE ride_id = $1 AND rider_id = $2',
      [ride.id, 'guest', lastSeen]
    );
    const recent = await store.getMemberLocations(ride.id, 'host');
    assert.ok(recent.ok);
    if (recent.ok) assert.deepEqual(recent.locations, [{ riderId: 'guest', lat: 51.5, lon: -0.1, updatedAt: lastSeen }]);

    await getPool().query(
      'UPDATE ride_locations SET updated_at = $3 WHERE ride_id = $1 AND rider_id = $2',
      [ride.id, 'guest', Date.now() - RIDE_LOCATION_LAST_SEEN_MS - 1000]
    );

    const read = await store.getMemberLocations(ride.id, 'host');
    assert.equal(read.ok, true);
    if (read.ok) assert.deepEqual(read.locations, []);
    const count = await getPool().query<{ count: string }>(
      'SELECT COUNT(*)::text AS count FROM ride_locations WHERE ride_id = $1 AND rider_id = $2',
      [ride.id, 'guest']
    );
    assert.equal(count.rows[0]?.count, '0');
  });

  it('rejects updating or reading ride locations for a non-member', async () => {
    const store = new RideStore();
    const { ride } = await store.createRide('host');

    const update = await store.updateMemberLocation(ride.id, 'stranger', 51.5, -0.1);
    assert.deepEqual(update, { ok: false, reason: 'not_member' });

    const read = await store.getMemberLocations(ride.id, 'stranger');
    assert.deepEqual(read, { ok: false, reason: 'not_member' });
  });
});
