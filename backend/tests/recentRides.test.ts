import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { mergeAccountRideHistory, type RideHistoryEntry } from '@rider-comms/shared';
import { validateRecentRideBatch, syncRecentRides } from '../src/recentRideStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';
import { exportRiderData } from '../src/accountExport.ts';
import { postJson, startTestServer, type TestServer } from './httpTestUtils.ts';

const start = Date.now() - 60_000;
const ride = (n: number): RideHistoryEntry => ({ endedAt: start + n, durationMs: 120_000, riders: 2, distanceMeters: 3120.5 });
const batch = (n: number, length: number) => Array.from({ length }, (_, i) => ride(n + i));

describe('private recent ride summary contract', () => {
  it('accepts empty and valid batches, rejects extra fields and abusive values', () => {
    assert.deepEqual(validateRecentRideBatch({ entries: [] }), []);
    assert.deepEqual(validateRecentRideBatch({ entries: [ride(1)] }), [ride(1)]);
    for (const bad of [
      { entries: [ride(1)], riderId: 'other' },
      { entries: batch(0, 11) }, { entries: null },
      { entries: [{ ...ride(1), route: [{ lat: 1, lon: 2 }] }] },
      { entries: [{ ...ride(1), peerId: 'other' }] },
      { entries: [{ ...ride(1), endedAt: Date.now() + 600_000 }] },
      { entries: [{ ...ride(1), durationMs: 30 }] },
      { entries: [{ ...ride(1), riders: 21 }] },
      { entries: [{ ...ride(1), distanceMeters: -1 }] },
      { entries: [{ ...ride(1), kind: 'private' }] },
    ]) assert.equal(validateRecentRideBatch(bad), null);
  });
  it('is a deterministic, deduplicated, bounded union independent of arrival order', () => {
    const a = batch(0, 10), b = batch(5, 10);
    assert.deepEqual(mergeAccountRideHistory(a, b, a), batch(5, 10).reverse());
    assert.deepEqual(mergeAccountRideHistory(a, b), mergeAccountRideHistory(b, a));
  });
});

describe('signed-in account recent rides HTTP and database', { skip: !process.env.DATABASE_URL }, () => {
  const A = 'ride_history_test_a', B = 'ride_history_test_b';
  let ctx: TestServer;
  const previous = process.env.RIDER_RECENT_RIDES_SYNC_ENABLED;
  before(async () => {
    await ensureMigrated();
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[A, B]]);
    await getPool().query(`INSERT INTO users (id, username, email, password_hash, email_verified_at) VALUES
      ($1, 'recent_a', 'recent-a@example.test', 'test-only', now()),
      ($2, 'recent_b', 'recent-b@example.test', 'test-only', now())`, [A, B]);
    process.env.RIDER_RECENT_RIDES_SYNC_ENABLED = 'true';
    ctx = startTestServer();
    await ctx.ready;
  });
  after(async () => {
    await ctx?.close();
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[A, B]]);
    await resetDbForTests();
    if (previous === undefined) delete process.env.RIDER_RECENT_RIDES_SYNC_ENABLED;
    else process.env.RIDER_RECENT_RIDES_SYNC_ENABLED = previous;
  });
  const sync = (rider: string, entries: RideHistoryEntry[]) => postJson(ctx, rider, '/auth/recent-rides/sync', { entries });
  it('is disabled by default and rejects anonymous, guest and cross-account input', async () => {
    delete process.env.RIDER_RECENT_RIDES_SYNC_ENABLED;
    try { assert.equal((await sync(A, [ride(1)])).status, 404); }
    finally { process.env.RIDER_RECENT_RIDES_SYNC_ENABLED = 'true'; }
    const response = await fetch(ctx.baseUrl() + '/auth/recent-rides/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"entries":[]}' });
    assert.equal(response.status, 401);
    assert.equal((await sync('recent-guest', [ride(1)])).status, 403);
    assert.equal((await postJson(ctx, A, '/auth/recent-rides/sync', { riderId: B, entries: [ride(1)] })).status, 400);
  });
  it('merges concurrent devices, prevents stale overwrite and exports only the rider’s ten summaries', async () => {
    const [a, b] = await Promise.all([sync(A, batch(0, 10)), sync(A, batch(5, 10))]);
    assert.equal(a.status, 200); assert.equal(b.status, 200);
    assert.equal(a.headers.get('cache-control'), 'no-store');
    const expected = batch(5, 10).reverse();
    assert.deepEqual(await (await sync(A, batch(0, 10))).json(), { entries: expected });
    assert.deepEqual(await (await sync(B, [])).json(), { entries: [] });
    assert.deepEqual(await (await sync(B, [ride(31)])).json(), { entries: [ride(31)] });
    assert.deepEqual((await exportRiderData(A))?.recentRides, expected);
    assert.deepEqual((await exportRiderData(B))?.recentRides, [ride(31)]);
    const { rows } = await getPool().query('SELECT jsonb_array_length(entries) AS n FROM rider_recent_rides WHERE rider_id=$1', [A]);
    assert.equal(rows[0].n, 10);
  });
  it('account deletion cascades and an old sync cannot resurrect the history', async () => {
    await new AccountDeletionStore().deleteRider(A);
    assert.equal(await syncRecentRides(A, [ride(90)]), null);
    assert.equal((await getPool().query('SELECT 1 FROM rider_recent_rides WHERE rider_id=$1', [A])).rowCount, 0);
    assert.deepEqual(await syncRecentRides(B, []), [ride(31)]);
  });
});
