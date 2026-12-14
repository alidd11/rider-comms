import type { Pool } from 'pg';

/**
 * Subscription figures for the Staff Hub's Revenue page (admins only), from
 * the purchases the server has verified with Apple and Google. Store test
 * (sandbox) purchases are left out.
 *
 * Money here is an estimate: active subscriptions at the UK list price
 * (VAT included), before Apple's or Google's commission and in pounds only.
 * The amounts actually paid out come from the stores' finance reports.
 */

/** UK list prices in pence, per product; annual prices are spread over 12 months. */
export const LIST_PRICES_PENCE: Record<string, { pence: number; months: number }> = {
  premium_monthly: { pence: 499, months: 1 },
  premium_plus_monthly: { pence: 999, months: 1 },
  premium_annual: { pence: 2999, months: 12 },
  premium_plus_annual: { pence: 3999, months: 12 },
};

export type RevenueStats = {
  days: number;
  generatedAt: number;
  active: number;
  /** Active subscriptions by plan and store, with each product's monthly value. */
  byProduct: Array<{ productId: string; tier: string; platform: string; active: number; cancelling: number; monthlyPence: number | null; estimatedMonthlyPence: number | null }>;
  /** Estimated monthly recurring revenue at list price, in pence. */
  estimatedMonthlyPence: number;
  /** Active, but set not to renew. */
  cancelling: number;
  started: number;
  lapsed: number;
  /** Lapsed in the period as a share of those active at its start (0 when none). */
  churnRate: number;
  daily: Array<{ day: string; started: number; lapsed: number }>;
};

const DAY_MS = 86_400_000;

export async function revenueStats(pool: Pool, days: number, now = Date.now()): Promise<RevenueStats> {
  // Use the same UTC calendar dates as the daily chart, including today.
  const since = Math.floor(now / DAY_MS) * DAY_MS - (days - 1) * DAY_MS;
  const [products, started, lapsed, daily] = await Promise.all([
    pool.query<{ product_id: string; tier: string; platform: string; active: string; cancelling: string }>(
      `SELECT product_id, tier, platform, count(*) AS active, count(*) FILTER (WHERE NOT will_renew) AS cancelling
         FROM store_subscriptions WHERE environment = 'production' AND active
        GROUP BY product_id, tier, platform ORDER BY tier, platform, product_id`,
    ),
    pool.query<{ n: string }>(
      "SELECT count(*) AS n FROM store_subscriptions WHERE environment = 'production' AND started_at >= $1 AND started_at <= $2",
      [since, now],
    ),
    pool.query<{ n: string }>(
      "SELECT count(*) AS n FROM store_subscriptions WHERE environment = 'production' AND NOT active AND expires_at >= $1 AND expires_at <= $2",
      [since, now],
    ),
    pool.query<{ day: string; started: string; lapsed: string }>(
      `WITH days AS (
         SELECT to_char(d, 'YYYY-MM-DD') AS day, extract(epoch FROM d) * 1000 AS start_ms
           FROM generate_series(date_trunc('day', to_timestamp($2 / 1000.0) AT TIME ZONE 'UTC') - ($1 - 1) * interval '1 day',
                                date_trunc('day', to_timestamp($2 / 1000.0) AT TIME ZONE 'UTC'), interval '1 day') AS d
       )
       SELECT days.day,
              (SELECT count(*) FROM store_subscriptions s WHERE s.environment = 'production'
                 AND s.started_at >= days.start_ms AND s.started_at < days.start_ms + 86400000 AND s.started_at <= $2) AS started,
              (SELECT count(*) FROM store_subscriptions s WHERE s.environment = 'production' AND NOT s.active
                 AND s.expires_at >= days.start_ms AND s.expires_at < days.start_ms + 86400000 AND s.expires_at <= $2) AS lapsed
         FROM days ORDER BY days.day`,
      [days, now],
    ),
  ]);
  const byProduct = products.rows.map((row) => {
    const price = Object.hasOwn(LIST_PRICES_PENCE, row.product_id) ? LIST_PRICES_PENCE[row.product_id] : undefined;
    const active = Number(row.active);
    return {
      productId: row.product_id, tier: row.tier, platform: row.platform,
      active, cancelling: Number(row.cancelling),
      monthlyPence: price ? Math.round(price.pence / price.months) : null,
      estimatedMonthlyPence: price ? Math.round(price.pence * active / price.months) : null,
    };
  });
  const active = byProduct.reduce((sum, row) => sum + row.active, 0);
  const startedCount = Number(started.rows[0]?.n ?? 0);
  const lapsedCount = Number(lapsed.rows[0]?.n ?? 0);
  // Active at the start of the period: those active now, less those that
  // started during it, plus those that lapsed during it.
  const activeAtStart = active - startedCount + lapsedCount;
  return {
    days,
    generatedAt: now,
    active,
    byProduct,
    estimatedMonthlyPence: byProduct.reduce((sum, row) => sum + (row.estimatedMonthlyPence ?? 0), 0),
    cancelling: byProduct.reduce((sum, row) => sum + row.cancelling, 0),
    started: startedCount,
    lapsed: lapsedCount,
    churnRate: activeAtStart > 0 ? lapsedCount / activeAtStart : 0,
    daily: daily.rows.map((row) => ({ day: row.day, started: Number(row.started), lapsed: Number(row.lapsed) })),
  };
}
