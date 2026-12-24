import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RETENTION_GRACE_MS, RETENTION_RULES, retentionReport } from '../src/retentionPolicy.ts';
import { PUSH_SUBSCRIPTION_IDLE_MS, RetentionStore } from '../src/retentionStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const HOUR = 60 * 60 * 1000;

describe('retention rules', () => {
  it('has one entry per key, and a limit wherever it measures expiry', () => {
    const keys = RETENTION_RULES.map((rule) => rule.key);
    assert.equal(new Set(keys).size, keys.length);
    for (const rule of RETENTION_RULES) {
      if (rule.measure?.kind === 'expires') assert.notEqual(rule.limitMs, null, rule.key);
    }
  });
});

describe('retention report', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  before(async () => { await ensureMigrated(); });
  beforeEach(async () => {
    await getPool().query('TRUNCATE push_subscriptions, ride_codes, ride_members, ride_removed_members, rides, retention_sweep_status CASCADE');
  });
  after(async () => { await resetDbForTests(); });

  it('counts every stored data type, and flags rows held past their limit plus the grace period', async () => {
    const now = Date.now();
    await getPool().query(
      `INSERT INTO push_subscriptions (address, rider_id, kind, created_at, updated_at) VALUES
         ('overdue', 'r1', 'expo', $1, $1), ('fresh', 'r1', 'expo', $2, $2)`,
      [now - PUSH_SUBSCRIPTION_IDLE_MS - RETENTION_GRACE_MS - HOUR, now],
    );
    await getPool().query("INSERT INTO rides (id, created_by, created_at) VALUES ('ride-1', 'r1', $1)", [now]);
    await getPool().query(
      "INSERT INTO ride_codes (code, ride_id, created_at, expires_at) VALUES ('ABC123', 'ride-1', $1, $2)",
      [now - HOUR, now - RETENTION_GRACE_MS - HOUR],
    );
    const report = await retentionReport(getPool(), now);
    const byKey = new Map(report.map((rule) => [rule.key, rule]));
    assert.equal(report.length, RETENTION_RULES.length);

    const push = byKey.get('pushSubscriptions')!;
    assert.deepEqual([push.records, push.oldestAt, push.overdue, push.limitDays, push.measuredAs],
      [2, now - PUSH_SUBSCRIPTION_IDLE_MS - RETENTION_GRACE_MS - HOUR, true, 60, 'age']);
    // An expired code still stored past the grace period is overdue.
    assert.deepEqual([byKey.get('rideCodes')!.overdue, byKey.get('rideCodes')!.measuredAs], [true, 'expires']);
    // A ride created now is well within 30 days.
    assert.equal(byKey.get('rides')!.overdue, false);
    // Data that isn't stored has no counts.
    assert.deepEqual([byKey.get('voice')!.records, byKey.get('voice')!.measuredAs, byKey.get('voice')!.overdue], [null, null, false]);
    // Kept until account deletion: counted, never overdue.
    assert.equal(byKey.get('accounts')!.limitDays, null);
    assert.equal(byKey.get('accounts')!.overdue, false);
  });

  it('ignores open safety reports when checking the 2-year limit', async () => {
    const now = Date.now();
    await getPool().query("DELETE FROM safety_reports WHERE id = 'policy-open'");
    await getPool().query(
      `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at, status)
       VALUES ('policy-open', 'a', 'b', 'abuse', '', $1, 'open')`,
      [now - 3 * 365 * 24 * HOUR],
    );
    try {
      const reports = (await retentionReport(getPool(), now)).find((rule) => rule.key === 'safetyReports')!;
      assert.equal(reports.overdue, false);
    } finally {
      await getPool().query("DELETE FROM safety_reports WHERE id = 'policy-open'");
    }
  });
});

describe('GET /admin/retention', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const ADMIN = 'rider_retentionadmin';
  before(async () => {
    await ensureMigrated();
    await getPool().query('DELETE FROM users WHERE id = $1', [ADMIN]);
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash, is_admin) VALUES ($1, 'tst_retention_admin', 'retention-admin@example.com', 'test-only', true)`,
      [ADMIN],
    );
    await getPool().query('TRUNCATE retention_sweep_status');
    ctx = startTestServer();
    await ctx.ready;
  });
  after(async () => {
    await ctx.close();
    await getPool().query('DELETE FROM users WHERE id = $1', [ADMIN]);
    await resetDbForTests();
  });

  it('shows staff the rules and the last clean-up, and refuses riders', async () => {
    const empty = await authenticatedFetch(ctx, ADMIN, '/admin/retention');
    assert.equal(empty.status, 200);
    const before = await empty.json() as { sweep: { late: boolean; lastSuccessAt: number | null } };
    // No clean-up recorded yet counts as late.
    assert.deepEqual([before.sweep.lastSuccessAt, before.sweep.late], [null, true]);

    await new RetentionStore().sweep();
    const response = await authenticatedFetch(ctx, ADMIN, '/admin/retention');
    const body = await response.json() as {
      rules: { key: string }[]; graceHours: number;
      sweep: { late: boolean; lastSuccessAt: number | null; lastCounts: Record<string, number> | null };
    };
    assert.equal(body.rules.length, RETENTION_RULES.length);
    assert.equal(body.graceHours, 2);
    assert.equal(body.sweep.late, false);
    assert.equal(typeof body.sweep.lastCounts?.directMessages, 'number');

    assert.equal((await authenticatedFetch(ctx, 'rider_not_staff', '/admin/retention')).status, 403);
  });
});
