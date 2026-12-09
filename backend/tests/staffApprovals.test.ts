import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { authenticatedFetch, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { PushNotifier } from '../src/pushNotifier.ts';
import { PushStore } from '../src/pushStore.ts';
import { APPROVAL_TTL_MS, approvalsStore } from '../src/approvalsStore.ts';
import type { Approval } from '../src/approvalsStore.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const ASKER = 'rider_ap_asker';
const SECOND = 'rider_ap_second';
const MOD = 'rider_ap_mod';
const RIDER = 'rider_ap_rider';
const SEEDED = [ASKER, SECOND, MOD, RIDER];
const MESSAGE = { title: 'Winter riding', body: 'Roads are icy this week.' };

describe('second admin approval', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const sent: string[] = [];
  const cleanup = async () => {
    await getPool().query('DELETE FROM staff_approvals WHERE requested_by = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM push_broadcasts WHERE sent_by = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM push_subscriptions WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM moderation_actions WHERE moderator_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM staff_roles WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [SEEDED]);
  };
  before(async () => {
    await ensureMigrated();
    const store = new PushStore();
    const notifier = new PushNotifier({
      store,
      getProfile: async () => ({}),
      fetchImpl: async (_url, init) => {
        const payload = JSON.parse(String(init?.body ?? '[]')) as { to: string }[];
        for (const item of payload) sent.push(item.to);
        return new Response(JSON.stringify({ data: payload.map(() => ({ status: 'ok' })) }), { status: 200 });
      },
    });
    ctx = startTestServer({ pushStore: store, pushNotifier: notifier });
    await ctx.ready;
  });
  beforeEach(async () => {
    sent.length = 0;
    await cleanup();
    // Only these two admins exist, so every request here needs the other one.
    await getPool().query('UPDATE users SET is_admin = false WHERE is_admin AND id <> ALL($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM push_subscriptions WHERE rider_id <> ALL($1::text[])', [SEEDED]);
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin)
       VALUES ($1,'ap_asker','apasker@example.org','x',now(),true), ($2,'ap_second','apsecond@example.org','x',now(),true),
        ($3,'ap_mod','apmod@example.org','x',now(),false), ($4,'ap_rider','aprider@example.org','x',now(),false)`, SEEDED);
    await getPool().query(`INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'moderator', $2, 0)`, [MOD, ASKER]);
    await getPool().query(
      `INSERT INTO push_subscriptions (rider_id, kind, address, p256dh, auth, created_at, updated_at) VALUES ($1, 'expo', 'ExponentPushToken[ap]', NULL, NULL, 0, 0)`,
      [RIDER]);
  });
  after(async () => {
    await ctx.close();
    await cleanup();
    await resetDbForTests();
  });

  const settled = async () => {
    for (let i = 0; i < 50; i += 1) {
      const { rows } = await getPool().query("SELECT 1 FROM push_broadcasts WHERE status = 'sending' AND sent_by = ANY($1::text[])", [SEEDED]);
      if (!rows.length) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const list = async (as = SECOND) => (await (await authenticatedFetch(ctx, as, '/admin/approvals')).json() as { items: Approval[] }).items;

  it('waits for a second admin before deleting an account, and records both of them', async () => {
    const asked = await postJson(ctx, ASKER, `/admin/riders/${RIDER}/delete`, { note: 'Rider asked by email', confirmUsername: 'ap_rider' });
    assert.equal(asked.status, 202);
    const { approval } = await asked.json() as { approval: Approval };
    assert.deepEqual([approval.kind, approval.status, approval.summary, approval.requestedBy], ['account_delete', 'pending', 'Delete @ap_rider’s account', ASKER]);
    // Nothing has happened yet, and a second request for the same rider waits on the first.
    assert.equal((await getPool().query('SELECT 1 FROM users WHERE id = $1', [RIDER])).rowCount, 1);
    assert.equal((await postJson(ctx, SECOND, `/admin/riders/${RIDER}/delete`, { note: 'Again', confirmUsername: 'ap_rider' })).status, 409);

    assert.equal((await authenticatedFetch(ctx, MOD, '/admin/approvals')).status, 403);
    const own = await postJson(ctx, ASKER, `/admin/approvals/${approval.id}/approve`, { note: 'Mine' });
    assert.deepEqual([own.status, await own.json()], [409, { error: 'own_request' }]);
    assert.equal((await postJson(ctx, SECOND, `/admin/approvals/${approval.id}/approve`, {})).status, 400);

    const approved = await postJson(ctx, SECOND, `/admin/approvals/${approval.id}/approve`, { note: 'Checked the email' });
    assert.equal(approved.status, 200);
    assert.equal((await getPool().query('SELECT 1 FROM users WHERE id = $1', [RIDER])).rowCount, 0);
    const { rows } = await getPool().query("SELECT moderator_id, note FROM moderation_actions WHERE action = 'account_delete' AND target_rider_id = $1", [RIDER]);
    assert.deepEqual(rows, [{ moderator_id: ASKER, note: `Rider asked by email · Approved by ${SECOND}: Checked the email` }]);
    const [record] = (await list()).filter((item) => item.id === approval.id);
    assert.deepEqual([record.status, record.decidedBy, record.decisionNote], ['approved', SECOND, 'Checked the email']);
    // It can't run twice.
    assert.equal((await postJson(ctx, SECOND, `/admin/approvals/${approval.id}/approve`, { note: 'Again' })).status, 409);
  });

  it('sends a push to every rider only once a second admin approves it', async () => {
    const asked = await postJson(ctx, ASKER, '/admin/broadcasts', { ...MESSAGE, note: 'Seasonal safety' });
    assert.equal(asked.status, 202);
    const { approval } = await asked.json() as { approval: Approval };
    assert.equal(approval.summary, 'Push to every rider: “Winter riding”');
    await settled();
    assert.deepEqual(sent, []);
    // A test send to yourself never waits.
    assert.equal((await postJson(ctx, ASKER, '/admin/broadcasts', { ...MESSAGE, test: true })).status, 202);
    await settled();

    sent.length = 0;
    const approved = await postJson(ctx, SECOND, `/admin/approvals/${approval.id}/approve`, { note: 'Wording is fine' });
    assert.equal(approved.status, 200);
    await settled();
    assert.deepEqual(sent, ['ExponentPushToken[ap]']);
    const audit = await getPool().query("SELECT moderator_id, note FROM moderation_actions WHERE action = 'push_broadcast' AND moderator_id = $1", [ASKER]);
    assert.deepEqual(audit.rows, [{ moderator_id: ASKER, note: `Seasonal safety · Approved by ${SECOND}: Wording is fine` }]);
  });

  it('lets the second admin refuse, and the asker withdraw, without anything happening', async () => {
    const first = (await (await postJson(ctx, ASKER, '/admin/broadcasts', { ...MESSAGE, note: 'One' })).json() as { approval: Approval }).approval;
    const rejected = await postJson(ctx, SECOND, `/admin/approvals/${first.id}/reject`, { note: 'Not this week' });
    assert.equal(rejected.status, 200);
    assert.equal((await rejected.json() as { approval: Approval }).approval.status, 'rejected');

    const second = (await (await postJson(ctx, ASKER, '/admin/broadcasts', { ...MESSAGE, note: 'Two' })).json() as { approval: Approval }).approval;
    assert.equal((await postJson(ctx, SECOND, `/admin/approvals/${second.id}/cancel`, {})).status, 404);
    const withdrawn = await postJson(ctx, ASKER, `/admin/approvals/${second.id}/cancel`, {});
    assert.equal(withdrawn.status, 200);
    assert.equal((await withdrawn.json() as { approval: Approval }).approval.status, 'cancelled');
    assert.equal((await postJson(ctx, ASKER, `/admin/approvals/${second.id}/cancel`, {})).status, 409);
    await settled();
    assert.deepEqual(sent, []);
    assert.equal((await getPool().query("SELECT 1 FROM moderation_actions WHERE action = 'push_broadcast' AND moderator_id = $1", [ASKER])).rowCount, 0);
  });

  it('lets a request lapse after a day, and a fresh deletion request replace a lapsed one', async () => {
    const asked = await approvalsStore.request({ kind: 'account_delete', payload: { riderId: RIDER }, summary: 'Delete', targetRiderId: RIDER,
      requestedBy: ASKER, note: 'Old' }, 1_000);
    assert.ok(asked.ok);
    const later = 1_000 + APPROVAL_TTL_MS + 1;
    assert.deepEqual(await approvalsStore.decide(asked.approval.id, SECOND, 'approved', 'Too late', later), { ok: false, error: 'expired' });
    const again = await approvalsStore.request({ kind: 'account_delete', payload: { riderId: RIDER }, summary: 'Delete', targetRiderId: RIDER,
      requestedBy: ASKER, note: 'Again' }, later);
    assert.ok(again.ok);
    const statuses = (await approvalsStore.list(later)).filter((item) => item.targetRiderId === RIDER).map((item) => item.status).sort();
    assert.deepEqual(statuses, ['cancelled', 'pending']);
  });

  it('records an approved deletion that could no longer be carried out', async () => {
    const asked = (await (await postJson(ctx, ASKER, `/admin/riders/${RIDER}/delete`, { note: 'Asked', confirmUsername: 'ap_rider' })).json() as { approval: Approval }).approval;
    // The rider became staff in the meantime; staff accounts lose their role first.
    await getPool().query(`INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'support', $2, 0)`, [RIDER, ASKER]);
    const approved = await postJson(ctx, SECOND, `/admin/approvals/${asked.id}/approve`, { note: 'Go ahead' });
    assert.deepEqual([approved.status, await approved.json()], [409, { error: 'is_staff' }]);
    const [record] = (await list()).filter((item) => item.id === asked.id);
    assert.equal(record.status, 'failed');
    assert.match(record.decisionNote ?? '', /Not carried out: is_staff/);
    assert.equal((await getPool().query('SELECT 1 FROM users WHERE id = $1', [RIDER])).rowCount, 1);
  });

  it('passes on database errors other than a duplicate request', async () => {
    await assert.rejects(approvalsStore.request({ kind: 'not_a_kind' as never, payload: {}, summary: 'x', requestedBy: ASKER, note: 'x' }));
  });

  it('refuses unknown requests and unknown steps', async () => {
    assert.equal((await postJson(ctx, SECOND, `/admin/approvals/${randomUUID()}/approve`, { note: 'x' })).status, 404);
    assert.equal((await postJson(ctx, SECOND, '/admin/approvals/not-an-id/approve', { note: 'x' })).status, 404);
    assert.equal((await postJson(ctx, SECOND, `/admin/approvals/${randomUUID()}/redo`, { note: 'x' })).status, 404);
    assert.equal((await postJson(ctx, SECOND, `/admin/approvals/${randomUUID()}/cancel`, {})).status, 404);
  });
});
