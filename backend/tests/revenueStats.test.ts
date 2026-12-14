import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { revenueStats } from '../src/revenueStats.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);
const ADMIN = 'rider_rev_admin';
const ANALYST = 'rider_rev_analyst';
const SEEDED = [ADMIN, ANALYST];

describe('revenue figures', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  const cleanup = async () => {
    // Figures cover every production subscription, so start from none.
    await getPool().query('DELETE FROM store_subscriptions');
    await getPool().query('DELETE FROM staff_roles WHERE rider_id = ANY($1::text[])', [SEEDED]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [SEEDED]);
  };
  before(async () => {
    await ensureMigrated();
    await cleanup();
    await getPool().query(
      `INSERT INTO users (id, username, email, password_hash, email_verified_at, is_admin, terms_version)
       VALUES ($1,'rev_admin','revadmin@example.org','x',now(),true,'2026-10-01'), ($2,'rev_analyst','revanalyst@example.org','x',now(),false,'2026-10-01')`,
      SEEDED,
    );
    await getPool().query("INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'analyst', $2, 0)", [ANALYST, ADMIN]);
    // platform, id, product, tier, active, will_renew, environment, started, expires
    const rows: Array<[string, string, string, string, boolean, boolean, string, number, number]> = [
      ['apple', 'rev-1', 'premium_monthly', 'premium', true, true, 'production', NOW - 40 * DAY, NOW + 10 * DAY],
      ['google', 'rev-2', 'premium_monthly', 'premium', true, false, 'production', NOW - 2 * DAY, NOW + 28 * DAY],
      ['apple', 'rev-3', 'premium_plus_annual', 'premium_plus', true, true, 'production', NOW - 1 * DAY, NOW + 364 * DAY],
      ['apple', 'rev-4', 'premium_plus_monthly', 'premium_plus', false, false, 'production', NOW - 60 * DAY, NOW - 3 * DAY],
      ['apple', 'rev-5', 'premium_plus_monthly', 'premium_plus', true, true, 'sandbox', NOW - 1 * DAY, NOW + 29 * DAY],
    ];
    for (const [platform, id, product, tier, active, renew, environment, started, expires] of rows) {
      await getPool().query(
        `INSERT INTO store_subscriptions (platform, original_id, rider_id, product_id, tier, expires_at, active, will_renew, environment, verified_at, started_at)
         VALUES ($1, $2, 'rider_rev_someone', $3, $4, $5, $6, $7, $8, $9, $9)`,
        [platform, id, product, tier, expires, active, renew, environment, started],
      );
    }
    ctx = startTestServer();
    await ctx.ready;
  });
  after(async () => {
    await ctx.close();
    await cleanup();
    await resetDbForTests();
  });

  it('counts production subscriptions and estimates monthly revenue at list price', async () => {
    const stats = await revenueStats(getPool(), 7, NOW);
    assert.equal(stats.active, 3);
    assert.equal(stats.cancelling, 1);
    // £4.99 + £4.99 + £39.99 / 12; the sandbox purchase is left out.
    assert.equal(stats.estimatedMonthlyPence, 499 + 499 + 333);
    assert.equal(stats.started, 2);
    assert.equal(stats.lapsed, 1);
    // Active at the start: 3 now - 2 new + 1 lapsed = 2.
    assert.equal(stats.churnRate, 0.5);
    assert.equal(stats.daily.length, 7);
    assert.deepEqual(stats.daily.at(-1), { day: '2026-12-07', started: 0, lapsed: 0 });
    assert.equal(stats.daily.reduce((sum, day) => sum + day.started, 0), 2);
    assert.deepEqual(stats.byProduct.map((row) => [row.productId, row.platform, row.active, row.cancelling, row.monthlyPence]), [
      ['premium_monthly', 'apple', 1, 0, 499],
      ['premium_monthly', 'google', 1, 1, 499],
      ['premium_plus_annual', 'apple', 1, 0, 333],
    ]);
  });

  it('counts the same UTC calendar dates and current-time boundary in the totals and chart', async () => {
    const pool = getPool();
    const fixtures = [
      ['rev-boundary-first', Date.UTC(2026, 11, 1)],
      ['rev-boundary-previous', Date.UTC(2026, 10, 30, 12, 30)],
      ['rev-boundary-now', NOW],
      ['rev-boundary-future', NOW + 3_600_000],
    ] as const;
    try {
      for (const [id, at] of fixtures) {
        await pool.query(`
          INSERT INTO store_subscriptions (platform, original_id, rider_id, product_id, tier, expires_at, active, will_renew, environment, verified_at, started_at)
          VALUES ('apple', $1, 'rider_rev_someone', 'premium_monthly', 'premium', $2, false, false, 'production', $2, $2)
        `, [id, at]);
      }
      const stats = await revenueStats(pool, 7, NOW);
      assert.equal(stats.started, 4);
      assert.equal(stats.lapsed, 3);
      assert.equal(stats.daily.reduce((sum, day) => sum + day.started, 0), stats.started);
      assert.equal(stats.daily.reduce((sum, day) => sum + day.lapsed, 0), stats.lapsed);
      assert.equal(stats.daily[0]?.started, 1);
      assert.equal(stats.daily.at(-1)?.started, 1);
    } finally {
      await pool.query("DELETE FROM store_subscriptions WHERE original_id LIKE 'rev-boundary-%'");
    }
  });

  it('rounds the monthly group estimate after annual amounts are multiplied', async () => {
    const pool = getPool();
    try {
      await pool.query(`
        INSERT INTO store_subscriptions (platform, original_id, rider_id, product_id, tier, expires_at, active, will_renew, environment, verified_at, started_at)
        SELECT platform, id, rider_id, product_id, tier, expires_at, active, will_renew, environment, verified_at, started_at
          FROM store_subscriptions CROSS JOIN (VALUES ('rev-round-2'), ('rev-round-3')) AS copies(id)
          WHERE original_id = 'rev-3'
      `);
      const stats = await revenueStats(pool, 7, NOW);
      const annual = stats.byProduct.find((row) => row.productId === 'premium_plus_annual');
      assert.equal(annual?.monthlyPence, 333);
      assert.equal(stats.estimatedMonthlyPence, 499 + 499 + 1000);
      assert.equal(annual?.estimatedMonthlyPence, 1000);
    } finally {
      await pool.query("DELETE FROM store_subscriptions WHERE original_id IN ('rev-round-2', 'rev-round-3')");
    }
  });

  it('is for admins only', async () => {
    assert.equal((await authenticatedFetch(ctx, ANALYST, '/admin/revenue')).status, 403);
    const response = await authenticatedFetch(ctx, ADMIN, '/admin/revenue?days=30');
    assert.equal(response.status, 200);
    const body = await response.json() as { days: number; daily: unknown[] };
    assert.equal(body.days, 30);
    assert.equal(body.daily.length, 30);
  });

  it('has no churn to report when nobody was subscribed', async () => {
    const stats = await revenueStats(getPool(), 7, Date.UTC(2020, 0, 1));
    assert.equal(stats.churnRate, 0);
  });
});
