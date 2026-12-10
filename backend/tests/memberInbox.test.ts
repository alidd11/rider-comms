import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { sessionTokenHash } from '../src/authStore.ts';
import { MEMBER_INBOX_RETENTION_MS, MemberInboxStore, parseMemberInboxItem } from '../src/memberInbox.ts';
import { RetentionStore } from '../src/retentionStore.ts';
import { authenticatedFetch, postJson, startTestServer } from './httpTestUtils.ts';

it('validates finite publication windows and plain text boundaries', () => {
  const now = Date.now();
  const good = { title: ' Update ', body: ' Something new ', kind: 'offer', endsAt: now + 100 };
  assert.deepEqual(parseMemberInboxItem(good, now), { title: 'Update', body: 'Something new', kind: 'offer', startsAt: now, endsAt: now + 100 });
  for (const invalid of [
    { title: '' }, { title: 'a'.repeat(61) }, { body: '' }, { body: 'a'.repeat(241) },
    { kind: 'alert' }, { startsAt: 'now' }, { startsAt: -1 }, { endsAt: now - 1 },
    { endsAt: now + MEMBER_INBOX_RETENTION_MS + 1 },
  ]) assert.ok('error' in parseMemberInboxItem({ ...good, ...invalid }, now));
});

it('keeps inbox receipts actor-scoped and expiring, and audits staff writes transactionally', { skip: !process.env.DATABASE_URL }, async (t) => {
  await ensureMigrated();
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO users (id, username, password_hash)
    VALUES ($1, $1, 'unusable-fixture'), ($2, $2, 'unusable-fixture') RETURNING id`, [randomUUID(), randomUUID()]);
  const [staff, rider] = rows.map(row => row.id);
  t.after(async () => { await pool.query('DELETE FROM users WHERE id = ANY($1)', [[staff, rider]]); await resetDbForTests(); });
  const now = Date.now();
  const store = new MemberInboxStore();
  const publish = (kind: 'update' | 'offer') => store.publish({ title: 'Fixture', body: 'Test content', kind, startsAt: now - 1, endsAt: now + 100 }, staff, 'fixture audit note', now);
  const update = await publish('update');
  const offer = await publish('offer');
  assert.deepEqual((await store.list(rider, now)).items.map(row => row.id), [update.id]);
  assert.equal(await store.read(rider, offer.id, now), null);
  assert.deepEqual(await store.preferences(rider, true), { offersEnabled: true });
  assert.equal((await store.list(staff, now)).offersEnabled, false);
  assert.deepEqual(await store.read(rider, offer.id, now), { readAt: now });
  assert.deepEqual(await store.read(rider, offer.id, now + 1), { readAt: now });
  assert.equal((await store.list(rider, now + 1)).items.find(row => row.id === offer.id)?.readAt, now);
  assert.equal((await store.list(staff, now)).items[0]?.readAt, null);
  assert.equal((await store.staffList()).length, 2);
  assert.equal((await store.end(update.id, staff, 'fixture end note', now + 2))?.endedAt, now + 2);
  assert.equal(await store.end(update.id, staff, 'no duplicate', now + 3), null);
  assert.equal(await store.read(rider, update.id, now + 3), null);
  assert.equal(await store.read(rider, offer.id, now + 101), null);
  const audit = await pool.query('SELECT action, content_ref, note FROM moderation_actions WHERE moderator_id = $1', [staff]);
  assert.equal(audit.rows.length, 3);
  assert.ok(audit.rows.every(row => [update.id, offer.id].includes(row.content_ref)));
  assert.doesNotMatch(JSON.stringify(await store.list(rider, now + 1)), /fixture audit note/);
  assert.equal((await new RetentionStore().sweep(now + MEMBER_INBOX_RETENTION_MS + 101)).memberInboxItems, 2);
  assert.equal((await pool.query('SELECT 1 FROM member_inbox_reads WHERE rider_id = $1', [rider])).rows.length, 0);
});

it('requires a rider session for the inbox and notification permissions plus reauth for staff writes', { skip: !process.env.DATABASE_URL }, async (t) => {
  await ensureMigrated();
  const pool = getPool();
  const admin = 'rider_member_inbox_fixture_admin';
  const rider = 'rider_member_inbox_fixture_rider';
  const mod = 'rider_member_inbox_fixture_moderator';
  const ids = [admin, rider, mod];
  await pool.query(`INSERT INTO users (id, username, password_hash, is_admin)
    SELECT id, id, 'fixture', id = $1 FROM unnest($2::text[]) id`, [admin, ids]);
  await pool.query(`INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'moderator', $2, 0)`, [mod, admin]);
  const ctx = startTestServer();
  const created: string[] = [];
  t.after(async () => {
    await ctx.close();
    await pool.query('DELETE FROM member_inbox_items WHERE id = ANY($1::uuid[])', [created]);
    await pool.query('DELETE FROM moderation_actions WHERE moderator_id = ANY($1)', [ids]);
    await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    await resetDbForTests();
  });
  await ctx.ready;
  assert.equal((await fetch(`${ctx.baseUrl()}/inbox`)).status, 401);
  assert.equal((await authenticatedFetch(ctx, rider, '/admin/member-inbox')).status, 403);
  assert.equal((await authenticatedFetch(ctx, mod, '/admin/member-inbox')).status, 403);
  assert.equal((await postJson(ctx, admin, '/admin/member-inbox', {})).status, 400);
  const offer = { title: 'Fixture offer', body: 'Not sent outside the inbox', kind: 'offer', endsAt: Date.now() + 60_000, note: 'private test reason' };
  const notRecentlyAuthenticated = randomUUID();
  await pool.query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')`,
    [randomUUID(), sessionTokenHash(notRecentlyAuthenticated), admin]);
  const denied = await fetch(`${ctx.baseUrl()}/admin/member-inbox`, {
    method: 'POST', headers: { Authorization: `Bearer ${notRecentlyAuthenticated}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(offer),
  });
  assert.equal(denied.status, 403);
  assert.equal((await postJson(ctx, admin, '/admin/member-inbox', { ...offer, kind: 'other' })).status, 400);
  const publish = await postJson(ctx, admin, '/admin/member-inbox', offer);
  assert.equal(publish.status, 201);
  const { item } = await publish.json();
  created.push(item.id);
  const offers = (offersEnabled: unknown) => authenticatedFetch(ctx, rider, '/inbox/preferences', { method: 'PATCH', body: JSON.stringify({ offersEnabled }) });
  const inbox = () => authenticatedFetch(ctx, rider, '/inbox');
  const list = await inbox();
  assert.equal(list.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await list.json(), { items: [], offersEnabled: false });
  assert.equal((await offers('true')).status, 400);
  assert.deepEqual(await (await offers(true)).json(), { offersEnabled: true });
  assert.equal((await (await inbox()).json()).items[0].id, item.id);
  assert.doesNotMatch(await (await inbox()).text(), /private test reason|fixture_admin/);
  assert.equal((await postJson(ctx, rider, '/inbox/not-a-uuid/read', {})).status, 404);
  assert.equal((await postJson(ctx, rider, `/inbox/${item.id}/read`, {})).status, 200);
  assert.equal((await postJson(ctx, admin, `/admin/member-inbox/${item.id}/end`, { note: 'Fixture end' })).status, 200);
  assert.equal((await postJson(ctx, rider, `/inbox/${item.id}/read`, {})).status, 404);
});
