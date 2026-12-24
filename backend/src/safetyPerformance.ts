import type { Pool } from 'pg';

const DAY_MS = 86_400_000;
/** Decisions on reported riders or posts; staff admin and content edits are not counted. */
const DECISIONS = ['dismiss', 'suspend', 'unsuspend', 'social_post_restore', 'social_post_remove'];

export type SafetyPerformance = {
  days: number;
  generatedAt: number;
  received: number;
  resolved: number;
  openNow: number;
  decisions: number;
  /** Hours from report to decision, for reports closed in the window. */
  medianHoursToDecision: number | null;
  p90HoursToDecision: number | null;
  backlog: { days: string[]; open: number[] };
  byStaff: { riderId: string; decisions: number }[] | null;
};

/** How the trust and safety queue is moving: volume, speed and backlog. */
export async function safetyPerformance(pool: Pool, days: 7 | 30, { withStaff }: { withStaff: boolean }, now = Date.now()): Promise<SafetyPerformance> {
  const since = now - days * DAY_MS;
  const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const [counts, speed, backlog, staff] = await Promise.all([
    pool.query<{ received: string; open_now: string; decisions: string }>(
      `SELECT (SELECT count(*) FROM safety_reports WHERE created_at >= $1) AS received,
              (SELECT count(*) FROM safety_reports WHERE status = 'open') AS open_now,
              (SELECT count(*) FROM moderation_actions WHERE created_at >= $1 AND action = ANY($2)) AS decisions`,
      [since, DECISIONS],
    ),
    pool.query<{ resolved: string; median: number | null; p90: number | null }>(
      `SELECT count(*) AS resolved,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY resolved_at - created_at) AS median,
              percentile_cont(0.9) WITHIN GROUP (ORDER BY resolved_at - created_at) AS p90
         FROM safety_reports WHERE status <> 'open' AND resolved_at >= $1 AND resolved_at >= created_at`,
      [since],
    ),
    // Reports still open at the end of each day (today: so far).
    pool.query<{ day_end: string; open: string }>(
      `SELECT d.day_end, (SELECT count(*) FROM safety_reports r
                           WHERE r.created_at < d.day_end AND (r.resolved_at IS NULL OR r.resolved_at >= d.day_end)) AS open
         FROM (SELECT LEAST($1::bigint, $2::bigint + ($3::bigint * g)) AS day_end
                 FROM generate_series(2 - $4::int, 1) AS g) d
        ORDER BY d.day_end`,
      [now, todayStart, DAY_MS, days],
    ),
    withStaff
      ? pool.query<{ moderator_id: string; decisions: string }>(
        `SELECT moderator_id, count(*) AS decisions FROM moderation_actions
          WHERE created_at >= $1 AND action = ANY($2)
          GROUP BY moderator_id ORDER BY count(*) DESC, moderator_id LIMIT 20`,
        [since, DECISIONS],
      )
      : null,
  ]);
  const hours = (ms: number | null) => (ms === null || ms === undefined ? null : Math.round((Number(ms) / 3_600_000) * 10) / 10);
  return {
    days,
    generatedAt: now,
    received: Number(counts.rows[0]?.received ?? 0),
    resolved: Number(speed.rows[0]?.resolved ?? 0),
    openNow: Number(counts.rows[0]?.open_now ?? 0),
    decisions: Number(counts.rows[0]?.decisions ?? 0),
    medianHoursToDecision: hours(speed.rows[0]?.median ?? null),
    p90HoursToDecision: hours(speed.rows[0]?.p90 ?? null),
    backlog: {
      days: backlog.rows.map((row) => new Date(Number(row.day_end) - 1).toISOString().slice(0, 10)),
      open: backlog.rows.map((row) => Number(row.open)),
    },
    byStaff: staff ? staff.rows.map((row) => ({ riderId: row.moderator_id, decisions: Number(row.decisions) })) : null,
  };
}
