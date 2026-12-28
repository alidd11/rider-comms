import type { Pool } from 'pg';
import { ACCOUNT_SESSION_TTL_MS, PASSWORD_RESET_TOKEN_TTL_MS, VERIFICATION_TOKEN_TTL_MS } from './authStore.ts';
import { CLIENT_ERROR_RETENTION_DAYS } from './clientErrorStore.ts';
import {
  DIRECT_MESSAGE_RETENTION_MS,
  MODERATION_RECORD_RETENTION_MS,
  MOVEMENT_ANCHOR_RETENTION_MS,
  PRESENCE_RETENTION_MS,
  PUSH_SUBSCRIPTION_IDLE_MS,
  RIDE_LOCATION_RETENTION_MS,
  RIDE_RETENTION_MS,
  SECURITY_EVENT_RETENTION_MS,
} from './retentionStore.ts';
import { SOCIAL_EVENT_RETENTION_MS } from './socialEventStore.ts';
import { MEMBER_INBOX_RETENTION_MS } from './memberInbox.ts';

// What Rider Comms keeps, and for how long, in one list. The limits come
// from the constants the clean-up jobs use, so the Staff Hub's Data &
// retention page shows what the code actually enforces. RETENTION.md and
// the Privacy Policy describe the same schedule in prose.

/** How a data type is measured for the Staff Hub. `age` reads the oldest
 * row's timestamp against the limit; `expires` checks no row is still held
 * past its own expiry. Only counts and timestamps leave the database. */
type Measure = {
  table: string;
  /** SQL for the timestamp in milliseconds: a BIGINT column, or a
   * TIMESTAMPTZ converted with epochMs(). */
  at: string;
  kind: 'age' | 'expires';
  /** Optional filter on which rows the limit applies to. */
  where?: string;
};

export interface RetentionRule {
  key: string;
  data: string;
  keptFor: string;
  deletedBy: string;
  /** Null when the data lasts until the rider deletes their account, or
   * isn't stored by Rider Comms at all. */
  limitMs: number | null;
  measure?: Measure;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const epochMs = (column: string) => `(extract(epoch FROM ${column}) * 1000)::bigint`;

export const RETENTION_RULES: readonly RetentionRule[] = [
  { key: 'accounts', data: 'Accounts (username, email, password hash) and profiles', keptFor: 'Until the rider deletes their account',
    deletedBy: 'Account deletion', limitMs: null, measure: { table: 'users', at: epochMs('created_at'), kind: 'age' } },
  { key: 'sessions', data: 'Sign-in sessions', keptFor: '30 days from sign-in, or until sign-out',
    deletedBy: 'Hourly sign-in clean-up', limitMs: ACCOUNT_SESSION_TTL_MS, measure: { table: 'account_sessions', at: epochMs('expires_at'), kind: 'expires' } },
  { key: 'emailVerifications', data: 'Email-verification links', keptFor: '24 hours',
    deletedBy: 'Hourly sign-in clean-up', limitMs: VERIFICATION_TOKEN_TTL_MS, measure: { table: 'email_verifications', at: epochMs('expires_at'), kind: 'expires' } },
  { key: 'passwordResets', data: 'Password-reset links', keptFor: '1 hour',
    deletedBy: 'Hourly sign-in clean-up', limitMs: PASSWORD_RESET_TOKEN_TTL_MS, measure: { table: 'password_resets', at: epochMs('expires_at'), kind: 'expires' } },
  { key: 'securityEvents', data: 'Sign-in and security history', keptFor: '90 days',
    deletedBy: '15-minute retention sweep', limitMs: SECURITY_EVENT_RETENTION_MS, measure: { table: 'security_events', at: 'created_at', kind: 'age' } },
  { key: 'presence', data: 'Nearby live location', keptFor: 'Shown for 30 seconds, stored at most 1 hour',
    deletedBy: '15-minute retention sweep', limitMs: PRESENCE_RETENTION_MS, measure: { table: 'rider_presence', at: 'updated_at', kind: 'age' } },
  { key: 'movementAnchors', data: 'Last Nearby position (fake-location check)', keptFor: '30 minutes, never shown',
    deletedBy: '15-minute retention sweep', limitMs: MOVEMENT_ANCHOR_RETENTION_MS, measure: { table: 'presence_movement_anchors', at: 'recorded_at', kind: 'age' } },
  { key: 'rideLocations', data: 'Private-ride locations', keptFor: 'Shown for 30 seconds, stored at most 1 hour',
    deletedBy: '15-minute retention sweep', limitMs: RIDE_LOCATION_RETENTION_MS, measure: { table: 'ride_locations', at: 'updated_at', kind: 'age' } },
  { key: 'rideCodes', data: 'Ride join codes', keptFor: '12 hours after last use',
    deletedBy: '15-minute retention sweep', limitMs: 12 * HOUR_MS, measure: { table: 'ride_codes', at: 'expires_at', kind: 'expires' } },
  { key: 'rides', data: 'Private rides and their members', keptFor: 'Until the host ends the ride, or 30 days',
    deletedBy: 'Ride end, or the 15-minute retention sweep', limitMs: RIDE_RETENTION_MS, measure: { table: 'rides', at: 'created_at', kind: 'age' } },
  { key: 'recentRideSummaries', data: 'Private recent ride summaries (up to ten per rider)', keptFor: 'Latest ten until account deletion; no GPS trails or peer identities',
    deletedBy: 'Replaced by newer summaries or account deletion', limitMs: null, measure: { table: 'rider_recent_rides', at: 'updated_at', kind: 'age' } },
  { key: 'hazards', data: 'Hazard reports and votes', keptFor: '1 to 8 hours, by type',
    deletedBy: '15-minute retention sweep', limitMs: 8 * HOUR_MS, measure: { table: 'hazard_reports', at: 'expires_at', kind: 'expires' } },
  { key: 'directMessages', data: 'Direct messages', keptFor: '12 months, or until either rider deletes their account',
    deletedBy: '15-minute retention sweep, or account deletion', limitMs: DIRECT_MESSAGE_RETENTION_MS, measure: { table: 'direct_messages', at: 'created_at', kind: 'age' } },
  { key: 'pushSubscriptions', data: 'Push notification addresses', keptFor: 'Until notifications are turned off, or 60 days unused',
    deletedBy: 'Turning off, sign-out, or the 15-minute retention sweep', limitMs: PUSH_SUBSCRIPTION_IDLE_MS, measure: { table: 'push_subscriptions', at: 'updated_at', kind: 'age' } },
  { key: 'safetyReports', data: 'Safety reports about riders', keptFor: 'Until closed, then 2 years (kept after account deletion)',
    deletedBy: '15-minute retention sweep', limitMs: MODERATION_RECORD_RETENTION_MS,
    measure: { table: 'safety_reports', at: 'resolved_at', kind: 'age', where: "status <> 'open'" } },
  { key: 'moderationActions', data: 'Moderation decisions (audit log)', keptFor: '2 years (kept after account deletion)',
    deletedBy: '15-minute retention sweep', limitMs: MODERATION_RECORD_RETENTION_MS, measure: { table: 'moderation_actions', at: 'created_at', kind: 'age' } },
  { key: 'decisionReviews', data: 'Second reviews of moderation decisions (agree or disagree, with a note)', keptFor: 'As long as the decision it reviews (2 years)',
    deletedBy: 'With the decision, by the 15-minute retention sweep', limitMs: MODERATION_RECORD_RETENTION_MS, measure: { table: 'decision_reviews', at: 'created_at', kind: 'age' } },
  { key: 'supportCases', data: 'Support, appeal, privacy and incident cases, with their notes', keptFor: 'While open, then 2 years after closing (kept after account deletion)',
    deletedBy: '15-minute retention sweep', limitMs: MODERATION_RECORD_RETENTION_MS,
    measure: { table: 'company_cases', at: 'updated_at', kind: 'age', where: "status IN ('resolved', 'closed')" } },
  { key: 'memberInboxItems', data: 'Member inbox publications and their read receipts', keptFor: '30 days after effective end; your receipts are deleted when you delete your account',
    deletedBy: '15-minute retention sweep', limitMs: MEMBER_INBOX_RETENTION_MS,
    measure: { table: 'member_inbox_items', at: 'LEAST(ended_at, ends_at)', kind: 'age' } },
  { key: 'accessRequestDecisions', data: 'What was removed from a data access request copy, and the exemption used', keptFor: 'As long as the export\'s audit-log entry (2 years)',
    deletedBy: 'With the audit-log entry, by the 15-minute retention sweep', limitMs: null },
  { key: 'staffNotes', data: 'Internal staff notes about a rider (in a formal access-request copy)', keptFor: 'Until the rider deletes their account',
    deletedBy: 'Account deletion', limitMs: null, measure: { table: 'rider_staff_notes', at: 'created_at', kind: 'age' } },
  { key: 'subscriptions', data: 'Subscription records (plan, store purchase reference, renewal date)', keptFor: 'Until the rider deletes their account',
    deletedBy: 'Account deletion', limitMs: null, measure: { table: 'store_subscriptions', at: 'verified_at', kind: 'age' } },
  { key: 'socialEvents', data: 'Rider Social live updates', keptFor: '7 days',
    deletedBy: 'Hourly Social clean-up', limitMs: SOCIAL_EVENT_RETENTION_MS, measure: { table: 'social_events', at: 'created_at', kind: 'age' } },
  { key: 'crashReports', data: 'App crash report groups (no rider or IP)', keptFor: '30 days after last seen',
    deletedBy: '15-minute retention sweep', limitMs: CLIENT_ERROR_RETENTION_DAYS * DAY_MS, measure: { table: 'client_error_groups', at: 'last_seen', kind: 'age' } },
  { key: 'voice', data: 'Voice audio', keptFor: 'Never stored: carried live only', deletedBy: 'Not applicable', limitMs: null },
  { key: 'placeSearch', data: 'Place search results', keptFor: 'Never stored (Google terms)', deletedBy: 'Not applicable', limitMs: null },
  { key: 'backups', data: 'Database backups', keptFor: '30 days (everything above, including deleted accounts)', deletedBy: 'Backup expiry', limitMs: null },
  { key: 'serverLogs', data: 'Server request logs (include IP addresses)', keptFor: 'Up to 30 days', deletedBy: 'Hosting provider', limitMs: null },
];

/** Allowance past a limit before a row counts as overdue: the slowest
 * clean-up runs hourly, so two hours covers a late or retried run. */
export const RETENTION_GRACE_MS = 2 * HOUR_MS;
/** The 15-minute sweep counts as late after this long without a success. */
export const RETENTION_SWEEP_LATE_MS = HOUR_MS;

export interface RetentionRuleReport {
  key: string;
  data: string;
  keptFor: string;
  deletedBy: string;
  limitDays: number | null;
  /** `age`: oldestAt is the oldest row. `expires`: it's the earliest expiry. */
  measuredAs: 'age' | 'expires' | null;
  /** Null when the data isn't stored in the database. */
  records: number | null;
  /** The oldest row's timestamp, or for expiring data the earliest expiry. */
  oldestAt: number | null;
  overdue: boolean;
}

export async function retentionReport(pool: Pool, now = Date.now()): Promise<RetentionRuleReport[]> {
  return Promise.all(RETENTION_RULES.map(async (rule) => {
    const base = {
      key: rule.key, data: rule.data, keptFor: rule.keptFor, deletedBy: rule.deletedBy,
      limitDays: rule.limitMs === null ? null : rule.limitMs / DAY_MS,
    };
    if (!rule.measure) return { ...base, measuredAs: null, records: null, oldestAt: null, overdue: false };
    const { table, at, kind, where } = rule.measure;
    // Table and column names come from the fixed list above, never input.
    const { rows } = await pool.query<{ records: string; oldest: string | null; scoped_oldest: string | null }>(
      `SELECT count(*) AS records, min(${at}) AS oldest,
              min(${at}) FILTER (WHERE ${where ?? 'TRUE'}) AS scoped_oldest
         FROM ${table}`,
    );
    const row = rows[0]!;
    const scopedOldest = row.scoped_oldest === null ? null : Number(row.scoped_oldest);
    let overdue = false;
    if (rule.limitMs !== null && scopedOldest !== null) {
      overdue = kind === 'expires'
        ? scopedOldest < now - RETENTION_GRACE_MS
        : scopedOldest < now - rule.limitMs - RETENTION_GRACE_MS;
    }
    return { ...base, measuredAs: kind, records: Number(row.records), oldestAt: row.oldest === null ? null : Number(row.oldest), overdue };
  }));
}
