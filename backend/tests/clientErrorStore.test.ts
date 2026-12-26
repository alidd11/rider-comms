import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ClientErrorStore,
  MAX_CLIENT_ERROR_GROUPS,
  clientErrorFingerprint,
  epochDay,
  parseClientErrorWindow,
} from '../src/clientErrorStore.ts';
import type { ClientErrorReport } from '../src/clientErrors.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 2, 12);

function report(overrides: Partial<ClientErrorReport> = {}): ClientErrorReport {
  return { platform: 'ios', message: 'TypeError: x is undefined', stack: 'at Map', fatal: false, appVersion: '1.0.0', context: 'render', ...overrides };
}

describe('client error windows and fingerprints', () => {
  it('accepts 1, 7 and 30 days and defaults to 7', () => {
    assert.equal(parseClientErrorWindow(null), 7);
    assert.equal(parseClientErrorWindow('1'), 1);
    assert.equal(parseClientErrorWindow('30'), 30);
    assert.equal(parseClientErrorWindow('14'), null);
    assert.equal(parseClientErrorWindow('abc'), null);
  });

  it('groups by platform, version, context and message only', () => {
    const base = clientErrorFingerprint(report());
    assert.equal(base, clientErrorFingerprint(report({ stack: 'other', fatal: true })));
    assert.notEqual(base, clientErrorFingerprint(report({ appVersion: '1.0.1' })));
    assert.notEqual(base, clientErrorFingerprint(report({ platform: 'android' })));
    assert.match(base, /^[0-9a-f]{64}$/);
  });
});

describe('ClientErrorStore', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed crash report tests' }, () => {
  before(async () => { await ensureMigrated(); });
  beforeEach(async () => { await getPool().query('TRUNCATE client_error_groups, client_error_daily'); });
  after(async () => { await resetDbForTests(); });

  it('counts repeats of one crash in one group, by day, and keeps the latest stack', async () => {
    const store = new ClientErrorStore();
    await store.record(report({ fatal: true }), NOW - 2 * DAY);
    await store.record(report({ stack: '' }), NOW - DAY);
    await store.record(report({ stack: 'at Newer' }), NOW);
    await store.record(report({ platform: 'web', message: 'ReferenceError: y' }), NOW);

    const week = await store.summary(7, NOW);
    assert.equal(week.totals.reports, 4);
    assert.equal(week.totals.fatal, 1);
    assert.deepEqual(week.totals.byPlatform, { ios: { reports: 3, fatal: 1 }, android: { reports: 0, fatal: 0 }, web: { reports: 1, fatal: 0 } });
    assert.equal(week.groups.length, 2);
    const [top] = week.groups;
    assert.equal(top!.reports, 3);
    assert.equal(top!.fatal, 1);
    assert.equal(top!.sampleStack, 'at Newer');
    assert.equal(top!.firstSeen, NOW - 2 * DAY);
    assert.equal(top!.lastSeen, NOW);
    assert.equal(week.groupsFull, false);

    // Today only.
    const today = await store.summary(1, NOW);
    assert.equal(today.totals.reports, 2);
    assert.equal(today.groups.find((g) => g.platform === 'ios')!.reports, 1);
    const days = await getPool().query<{ day: number }>('SELECT DISTINCT day FROM client_error_daily ORDER BY day');
    assert.deepEqual(days.rows.map((r) => r.day), [epochDay(NOW - 2 * DAY), epochDay(NOW - DAY), epochDay(NOW)]);
  });

  it('counts delayed reports without moving the latest observation or stack backwards', async () => {
    const store = new ClientErrorStore();
    await store.record(report({ stack: 'at Latest' }), NOW);
    await store.record(report({ stack: 'at Earlier', fatal: true }), NOW - DAY);
    const summary = await store.summary(7, NOW);
    assert.equal(summary.totals.reports, 2);
    assert.equal(summary.totals.fatal, 1);
    assert.equal(summary.groups[0]!.firstSeen, NOW - DAY);
    assert.equal(summary.groups[0]!.lastSeen, NOW);
    assert.equal(summary.groups[0]!.sampleStack, 'at Latest');
  });

  it('stops storing new kinds of crash past the cap but keeps counting known ones', async () => {
    const store = new ClientErrorStore();
    await store.record(report(), NOW);
    // Fill the rest of the cap directly; recording thousands one by one is slow.
    await getPool().query(
      `INSERT INTO client_error_groups (fingerprint, platform, app_version, context, message, sample_stack, first_seen, last_seen)
       SELECT md5(i::text) || md5((i + 1)::text), 'web', '', '', 'filler ' || i, '', $1, $1 FROM generate_series(1, $2) AS i`,
      [NOW, MAX_CLIENT_ERROR_GROUPS - 1],
    );
    assert.equal(await store.record(report({ message: 'brand new' }), NOW), false);
    assert.equal(await store.record(report(), NOW), true);
    const summary = await store.summary(1, NOW);
    assert.equal(summary.groupsFull, true);
    assert.equal(summary.groups[0]!.reports, 2);
    assert.equal(summary.groups.some((g) => g.message === 'brand new'), false);
  });

  it('enforces the group cap even for concurrent distinct first reports', async () => {
    const store = new ClientErrorStore();
    await getPool().query(
      `INSERT INTO client_error_groups (fingerprint, platform, app_version, context, message, sample_stack, first_seen, last_seen)
       SELECT md5(i::text) || md5((i + 1)::text), 'web', '', '', 'filler ' || i, '', $1, $1
       FROM generate_series(1, $2) AS i`,
      [NOW, MAX_CLIENT_ERROR_GROUPS - 1],
    );
    const candidates = Array.from({ length: 8 }, (_, i) => report({ message: `new kind ${i}` }));
    const accepted = await Promise.all(candidates.map((candidate) => store.record(candidate, NOW)));
    assert.equal(accepted.filter(Boolean).length, 1);
    const count = await getPool().query<{ n: string }>('SELECT count(*) AS n FROM client_error_groups');
    assert.equal(Number(count.rows[0]!.n), MAX_CLIENT_ERROR_GROUPS);
    assert.equal(await store.record(candidates[accepted.indexOf(true)]!, NOW), true);
    assert.equal((await store.summary(1, NOW)).totals.reports, 2);
  });

  it('keeps counting simultaneous reports of one new group at the capacity boundary', async () => {
    const store = new ClientErrorStore();
    await getPool().query(
      `INSERT INTO client_error_groups (fingerprint, platform, app_version, context, message, sample_stack, first_seen, last_seen)
       SELECT md5(i::text) || md5((i + 1)::text), 'web', '', '', 'filler ' || i, '', $1, $1
       FROM generate_series(1, $2) AS i`,
      [NOW, MAX_CLIENT_ERROR_GROUPS - 1],
    );
    const accepted = await Promise.all(Array.from({ length: 8 }, () => store.record(report(), NOW)));
    assert.deepEqual(accepted, Array(8).fill(true));
    const summary = await store.summary(1, NOW);
    assert.equal(summary.totals.reports, 8);
    assert.equal(summary.groups.length, 1);
    assert.equal(summary.groupsFull, true);
  });

  it('keeps observation bounds and the newest stack across concurrent first reports', async () => {
    const store = new ClientErrorStore();
    await Promise.all([
      store.record(report({ stack: 'at Latest' }), NOW),
      store.record(report({ stack: 'at Earlier' }), NOW - DAY),
    ]);
    const summary = await store.summary(7, NOW);
    assert.equal(summary.groups.length, 1);
    assert.equal(summary.groups[0]!.reports, 2);
    assert.equal(summary.groups[0]!.firstSeen, NOW - DAY);
    assert.equal(summary.groups[0]!.lastSeen, NOW);
    assert.equal(summary.groups[0]!.sampleStack, 'at Latest');
  });

  it('counts each report once when the first two of a new kind arrive together', async () => {
    const store = new ClientErrorStore();
    await Promise.all([store.record(report(), NOW), store.record(report(), NOW)]);
    const summary = await store.summary(1, NOW);
    assert.equal(summary.groups.length, 1);
    assert.equal(summary.groups[0]!.reports, 2);
  });
});

describe('crash reports over HTTP', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const ADMIN = 'rider_crashadmin';
  before(async () => {
    await ensureMigrated();
    await getPool().query('TRUNCATE client_error_groups, client_error_daily');
    await getPool().query('DELETE FROM users WHERE id = $1', [ADMIN]);
    await getPool().query(`INSERT INTO users (id, username, email, password_hash, is_admin) VALUES ($1, 'tst_crash_admin', 'crash-admin@example.com', 'test-only', true)`, [ADMIN]);
    ctx = startTestServer();
    await ctx.ready;
  });
  after(async () => {
    await ctx.close();
    await getPool().query('DELETE FROM users WHERE id = $1', [ADMIN]);
    await resetDbForTests();
  });

  async function post(body: unknown): Promise<Response> {
    return fetch(`${ctx.baseUrl()}/client-errors`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }

  it('stores real crash reports, skips noise, and shows them to staff only', async () => {
    const originalError = console.error;
    const originalWarn = console.warn;
    console.error = () => undefined;
    console.warn = () => undefined;
    try {
      assert.equal((await post({ platform: 'android', message: 'Error: synthetic-private-database-fixture', stack: 'synthetic-private-database-fixture', fatal: true, appVersion: '1.2.0', context: 'render:settings' })).status, 202);
      assert.equal((await post({ platform: 'android', message: 'Error: synthetic-private-database-fixture', stack: 'synthetic-private-database-fixture', fatal: false, appVersion: '1.2.0', context: 'render:settings' })).status, 202);
      // Opaque cross-origin errors and Google Maps loader blips aren't stored.
      assert.equal((await post({ platform: 'web', message: 'Script error.' })).status, 202);
      assert.equal((await post({ platform: 'web', message: 'Could not load "webgl".' })).status, 202);
    } finally {
      console.error = originalError;
      console.warn = originalWarn;
    }

    const response = await authenticatedFetch(ctx, ADMIN, '/admin/client-errors?days=1');
    assert.equal(response.status, 200);
    const body = await response.json() as { days: number; totals: { reports: number; fatal: number }; groups: { message: string; context: string; reports: number }[] };
    assert.equal(body.days, 1);
    assert.equal(body.totals.reports, 2);
    assert.equal(body.totals.fatal, 1);
    assert.deepEqual(body.groups.map((g) => [g.message, g.context, g.reports]), [['Error', 'render:settings', 2]]);
    assert.doesNotMatch(JSON.stringify(body), /synthetic-private-database-fixture/);
    const stored = await getPool().query<{ message: string; sample_stack: string }>(
      'SELECT message, sample_stack FROM client_error_groups');
    assert.deepEqual(stored.rows, [{ message: 'Error', sample_stack: '' }]);

    assert.equal((await authenticatedFetch(ctx, ADMIN, '/admin/client-errors?days=14')).status, 400);
    assert.equal((await authenticatedFetch(ctx, 'rider_not_staff', '/admin/client-errors')).status, 403);
  });
});
