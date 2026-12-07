import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { safetyPerformance } from '../src/safetyPerformance.ts';
import { monthBounds } from '../src/safetyRecords.ts';
import { authenticatedFetch, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ADMIN = 'rider_notes_admin';
const ANALYST = 'rider_notes_analyst';
const SUPPORT = 'rider_notes_support';
const RIDER = 'rider_notes_rider';
const SEEDED = [ADMIN, ANALYST, SUPPORT, RIDER];
const REPORTS = ['perf-1', 'perf-2', 'perf-3', 'perf-old'];

describe('rider notes and safety performance', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const cleanup = async () => {
    await getPool().query('DELETE FROM rider_staff_notes WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM decision_reviews WHERE reviewer_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM moderation_actions WHERE moderator_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM safety_reports WHERE id = ANY($1::text[])', [REPORTS]);
    await getPool().query('DELETE FROM staff_roles WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [SEEDED]);
  };
  before(async () => {
    await ensureMigrated();
    ctx = startTestServer();
    await ctx.ready;
  });
  beforeEach(async () => {
    await cleanup();
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin, terms_version)
       VALUES ($1,'nt_admin','ntadmin@example.org','x',now(),true,'2026-10-01'), ($2,'nt_analyst','ntanalyst@example.org','x',now(),false,'2026-10-01'),
        ($3,'nt_support','ntsupport@example.org','x',now(),false,'2026-10-01'), ($4,'nt_rider','ntrider@example.org','x',now(),false,'2026-10-01')`, SEEDED);
    await getPool().query(`INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'analyst', $3, 0), ($2, 'support', $3, 0)`, [ANALYST, SUPPORT, ADMIN]);
  });
  after(async () => {
    await ctx.close();
    await cleanup();
    await resetDbForTests();
  });

  it('support adds an internal note; every role that can open the rider reads it, newest first', async () => {
    assert.equal((await postJson(ctx, SUPPORT, `/admin/riders/${RIDER}/notes`, { body: '   ' })).status, 400);
    assert.equal((await postJson(ctx, SUPPORT, `/admin/riders/${RIDER}/notes`, { body: 'x'.repeat(2001) })).status, 400);
    assert.equal((await postJson(ctx, SUPPORT, '/admin/riders/rider_missing/notes', { body: 'Hello' })).status, 404);
    assert.equal((await postJson(ctx, ANALYST, `/admin/riders/${RIDER}/notes`, { body: 'Hello' })).status, 403);
    assert.equal((await postJson(ctx, RIDER, `/admin/riders/${RIDER}/notes`, { body: 'Hello' })).status, 403);

    const first = await postJson(ctx, SUPPORT, `/admin/riders/${RIDER}/notes`, { body: '  Asked about a refund by email.  ' });
    assert.equal(first.status, 201);
    const created = (await first.json() as { note: { body: string; authorId: string } }).note;
    assert.deepEqual([created.body, created.authorId], ['Asked about a refund by email.', SUPPORT]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await postJson(ctx, ADMIN, `/admin/riders/${RIDER}/notes`, { body: 'Refund issued.' })).status, 201);

    const detail = await (await authenticatedFetch(ctx, SUPPORT, `/admin/riders/${RIDER}`)).json() as { notes: { body: string }[]; canAddNote: boolean };
    assert.deepEqual(detail.notes.map((note) => note.body), ['Refund issued.', 'Asked about a refund by email.']);
    assert.equal(detail.canAddNote, true);
  });

  it('gives moderators the reported rider and reporter context with each open report', async () => {
    const now = Date.now();
    await getPool().query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at, status, resolved_at) VALUES
        ('perf-1', $2, $1, 'abuse', '', $3, 'dismissed', $3),
        ('perf-2', $2, $1, 'abuse', '', $3, 'dismissed', $3),
        ('perf-3', $2, $1, 'harassment', 'Kept messaging me', $3, 'open', NULL)`,
      [RIDER, SUPPORT, now - HOUR],
    );
    await getPool().query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at)
       VALUES ('perf-a1', $1, $2, NULL, 'suspend', 'n', $3)`, [ADMIN, RIDER, now - DAY]);
    assert.equal((await postJson(ctx, ADMIN, `/admin/riders/${RIDER}/notes`, { body: 'Context.' })).status, 201);
    const { report } = await (await authenticatedFetch(ctx, ADMIN, '/moderation/reports/perf-3')).json() as {
      report: { id: string; context: Record<string, unknown> };
    };
    assert.equal(typeof report.context.reportedRiderJoinedAt, 'number');
    assert.deepEqual({ ...report.context, reportedRiderJoinedAt: 0 }, {
      reportedRiderJoinedAt: 0, reportedRiderVerified: true, priorSuspensions: 1, staffNotes: 1, reporterReports: 3, reporterDismissed: 2,
    });
  });

  it('measures volume, time to decision and backlog, with staff names only for audit readers', async () => {
    const now = Date.now();
    await getPool().query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at, status, resolved_at) VALUES
        ('perf-1', 'a', $1, 'abuse', '', $2, 'dismissed', $3),
        ('perf-2', 'a', $1, 'abuse', '', $4, 'actioned', $5),
        ('perf-3', 'a', $1, 'spam', '', $6, 'open', NULL),
        ('perf-old', 'a', $1, 'spam', '', $7, 'dismissed', $8)`,
      [RIDER, now - 3 * DAY, now - 3 * DAY + 2 * HOUR, now - 2 * DAY, now - 2 * DAY + 10 * HOUR, now - 1 * HOUR, now - 60 * DAY, now - 59 * DAY],
    );
    await getPool().query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at) VALUES
        ('perf-a1', $1, $2, 'perf-1', 'dismiss', 'n', $3), ('perf-a2', $1, $2, 'perf-2', 'suspend', 'n', $4),
        ('perf-a3', $1, $2, NULL, 'app_switch_off', 'n', $4)`,
      [ADMIN, RIDER, now - 3 * DAY + 2 * HOUR, now - 2 * DAY + 10 * HOUR],
    );
    const result = await safetyPerformance(getPool(), 7, { withStaff: true }, now);
    // Other tests' rows may share the database: check this test's rows only where totals could mix.
    assert.ok(result.received >= 3);
    assert.ok(result.decisions >= 2);
    assert.equal(result.backlog.days.length, 7);
    assert.equal(result.backlog.days.at(-1), new Date(now).toISOString().slice(0, 10));
    assert.deepEqual(result.byStaff?.find((row) => row.riderId === ADMIN), { riderId: ADMIN, decisions: 2 });
    assert.ok(result.medianHoursToDecision !== null && result.p90HoursToDecision !== null);
    assert.ok(result.p90HoursToDecision! >= result.medianHoursToDecision!);

    const analyst = await (await authenticatedFetch(ctx, ANALYST, '/admin/safety/performance?days=30')).json() as { days: number; byStaff: unknown };
    assert.deepEqual([analyst.days, analyst.byStaff], [30, null]);
    const admin = await (await authenticatedFetch(ctx, ADMIN, '/admin/safety/performance')).json() as { days: number; byStaff: unknown[] };
    assert.equal(admin.days, 7);
    assert.ok(Array.isArray(admin.byStaff));
    assert.equal((await authenticatedFetch(ctx, RIDER, '/admin/safety/performance')).status, 403);
  });

  it('exports a month of safety records as counts, for audit readers only', async () => {
    assert.equal(monthBounds('2026-13'), null);
    assert.equal(monthBounds('3026-01'), null);
    const now = Date.now();
    const month = new Date(now).toISOString().slice(0, 7);
    await getPool().query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at, status, resolved_at) VALUES
        ('perf-1', 'a', $1, 'harassment', 'private text', $2, 'dismissed', $2)`, [RIDER, now - 1000]);
    assert.equal((await authenticatedFetch(ctx, ANALYST, `/admin/safety/records?month=${month}`)).status, 403);
    assert.equal((await authenticatedFetch(ctx, ADMIN, '/admin/safety/records?month=May')).status, 400);
    const response = await authenticatedFetch(ctx, ADMIN, `/admin/safety/records?month=${month}`);
    assert.equal(response.status, 200);
    const body = await response.json() as { month: string; rows: { section: string; item: string; value: unknown }[] };
    assert.equal(body.month, month);
    assert.ok(body.rows.some((row) => row.section === 'Rider reports received' && row.item === 'harassment' && Number(row.value) >= 1));
    assert.ok(body.rows.some((row) => row.section === 'Rider reports closed' && row.item === 'total'));
    assert.ok(!JSON.stringify(body).includes('private text'));
  });

  it('lets an admin agree or disagree with other staff decisions, once each, never their own', async () => {
    const now = Date.now();
    await getPool().query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at) VALUES
        ('perf-a1', $1, $3, NULL, 'dismiss', 'Not a breach', $4), ('perf-a2', $2, $3, NULL, 'suspend', 'Threats', $4),
        ('perf-a3', $1, $3, NULL, 'app_switch_off', 'n', $4)`, [SUPPORT, ADMIN, RIDER, now - HOUR]);
    const before = await (await authenticatedFetch(ctx, ADMIN, '/admin/decision-reviews')).json() as { sample: { actionId: string }[] };
    const ids = before.sample.map((item) => item.actionId);
    assert.ok(ids.includes('perf-a1'));
    assert.ok(!ids.includes('perf-a2'), 'never your own decision');
    assert.ok(!ids.includes('perf-a3'), 'only judgement calls');
    assert.equal((await postJson(ctx, SUPPORT, '/admin/decision-reviews', { actionId: 'perf-a1', verdict: 'agree' })).status, 403);
    assert.equal((await postJson(ctx, ADMIN, '/admin/decision-reviews', { actionId: 'perf-a1', verdict: 'disagree' })).status, 400);
    assert.equal((await postJson(ctx, ADMIN, '/admin/decision-reviews', { actionId: 'perf-a2', verdict: 'agree' })).status, 409);
    assert.equal((await postJson(ctx, ADMIN, '/admin/decision-reviews', { actionId: 'perf-a1', verdict: 'disagree', note: 'Should have been a warning.' })).status, 201);
    assert.equal((await postJson(ctx, ADMIN, '/admin/decision-reviews', { actionId: 'perf-a1', verdict: 'agree' })).status, 409);
    const after = await (await authenticatedFetch(ctx, ADMIN, '/admin/decision-reviews')).json() as {
      sample: { actionId: string }[]; reviewed: number; disagreed: number; recent: { actionId: string; verdict: string; reviewNote: string }[];
    };
    assert.ok(!after.sample.some((item) => item.actionId === 'perf-a1'));
    assert.ok(after.reviewed >= 1 && after.disagreed >= 1);
    assert.deepEqual(after.recent.find((item) => item.actionId === 'perf-a1'), { ...after.recent.find((item) => item.actionId === 'perf-a1'), verdict: 'disagree', reviewNote: 'Should have been a warning.' });
    // The review goes with the decision it reviews.
    await getPool().query("DELETE FROM moderation_actions WHERE id = 'perf-a1'");
    assert.equal((await getPool().query("SELECT 1 FROM decision_reviews WHERE action_id = 'perf-a1'")).rowCount, 0);
  });
});
