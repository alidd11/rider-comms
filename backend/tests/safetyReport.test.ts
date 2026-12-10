import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { NOT_RECORDED, reportPeriod, safetyReport } from '../src/safetyReport.ts';
import type { SafetyReportRow } from '../src/safetyReport.ts';
import { SYSTEM_ACTOR } from '../src/moderationStore.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const HOUR = 3_600_000;
// A window long before any other test data, so the counts are only ours.
const START = Date.UTC(2001, 0, 1);
const END = Date.UTC(2001, 6, 1);
const T = START + 10 * 24 * HOUR;
const ADMIN = 'rider_sr_admin';
const ANALYST = 'rider_sr_analyst';
const SUPPORT = 'rider_sr_support';
const RIDER = 'rider_sr_rider';
const SEEDED = [ADMIN, ANALYST, SUPPORT, RIDER];
const REPORTS = ['sr-1', 'sr-2', 'sr-3', 'sr-4', 'sr-outside'];
const POST = randomUUID();
const APPEAL = randomUUID();

const value = (rows: SafetyReportRow[], item: string) => {
  const row = rows.find((candidate) => candidate.item === item);
  assert.ok(row, `missing row: ${item}`);
  return row.value;
};

describe('trust and safety report', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const cleanup = async () => {
    await getPool().query('DELETE FROM company_cases WHERE id = $1', [APPEAL]);
    await getPool().query('DELETE FROM moderation_actions WHERE moderator_id = ANY($1::text[]) OR (moderator_id = $2 AND target_rider_id = $3)', [SEEDED, SYSTEM_ACTOR, RIDER]);
    await getPool().query('DELETE FROM safety_reports WHERE id = ANY($1::text[])', [REPORTS]);
    await getPool().query('DELETE FROM staff_roles WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [SEEDED]);
  };
  before(async () => {
    await ensureMigrated();
    await cleanup();
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin, terms_version)
       VALUES ($1,'sr_admin','sradmin@example.org','x',now(),true,'2026-10-01'), ($2,'sr_analyst','sranalyst@example.org','x',now(),false,'2026-10-01'),
        ($3,'sr_support','srsupport@example.org','x',now(),false,'2026-10-01'), ($4,'sr_rider','srrider@example.org','x',now(),false,'2026-10-01')`, SEEDED);
    await getPool().query(`INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'analyst', $3, 0), ($2, 'support', $3, 0)`, [ANALYST, SUPPORT, ADMIN]);
    const report = (id: string, reason: string, at: number, status: string, resolvedAfter: number | null, postId: string | null = null) => getPool().query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at, status, resolved_at, resolved_by, source_post_id)
       VALUES ($1, $2, $3, $4, '', $5, $6, $7, $8, $9)`,
      [id, SUPPORT, RIDER, reason, at, status, resolvedAfter === null ? null : at + resolvedAfter, resolvedAfter === null ? null : ADMIN, postId]);
    await report('sr-1', 'harassment', T, 'actioned', 2 * HOUR);
    await report('sr-2', 'spam', T, 'actioned', 4 * HOUR, POST);
    await report('sr-3', 'sexual', T, 'dismissed', 10 * HOUR);
    await report('sr-4', 'other', T, 'open', null);
    await report('sr-outside', 'harassment', END + HOUR, 'open', null);
    const action = (moderator: string, reportId: string | null, name: string, at = T + HOUR) => getPool().query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at)
       VALUES ($1, $2, $3, $4, $5, 'Seeded for the safety report', $6)`, [randomUUID(), moderator, RIDER, reportId, name, at]);
    await action(ADMIN, 'sr-1', 'suspend');
    await action(ADMIN, null, 'suspend');
    await action(ADMIN, null, 'unsuspend');
    await action(SYSTEM_ACTOR, null, 'unsuspend');
    await action(ADMIN, null, 'social_post_remove');
    await action(ADMIN, null, 'social_post_remove');
    await action(ADMIN, null, 'hazard_remove');
    await action(ADMIN, null, 'scenic_route_remove');
    await action(ADMIN, null, 'suspend', END + HOUR);
    await getPool().query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, report_id, action, note, created_at)
       VALUES ($1, $2, $2, NULL, 'push_broadcast', '[No second admin available] Seasonal safety', $3)`, [randomUUID(), ADMIN, T + HOUR]);
    await getPool().query(
      `INSERT INTO company_cases (id, kind, title, description, subject_rider_id, created_by, created_at, updated_at)
       VALUES ($1, 'appeal', 'Suspension appeal', '', $2, $3, $4, $4)`, [APPEAL, RIDER, SUPPORT, T]);
    await getPool().query(
      `INSERT INTO company_case_events (id, case_id, actor_id, event, note, from_value, to_value, created_at)
       VALUES ($1, $2, $3, 'status', 'Upheld after review', 'open', 'resolved', $4)`, [randomUUID(), APPEAL, ADMIN, T + 24 * HOUR]);
    ctx = startTestServer();
    await ctx.ready;
  });
  after(async () => {
    await ctx.close();
    await cleanup();
    await resetDbForTests();
  });

  it('counts notices by DSA category, decisions and their timing, own-initiative actions and appeals', async () => {
    const rows = await safetyReport(getPool(), START, END);
    assert.equal(value(rows, 'Notices received'), 4);
    assert.equal(value(rows, 'Reports about a rider'), 3);
    assert.equal(value(rows, 'Reports about a Social post'), 1);
    assert.equal(value(rows, 'Category: Cyber violence'), 1);
    assert.equal(value(rows, 'Category: Other violation of the terms and conditions'), 3);
    assert.equal(rows.find((row) => row.item === 'Category: Cyber violence')?.code, 'STATEMENT_CATEGORY_CYBER_VIOLENCE');

    assert.equal(value(rows, 'Reports decided'), 3);
    assert.equal(value(rows, 'Rider reports: account suspended'), 1);
    assert.equal(value(rows, 'Social post reports: post removed'), 1);
    assert.equal(value(rows, 'No action needed'), 1);
    // Median of 2, 4 and 10 hours; the 90th percentile interpolates between 4 and 10.
    assert.equal(value(rows, 'Median time to decide (hours)'), 4);
    assert.equal(value(rows, '90% decided within (hours)'), 8.8);
    assert.equal(value(rows, 'Decided without automation'), 3);

    assert.equal(value(rows, 'Social posts removed without a report'), 1);
    assert.equal(value(rows, 'Hazard reports removed or expired early'), 1);
    assert.equal(value(rows, 'Scenic routes removed'), 1);
    assert.equal(value(rows, 'Suspensions after a report'), 1);
    assert.equal(value(rows, 'Suspensions on staff’s own initiative'), 1);
    // A timed suspension ending on its own isn't a staff decision.
    assert.equal(value(rows, 'Suspensions lifted early by staff'), 1);

    assert.equal(value(rows, 'Appeals opened'), 1);
    assert.equal(value(rows, 'Appeals closed'), 1);
    assert.equal(value(rows, 'Median time to close an appeal (hours)'), 24);
    // What the Hub doesn't record says so rather than claiming zero.
    assert.equal(value(rows, 'Orders to act against illegal content'), NOT_RECORDED);
    assert.equal(value(rows, 'From trusted flaggers'), NOT_RECORDED);
    assert.ok(Number(value(rows, 'People who can make moderation decisions (now)')) >= 1);
    // A push that needed a second admin but ran alone is counted, so it's visible later.
    assert.equal(value(rows, 'Deletions and pushes to everyone without a second admin'), 1);
  });

  it('reports an empty period as zeros and not-recorded timings', async () => {
    const rows = await safetyReport(getPool(), Date.UTC(2000, 0, 1), Date.UTC(2000, 6, 1));
    assert.equal(value(rows, 'Notices received'), 0);
    assert.equal(value(rows, 'Median time to decide (hours)'), NOT_RECORDED);
    assert.equal(value(rows, 'Median time to close an appeal (hours)'), NOT_RECORDED);
  });

  it('accepts DSA half-years and months, and refuses future or malformed periods', () => {
    const now = Date.UTC(2026, 11, 8);
    assert.deepEqual(reportPeriod('2026-H2', now), { start: Date.UTC(2026, 6, 1), end: Date.UTC(2027, 0, 1) });
    assert.deepEqual(reportPeriod('2026-H1', now), { start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 6, 1) });
    assert.deepEqual(reportPeriod('2026-11', now), { start: Date.UTC(2026, 10, 1), end: Date.UTC(2026, 11, 1) });
    assert.equal(reportPeriod('2027-H1', now), null);
    assert.equal(reportPeriod('2026-H3', now), null);
    assert.equal(reportPeriod('2020-H1', now), null);
    assert.equal(reportPeriod('last half', now), null);
  });

  it('is open to staff who can read the audit log, never to analysts or riders', async () => {
    const current = `${new Date().getUTCFullYear()}-H${new Date().getUTCMonth() < 6 ? 1 : 2}`;
    assert.equal((await authenticatedFetch(ctx, ANALYST, `/admin/safety/report?period=${current}`)).status, 403);
    assert.equal((await authenticatedFetch(ctx, RIDER, `/admin/safety/report?period=${current}`)).status, 403);
    assert.equal((await authenticatedFetch(ctx, ADMIN, '/admin/safety/report?period=soon')).status, 400);
    const response = await authenticatedFetch(ctx, SUPPORT, `/admin/safety/report?period=${current}`);
    assert.equal(response.status, 200);
    const body = await response.json() as { period: string; start: number; end: number; rows: SafetyReportRow[] };
    assert.equal(body.period, current);
    assert.ok(body.end > body.start);
    assert.ok(body.rows.some((row) => row.code === 'SOURCE_ARTICLE_16'));
  });
});
