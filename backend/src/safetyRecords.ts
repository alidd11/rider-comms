import type { Pool } from 'pg';

/** One line of a monthly trust and safety record. */
export type SafetyRecordRow = { section: string; item: string; value: number | string };

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** UTC bounds of a "YYYY-MM" month, or null if it isn't a valid past or current month within two years. */
export function monthBounds(month: string, now = Date.now()): { start: number; end: number } | null {
  const match = MONTH.exec(month);
  if (!match) return null;
  const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, 1);
  const end = Date.UTC(Number(match[1]), Number(match[2]), 1);
  // Records are kept for two years; nothing exists for future months.
  if (start > now || start < now - 2 * 366 * 86_400_000) return null;
  return { start, end };
}

/**
 * The month's safety record, for the Online Safety Act's record-keeping duty
 * and internal review: what was reported, what was decided and how quickly.
 * Counts only; no rider identities or report text.
 */
export async function safetyRecords(pool: Pool, start: number, end: number): Promise<SafetyRecordRow[]> {
  const [byReason, social, closed, actions, openAtEnd] = await Promise.all([
    pool.query<{ reason: string; count: string }>(
      'SELECT reason, count(*) AS count FROM safety_reports WHERE created_at >= $1 AND created_at < $2 GROUP BY reason ORDER BY reason',
      [start, end],
    ),
    pool.query<{ count: string }>('SELECT count(*) AS count FROM social_post_reports WHERE created_at >= $1 AND created_at < $2', [start, end]),
    pool.query<{ status: string; count: string; median: number | null; p90: number | null }>(
      `SELECT status, count(*) AS count,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY resolved_at - created_at) AS median,
              percentile_cont(0.9) WITHIN GROUP (ORDER BY resolved_at - created_at) AS p90
         FROM safety_reports WHERE status <> 'open' AND resolved_at >= $1 AND resolved_at < $2 AND resolved_at >= created_at
        GROUP BY ROLLUP (status) ORDER BY status NULLS LAST`,
      [start, end],
    ),
    pool.query<{ action: string; count: string }>(
      'SELECT action, count(*) AS count FROM moderation_actions WHERE created_at >= $1 AND created_at < $2 GROUP BY action ORDER BY action',
      [start, end],
    ),
    pool.query<{ count: string }>(
      'SELECT count(*) AS count FROM safety_reports WHERE created_at < $1 AND (resolved_at IS NULL OR resolved_at >= $1)',
      [end],
    ),
  ]);
  const hours = (ms: number | null) => (ms === null || ms === undefined ? '' : (Number(ms) / 3_600_000).toFixed(1));
  const rows: SafetyRecordRow[] = [];
  let received = 0;
  for (const row of byReason.rows) {
    received += Number(row.count);
    rows.push({ section: 'Rider reports received', item: row.reason, value: Number(row.count) });
  }
  rows.push({ section: 'Rider reports received', item: 'total', value: received });
  rows.push({ section: 'Social post reports received', item: 'total', value: Number(social.rows[0]?.count ?? 0) });
  for (const row of closed.rows) {
    const item = row.status ?? 'total';
    rows.push({ section: 'Rider reports closed', item, value: Number(row.count) });
    if (item === 'total') {
      rows.push({ section: 'Time to decision (hours)', item: 'median', value: hours(row.median) });
      rows.push({ section: 'Time to decision (hours)', item: '90th percentile', value: hours(row.p90) });
    }
  }
  if (!closed.rows.length) rows.push({ section: 'Rider reports closed', item: 'total', value: 0 });
  rows.push({ section: 'Rider reports still open at month end', item: 'total', value: Number(openAtEnd.rows[0]?.count ?? 0) });
  for (const row of actions.rows) rows.push({ section: 'Staff actions (audit log)', item: row.action, value: Number(row.count) });
  return rows;
}
