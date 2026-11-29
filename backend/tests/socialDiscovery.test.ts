import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool } from '../src/db.ts';
import { TERMS_VERSION } from '../src/authStore.ts';
import { authenticatedFetch, clearSharedTestState, postJson, startTestServer } from './httpTestUtils.ts';

describe('Social rider discovery', { skip: !process.env.DATABASE_URL }, () => {
  const viewer = 'rider_discover_viewer';
  const ctx = startTestServer({ socialOpenBetaEnabled: true, socialMedia: null });
  before(async () => { await ctx.ready; await ensureMigrated(); });
  after(() => ctx.close());
  beforeEach(async () => {
    await clearSharedTestState();
    await getPool().query("DELETE FROM users WHERE id LIKE 'rider_discover_%'");
    await getPool().query(
      "INSERT INTO users (id, username, password_hash, email_verified_at, terms_version) VALUES ($1, 'searchviewer', '', now(), $2)",
      [viewer, TERMS_VERSION],
    );
    for (let i = 0; i < 23; i++) {
      await getPool().query(
        "INSERT INTO users (id, username, password_hash) VALUES ($1, $2, '')",
        ['rider_discover_' + String(i).padStart(2, '0'), 'discoveryunit' + i],
      );
    }
  });

  it('pages public identities and escapes wildcard characters', async () => {
    const identity = await ctx.profileStore.getOrCreate('rider_discover_05');
    await ctx.profileStore.update(identity.riderId, { displayName: 'London Touring Crew' });
    const byName = await (await authenticatedFetch(ctx, viewer, '/social/search?q=Touring')).json() as { riders: { riderId: string; avatarId?: string }[] };
    assert.equal(byName.riders[0].riderId, identity.riderId);
    assert.ok(byName.riders[0].avatarId);
    const first = await authenticatedFetch(ctx, viewer, '/social/search?q=discoveryunit');
    assert.equal(first.status, 200);
    const page = await first.json() as { riders: { riderId: string; handle: string }[]; nextCursor: string };
    assert.equal(page.riders.length, 20);
    assert.deepEqual(Object.keys(page.riders[0]).sort(), ['displayName', 'handle', 'riderId']);
    const second = await (await authenticatedFetch(ctx, viewer, '/social/search?q=discoveryunit&cursor=' + page.nextCursor)).json() as typeof page;
    assert.equal(second.riders.length, 3);
    assert.equal(second.nextCursor, null);
    const literal = await (await authenticatedFetch(ctx, viewer, '/social/search?q=discoveryunit%25')).json() as typeof page;
    assert.equal(literal.riders.length, 0);
  });

  it('omits blocked and suspended riders and validates requests', async () => {
    assert.equal((await postJson(ctx, viewer, '/blocks', { riderId: 'rider_discover_00' })).status, 200);
    assert.equal((await postJson(ctx, 'rider_discover_01', '/blocks', { riderId: viewer })).status, 200);
    await getPool().query("UPDATE users SET suspended_at = 1 WHERE id = 'rider_discover_02'");
    const response = await (await authenticatedFetch(ctx, viewer, '/social/search?q=discoveryunit')).json() as { riders: { riderId: string }[] };
    assert.equal(response.riders.length, 20);
    for (const peer of ['00', '01', '02']) assert.ok(!response.riders.some(rider => rider.riderId === 'rider_discover_' + peer));
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/search?q=ab')).status, 400);
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/search?q=' + 'x'.repeat(41))).status, 400);
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/search?q=discovery&cursor=bad')).status, 400);
  });
});
