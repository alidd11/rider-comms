import type { Pool } from 'pg';
import { SYSTEM_ACTOR } from './moderationStore.ts';
import { SOLO_ADMIN_FLAG } from './approvalsStore.ts';

/**
 * The trust and safety report for a period, laid out like the EU Digital
 * Services Act's harmonised transparency template (Implementing Regulation
 * (EU) 2024/2835) and the Statement of Reasons codes of the DSA Transparency
 * Database, so the figures can be lifted straight into a regulator's form.
 * It also serves Ofcom's record keeping under the Online Safety Act.
 *
 * Counts only: no rider identities, report text or staff names. Where the
 * Staff Hub doesn't record something yet, the row says so instead of
 * reporting a zero that would read as a fact.
 */

/** DSA Transparency Database categories (STATEMENT_CATEGORY_*) and their labels. */
export const DSA_CATEGORIES = {
  CYBER_VIOLENCE: 'Cyber violence',
  SCAMS_AND_FRAUD: 'Scams and/or fraud',
  RISK_FOR_PUBLIC_SECURITY: 'Risk for public security',
  OTHER_VIOLATION_TC: 'Other violation of the terms and conditions',
} as const;
export type DsaCategory = keyof typeof DSA_CATEGORIES;

/**
 * How a rider's report reason maps to a DSA category. Riders choose from five
 * reasons; this is the closest DSA category for each. Sexual content and spam
 * break our terms rather than naming an illegal-content category, and "unsafe
 * behaviour" is dangerous conduct on the road, so those are reported as terms
 * violations unless a reviewer finds otherwise.
 */
export const REASON_CATEGORY: Record<string, DsaCategory> = {
  harassment: 'CYBER_VIOLENCE',
  unsafe: 'OTHER_VIOLATION_TC',
  spam: 'OTHER_VIOLATION_TC',
  sexual: 'OTHER_VIOLATION_TC',
  other: 'OTHER_VIOLATION_TC',
};

export type SafetyReportRow = {
  /** Template section, e.g. "Notices from riders (DSA Art. 16)". */
  section: string;
  /** What the row counts, in plain English. */
  item: string;
  /** The DSA code the row corresponds to, where there is one. */
  code: string;
  /** A count, a duration in hours, or "Not recorded". */
  value: number | string;
};

export const NOT_RECORDED = 'Not recorded';

const SECTION = {
  notices: 'Notices from riders (DSA Art. 16)',
  decisions: 'Decisions on notices',
  own: 'Own-initiative moderation',
  accounts: 'Account restrictions',
  appeals: 'Complaints and appeals',
  orders: 'Orders from authorities (DSA Art. 9 and 10)',
  team: 'Moderation team',
} as const;

const hours = (ms: number | string | null | undefined) =>
  ms === null || ms === undefined ? NOT_RECORDED : Number((Number(ms) / 3_600_000).toFixed(1));

/** The report for [start, end), as rows in template order. */
export async function safetyReport(pool: Pool, start: number, end: number): Promise<SafetyReportRow[]> {
  const window = [start, end];
  // Every report, about a rider or a Social post, is kept in safety_reports
  // (a Social post report carries source_post_id). That's the lasting record:
  // a post's own report rows go when the post is removed or restored.
  const [notices, decided, actions, socialRemovedFromNotice, appealsOpened, appealsClosed, team, solo] = await Promise.all([
    pool.query<{ reason: string; social: boolean; count: string }>(
      `SELECT reason, source_post_id IS NOT NULL AS social, count(*) AS count
         FROM safety_reports WHERE created_at >= $1 AND created_at < $2
        GROUP BY reason, source_post_id IS NOT NULL`,
      window,
    ),
    // Reports decided in the period: the outcome and how long it took.
    pool.query<{ status: string | null; social: boolean | null; count: string; median: number | null; p90: number | null }>(
      `SELECT status, source_post_id IS NOT NULL AS social, count(*) AS count,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY resolved_at - created_at) AS median,
              percentile_cont(0.9) WITHIN GROUP (ORDER BY resolved_at - created_at) AS p90
         FROM safety_reports
        WHERE status <> 'open' AND resolved_at >= $1 AND resolved_at < $2 AND resolved_at >= created_at
        GROUP BY GROUPING SETS ((status, source_post_id IS NOT NULL), ())`,
      window,
    ),
    // Staff actions in the period, split by whether a rider report started them.
    // Timed suspensions ending on their own are recorded as the system lifting
    // them; those aren't staff decisions, so they're left out here.
    pool.query<{ action: string; from_report: boolean; count: string }>(
      `SELECT action, report_id IS NOT NULL AS from_report, count(*) AS count
         FROM moderation_actions WHERE created_at >= $1 AND created_at < $2 AND moderator_id <> $3
        GROUP BY action, report_id IS NOT NULL`,
      [start, end, SYSTEM_ACTOR],
    ),
    // Social posts taken down after riders reported them.
    pool.query<{ count: string }>(
      `SELECT count(DISTINCT source_post_id) AS count FROM safety_reports
        WHERE source_post_id IS NOT NULL AND status = 'actioned' AND resolved_at >= $1 AND resolved_at < $2`,
      window,
    ),
    pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM company_cases WHERE kind = 'appeal' AND created_at >= $1 AND created_at < $2",
      window,
    ),
    // Appeals closed in the period: the first time each reached resolved or closed.
    pool.query<{ count: string; median: number | null }>(
      `WITH closed AS (
         SELECT c.id, c.created_at, min(e.created_at) AS closed_at
           FROM company_cases c JOIN company_case_events e ON e.case_id = c.id
          WHERE c.kind = 'appeal' AND e.event = 'status' AND e.to_value IN ('resolved', 'closed')
          GROUP BY c.id, c.created_at)
       SELECT count(*) AS count, percentile_cont(0.5) WITHIN GROUP (ORDER BY closed_at - created_at) AS median
         FROM closed WHERE closed_at >= $1 AND closed_at < $2`,
      window,
    ),
    // People who can make moderation decisions today (admins and moderators).
    pool.query<{ count: string }>(
      `SELECT count(*) AS count FROM (
         SELECT id FROM users WHERE is_admin
         UNION SELECT rider_id FROM staff_roles WHERE role = 'moderator') AS team`,
    ),
    // Actions that needed a second admin but ran alone because there was none.
    pool.query<{ count: string }>(
      `SELECT count(*) AS count FROM moderation_actions
        WHERE action IN ('account_delete', 'push_broadcast') AND created_at >= $1 AND created_at < $2 AND starts_with(note, $3)`,
      [start, end, SOLO_ADMIN_FLAG],
    ),
  ]);

  const rows: SafetyReportRow[] = [];
  const add = (section: string, item: string, code: string, value: number | string) => rows.push({ section, item, code, value });
  const count = (value: string | undefined) => Number(value ?? 0);

  // Notices: by DSA category, rider reports and Social post reports together.
  const byCategory = new Map<DsaCategory, number>();
  let riderTotal = 0;
  let socialTotal = 0;
  for (const row of notices.rows) {
    const category = REASON_CATEGORY[row.reason] ?? 'OTHER_VIOLATION_TC';
    byCategory.set(category, (byCategory.get(category) ?? 0) + count(row.count));
    if (row.social) socialTotal += count(row.count);
    else riderTotal += count(row.count);
  }
  add(SECTION.notices, 'Notices received', 'SOURCE_ARTICLE_16', riderTotal + socialTotal);
  add(SECTION.notices, 'Reports about a rider', 'SOURCE_ARTICLE_16', riderTotal);
  add(SECTION.notices, 'Reports about a Social post', 'SOURCE_ARTICLE_16', socialTotal);
  for (const [category, label] of Object.entries(DSA_CATEGORIES) as Array<[DsaCategory, string]>) {
    add(SECTION.notices, `Category: ${label}`, `STATEMENT_CATEGORY_${category}`, byCategory.get(category) ?? 0);
  }
  add(SECTION.notices, 'From trusted flaggers', 'SOURCE_TRUSTED_FLAGGER', NOT_RECORDED);

  // Decisions on reports. Acting on a rider report suspends the rider;
  // acting on a Social post report removes the post.
  const total = decided.rows.find((row) => row.status === null);
  const outcome = (status: string, social: boolean) =>
    count(decided.rows.find((row) => row.status === status && row.social === social)?.count);
  add(SECTION.decisions, 'Reports decided', '', count(total?.count));
  add(SECTION.decisions, 'Rider reports: account suspended', 'DECISION_ACCOUNT_SUSPENDED', outcome('actioned', false));
  add(SECTION.decisions, 'Social post reports: post removed', 'DECISION_VISIBILITY_CONTENT_REMOVED', outcome('actioned', true));
  add(SECTION.decisions, 'No action needed', '', outcome('dismissed', false) + outcome('dismissed', true));
  add(SECTION.decisions, 'Median time to decide (hours)', '', total ? hours(total.median) : NOT_RECORDED);
  add(SECTION.decisions, '90% decided within (hours)', '', total ? hours(total.p90) : NOT_RECORDED);
  // Every decision is a person's, made against the terms of use.
  add(SECTION.decisions, 'Ground: breach of the terms of use', 'DECISION_GROUND_INCOMPATIBLE_CONTENT', count(total?.count));
  add(SECTION.decisions, 'Ground: illegal content', 'DECISION_GROUND_ILLEGAL_CONTENT', NOT_RECORDED);
  add(SECTION.decisions, 'Decided without automation', 'AUTOMATED_DECISION_NOT_AUTOMATED', count(total?.count));

  // Own initiative: staff actions no rider report started.
  const action = (name: string, fromReport?: boolean) => actions.rows
    .filter((row) => row.action === name && (fromReport === undefined || row.from_report === fromReport))
    .reduce((sum, row) => sum + count(row.count), 0);
  const socialRemoved = action('social_post_remove');
  add(SECTION.own, 'Social posts removed without a report', 'DECISION_VISIBILITY_CONTENT_REMOVED',
    Math.max(0, socialRemoved - count(socialRemovedFromNotice.rows[0]?.count)));
  add(SECTION.own, 'Hazard reports removed or expired early', 'DECISION_VISIBILITY_CONTENT_REMOVED', action('hazard_remove') + action('hazard_expire'));
  add(SECTION.own, 'Scenic routes removed', 'DECISION_VISIBILITY_CONTENT_REMOVED', action('scenic_route_remove'));
  add(SECTION.own, 'Scenic routes edited', 'DECISION_VISIBILITY_OTHER', action('scenic_route_edit'));
  add(SECTION.own, 'Photos and Reels refused by the automatic content check', 'AUTOMATED_DECISION_FULLY', NOT_RECORDED);
  add(SECTION.own, 'Social posts hidden automatically after several reports', 'DECISION_VISIBILITY_CONTENT_DISABLED', NOT_RECORDED);

  // Accounts.
  add(SECTION.accounts, 'Suspensions after a report', 'DECISION_ACCOUNT_SUSPENDED', action('suspend', true));
  add(SECTION.accounts, 'Suspensions on staff’s own initiative', 'DECISION_ACCOUNT_SUSPENDED', action('suspend', false));
  add(SECTION.accounts, 'Suspensions lifted early by staff', '', action('unsuspend'));
  add(SECTION.accounts, 'Accounts deleted by staff on request', '', action('account_delete'));

  // Appeals.
  const closed = appealsClosed.rows[0];
  add(SECTION.appeals, 'Appeals opened', '', count(appealsOpened.rows[0]?.count));
  add(SECTION.appeals, 'Appeals closed', '', count(closed?.count));
  add(SECTION.appeals, 'Median time to close an appeal (hours)', '', count(closed?.count) ? hours(closed?.median) : NOT_RECORDED);
  add(SECTION.appeals, 'Decisions reversed on appeal', '', NOT_RECORDED);

  add(SECTION.orders, 'Orders to act against illegal content', '', NOT_RECORDED);
  add(SECTION.orders, 'Orders to provide information', '', NOT_RECORDED);

  add(SECTION.team, 'People who can make moderation decisions (now)', '', count(team.rows[0]?.count));
  add(SECTION.team, 'Deletions and pushes to everyone without a second admin', '', count(solo.rows[0]?.count));
  return rows;
}

const HALF = /^(\d{4})-H([12])$/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * UTC bounds of a reporting period: a DSA half-year ("2026-H2") or a month
 * ("2026-11"). Null if it's malformed, starts in the future or is more than
 * two years old (records aren't kept longer).
 */
export function reportPeriod(period: string, now = Date.now()): { start: number; end: number } | null {
  let start: number;
  let end: number;
  const half = HALF.exec(period);
  const month = MONTH.exec(period);
  if (half) {
    const year = Number(half[1]);
    start = Date.UTC(year, half[2] === '1' ? 0 : 6, 1);
    end = Date.UTC(year, half[2] === '1' ? 6 : 12, 1);
  } else if (month) {
    start = Date.UTC(Number(month[1]), Number(month[2]) - 1, 1);
    end = Date.UTC(Number(month[1]), Number(month[2]), 1);
  } else return null;
  if (start > now || start < now - 2 * 366 * 86_400_000) return null;
  return { start, end };
}
