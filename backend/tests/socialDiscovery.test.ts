import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool } from '../src/db.ts';
import { TERMS_VERSION } from '../src/authStore.ts';
import { SOCIAL_RATE_POLICIES } from '../src/socialRateLimitStore.ts';
import { authenticatedFetch, clearSharedTestState, postJson, startTestServer } from './httpTestUtils.ts';

describe('Social rider discovery', { skip: !process.env.DATABASE_URL }, () => {
  const viewer = 'rider_discover_viewer';
  const peer = (i: number) => 'rider_discover_' + String(i).padStart(2, '0');
  const ctx = startTestServer({ socialOpenBetaEnabled: true, socialMedia: null });
  const join = (id: string) => postJson(ctx, id, '/social/discovery/join', { ageConfirmed: true, noticeVersion: 1 });
  const privacy = (id: string) => authenticatedFetch(ctx, id, '/social/discovery/privacy');
  const set = (id: string, discoverable: unknown) => authenticatedFetch(ctx, id, '/social/discovery/privacy', {
    method: 'PUT', body: JSON.stringify({ discoverable }),
  });
  const search = async (q: string) => {
    const response = await authenticatedFetch(ctx, viewer, '/social/search?q=' + encodeURIComponent(q));
    assert.equal(response.status, 200);
    return response.json() as Promise<{ riders: { riderId: string; handle: string; avatarId?: string }[]; nextCursor: null }>;
  };
  before(async () => { await ctx.ready; await ensureMigrated(); });
  after(async () => {
    await getPool().query("DELETE FROM users WHERE id LIKE 'rider_discover_%'");
    await ctx.close();
  });
  beforeEach(async () => {
    await clearSharedTestState();
    await getPool().query("DELETE FROM users WHERE id LIKE 'rider_discover_%'");
    await getPool().query(
      "INSERT INTO users (id, username, password_hash, email_verified_at, terms_version) VALUES ($1, 'searchviewer', '', now(), $2)",
      [viewer, TERMS_VERSION],
    );
    for (let i = 0; i < 25; i++) {
      await getPool().query(
        "INSERT INTO users (id, username, password_hash, email_verified_at, terms_version) VALUES ($1, $2, '', now(), $3)",
        [peer(i), 'discoveryunit' + i, TERMS_VERSION],
      );
    }
    assert.equal((await join(viewer)).status, 200);
  });

  it('lists only Social members by default, bounds results, and escapes literal wildcard characters', async () => {
    assert.deepEqual(await (await privacy(peer(0))).json(), { joined: false, discoverable: false });
    assert.equal((await set(peer(0), true)).status, 403);
    assert.equal((await search('discoveryunit')).riders.length, 0);
    for (let i = 0; i < 23; i++) assert.equal((await join(peer(i))).status, 200);
    const identity = await ctx.profileStore.getOrCreate(peer(5));
    await ctx.profileStore.update(identity.riderId, { displayName: 'London Touring Crew' });
    const byName = await search('Touring');
    assert.equal(byName.riders[0].riderId, identity.riderId);
    assert.ok(byName.riders[0].avatarId);
    const page = await search('discoveryunit');
    assert.equal(page.riders.length, 20);
    assert.equal(page.nextCursor, null);
    assert.deepEqual(Object.keys(page.riders[0]).sort(), ['displayName', 'handle', 'riderId']);
    assert.equal((await search('discoveryunit24')).riders.length, 0);
    assert.equal((await search('discoveryunit%')).riders.length, 0);
    assert.equal((await search('@discoveryunit0')).riders[0].riderId, peer(0));
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/search?q=discoveryunit&cursor=' + peer(19))).status, 400);
  });

  it('persists hidden visibility across repeat joins and permits re-enabling without affecting the viewer', async () => {
    assert.equal((await join(peer(0))).status, 200);
    assert.deepEqual(await (await privacy(peer(0))).json(), { joined: true, discoverable: true });
    assert.equal((await search('discoveryunit0')).riders.length, 1);
    assert.deepEqual(await (await set(peer(0), false)).json(), { joined: true, discoverable: false });
    assert.equal((await search('discoveryunit0')).riders.length, 0);
    assert.deepEqual(await (await join(peer(0))).json(), { joined: true, discoverable: false });
    assert.deepEqual(await (await privacy(viewer)).json(), { joined: true, discoverable: true });
    assert.equal((await set(peer(0), 'false')).status, 400);
    assert.equal((await set(peer(0), true)).status, 200);
    assert.equal((await search('discoveryunit0')).riders.length, 1);
    await set(viewer, false);
    assert.equal((await search('discoveryunit0')).riders.length, 1);
  });

  it('omits blocked, suspended, unverified and outdated-terms accounts and validates requests', async () => {
    for (let i = 0; i < 6; i++) assert.equal((await join(peer(i))).status, 200);
    assert.equal((await postJson(ctx, viewer, '/blocks', { riderId: peer(0) })).status, 200);
    assert.equal((await postJson(ctx, peer(1), '/blocks', { riderId: viewer })).status, 200);
    await getPool().query('UPDATE users SET suspended_at = 1 WHERE id = $1', [peer(2)]);
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [peer(3)]);
    await getPool().query('UPDATE users SET terms_version = NULL WHERE id = $1', [peer(4)]);
    assert.deepEqual((await search('discoveryunit')).riders.map(r => r.riderId), [peer(5)]);
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/search?q=ab')).status, 400);
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/search?q=' + 'x'.repeat(41))).status, 400);
    assert.equal((await authenticatedFetch(ctx, peer(24), '/social/search?q=discoveryunit')).status, 403);
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [peer(24)]);
    assert.equal((await join(peer(24))).status, 403);
    assert.equal((await postJson(ctx, peer(23), '/social/discovery/join', { ageConfirmed: false, noticeVersion: 1 })).status, 400);
    assert.equal((await postJson(ctx, peer(23), '/social/discovery/join', { ageConfirmed: true, noticeVersion: 2 })).status, 400);
    assert.equal((await fetch(ctx.baseUrl() + '/social/discovery/privacy')).status, 401);
    assert.equal((await authenticatedFetch(ctx, viewer, '/social/discovery/unknown')).status, 404);
  });

  it('enforces a durable search budget', async () => {
    for (let i = 0; i < SOCIAL_RATE_POLICIES.social_search.maxEvents; i++) await search('discoveryunit');
    const limited = await authenticatedFetch(ctx, viewer, '/social/search?q=discoveryunit');
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
  });
});
