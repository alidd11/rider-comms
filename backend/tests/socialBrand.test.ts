import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool } from '../src/db.ts';
import { authenticatedFetch, postJson, startTestServer } from './httpTestUtils.ts';
import { parseBrandPost } from '../src/socialBrandStore.ts';

describe('official Social editorial', () => {
  it('accepts only allowed bundled assets and safe bounded captions', () => {
    assert.deepEqual(parseBrandPost({ caption: ' A ride update ', asset: null, published: true }), { caption: 'A ride update', asset: null, published: true });
    assert.equal(parseBrandPost({ caption: 'A ride', asset: 'https://example.com/image', published: true }), null);
    assert.equal(parseBrandPost({ caption: 'x'.repeat(1001), asset: null, published: true }), null);
    assert.equal(parseBrandPost({ caption: 'hello', asset: null, published: 'true' }), null);
  });
});

describe('official Social page API', { skip: !process.env.DATABASE_URL }, () => {
  const admin = 'rider_brand_admin', team = 'rider_brand_team', rider = 'rider_brand_reader', mod = 'rider_brand_mod';
  const ids = [admin, team, rider, mod];
  const ctx = startTestServer({ socialOpenBetaEnabled: true });
  async function cleanup() {
    await getPool().query('DELETE FROM social_brand_posts');
    await getPool().query('DELETE FROM social_brand_profile');
    await getPool().query('DELETE FROM moderation_actions WHERE moderator_id = ANY($1::text[]) OR target_rider_id = ANY($1::text[])', [ids]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
  }
  before(async () => {
    await ctx.ready; await ensureMigrated(); await cleanup();
    for (const id of ids) await getPool().query('INSERT INTO users (id, username, password_hash, email_verified_at, is_admin) VALUES ($1, $1, $2, now(), $3)', [id, 'test-only', id === admin]);
    await getPool().query("INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'social_media', $3, 1), ($2, 'moderator', $3, 1)", [team, mod, admin]);
  });
  after(async () => { await cleanup(); await ctx.close(); });

  it('restricts editorial writes, preserves draft privacy, records changes and prevents lost edits', async () => {
    const path = '/admin/social/brand';
    assert.equal((await authenticatedFetch(ctx, admin, path)).status, 200);
    assert.equal((await authenticatedFetch(ctx, team, path)).status, 200);
    assert.equal((await authenticatedFetch(ctx, rider, path)).status, 403);
    assert.equal((await authenticatedFetch(ctx, mod, path)).status, 403);
    assert.equal((await authenticatedFetch(ctx, team, '/admin/staff')).status, 403);
    assert.equal((await authenticatedFetch(ctx, team, '/admin/riders')).status, 403);
    assert.equal((await postJson(ctx, team, path + '/profile', { bio: 'Official rides', revision: 0, note: 'Update bio' })).status, 200);
    assert.equal((await postJson(ctx, team, path + '/profile', { bio: 'Stale edit', revision: 0, note: 'Stale' })).status, 409);
    const draft = { caption: 'Weekend editorial', asset: 'brand-coast', published: false, note: 'Draft' };
    assert.equal((await postJson(ctx, rider, path + '/posts', draft)).status, 403);
    assert.equal((await postJson(ctx, mod, path + '/posts', draft)).status, 403);
    const response = await postJson(ctx, team, path + '/posts', draft);
    assert.equal(response.status, 201);
    const { post } = await response.json() as { post: { id: string; revision: number } };
    const read = async () => (await (await authenticatedFetch(ctx, rider, '/social/brand')).json()) as { bio: string; posts: { id: string }[] };
    assert.deepEqual(await read(), { bio: 'Official rides', posts: [] });
    assert.equal((await postJson(ctx, admin, path + '/posts/' + post.id, { ...draft, published: true, revision: post.revision, note: 'Publish' })).status, 200);
    assert.equal((await read()).posts[0].id, post.id);
    assert.equal((await postJson(ctx, team, path + '/posts/' + post.id, { ...draft, revision: post.revision, note: 'Stale edit' })).status, 409);
    assert.equal((await postJson(ctx, team, path + '/posts/' + post.id, { ...draft, revision: post.revision + 1, note: 'Unpublish' })).status, 200);
    assert.deepEqual((await read()).posts, []);
    const audit = await getPool().query("SELECT count(*)::int AS n FROM moderation_actions WHERE action = 'social_brand_change' AND moderator_id = ANY($1::text[])", [ids]);
    assert.equal(audit.rows[0].n, 4);
    await getPool().query('DELETE FROM staff_roles WHERE rider_id = $1', [team]);
    assert.equal((await authenticatedFetch(ctx, team, path)).status, 403);
  });
});
