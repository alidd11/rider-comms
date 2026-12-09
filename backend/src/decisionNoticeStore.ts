import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import copy from '../../legal/decision-copy.json' with { type: 'json' };
import siteDetails from '../../legal/site-details.json' with { type: 'json' };
import { ensureMigrated, getPool, withTransaction } from './db.ts';

export type RestrictionKind = 'account_suspended' | 'account_reinstated' | 'post_removed' | 'appeal_outcome';
export type ReporterOutcome = 'action_taken' | 'no_action';
export type AppealOutcome = 'upheld' | 'reversed' | 'partly_reversed';

export interface RiderDecisionDetails {
  guidelineKey: string;
  message: string;
  legalGround?: string;
}
interface DecisionWrite {
  riderId: string;
  actionId: string;
  kind: RestrictionKind;
  scope: 'account' | 'post';
  now: number;
  until?: number | null;
  postId?: string;
  category?: string;
  details?: RiderDecisionDetails;
  source?: 'report' | 'staff';
  automatedDetection?: boolean;
  outcome?: AppealOutcome;
}

/** Requires the caller's moderation transaction. Guests without an account have no inbox. */
export async function recordRestrictionNotice(client: PoolClient, write: DecisionWrite): Promise<void> {
  const { details } = write;
  const noticeId = randomUUID();
  const result = await client.query(
    `INSERT INTO decision_notices
      (id, rider_id, moderation_action_id, kind, scope, restriction_until, post_id,
       category, guideline_key, legal_ground, rider_message, source, automated_detection, outcome, created_at)
      SELECT $1, id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15 FROM users WHERE id = $2`,
    [noticeId, write.riderId, write.actionId, write.kind, write.scope, write.until ?? null,
      write.postId ?? null, write.category ?? null, details?.guidelineKey ?? null, details?.legalGround ?? null,
      details?.message ?? null, write.source ?? null, write.automatedDetection ?? false, write.outcome ?? null, write.now],
  );
  if (write.kind === 'account_suspended' && result.rowCount === 1) {
    await client.query('UPDATE users SET active_suspension_notice_id = $2 WHERE id = $1', [write.riderId, noticeId]);
  }
}

/** Only the reporter and generic outcome cross the moderation boundary here. */
export async function recordReporterOutcomes(
  client: PoolClient, reportIds: string[], actionId: string, outcome: ReporterOutcome, now: number,
): Promise<void> {
  await client.query(
    `INSERT INTO decision_notices (id, rider_id, moderation_action_id, kind, report_id, outcome, created_at)
     SELECT gen_random_uuid(), reports.reporter_id, $2, 'report_outcome', reports.id, $3, $4
     FROM safety_reports reports JOIN users ON users.id = reports.reporter_id
     WHERE reports.id = ANY($1::text[]) ON CONFLICT (report_id) WHERE report_id IS NOT NULL DO NOTHING`,
    [reportIds, actionId, outcome, now],
  );
}

/** Six calendar months; dates beyond the final month's last day are clipped. */
export function appealDeadline(createdAt: number): number {
  const date = new Date(createdAt);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 6);
  const lastDay = new Date(date);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return date.getTime();
}

const APPEAL_TOKEN_LIFETIME_MS = 15 * 60_000;
const NOTICE_ID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const digestToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Internal only. Caller has verified the suspended user's credentials and locked the current decision. */
export async function issueAppealToken(client: PoolClient, noticeId: string, now: number): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await client.query(
    `INSERT INTO decision_appeal_tokens (notice_id, token_hash, expires_at) VALUES ($1, $2, $3)
      ON CONFLICT (notice_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at`,
    [noticeId, digestToken(token), now + APPEAL_TOKEN_LIFETIME_MS],
  );
  return token;
}

/** Do not accept regular session tokens or use this lane as account authentication. */
export async function tokenAllowsNotice(token: string, noticeId: string, now: number): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !NOTICE_ID_RE.test(noticeId)) return false;
  await ensureMigrated();
  const { rowCount } = await getPool().query(
    'SELECT 1 FROM decision_appeal_tokens WHERE token_hash = $1 AND notice_id = $2 AND expires_at > $3',
    [digestToken(token), noticeId, now],
  );
  return rowCount === 1;
}

interface RiderNoticeRow {
  id: string;
  kind: RestrictionKind | 'report_outcome';
  scope: 'account' | 'post' | null;
  restriction_until: string | null;
  guideline_key: string | null;
  category: string | null;
  legal_ground: string | null;
  rider_message: string | null;
  source: 'report' | 'staff' | null;
  automated_detection: boolean;
  outcome: AppealOutcome | ReporterOutcome | null;
  created_at: string;
  read_at: string | null;
  appeal_created_at: string | null;
}

const riderNoticeFields = `n.id, n.kind, n.scope, n.restriction_until, n.guideline_key, n.category,
  n.legal_ground, n.rider_message, n.source, n.automated_detection, n.outcome, n.created_at, n.read_at,
  a.created_at AS appeal_created_at`;
const guidelineFor = (key: string | null) => key && Object.hasOwn(copy.guidelines, key)
  ? copy.guidelines[key as keyof typeof copy.guidelines] : null;
const numberOrNull = (value: string | null): number | null => value === null ? null : Number(value);

function riderNotice(row: RiderNoticeRow) {
  const base = { id: row.id, kind: row.kind, createdAt: Number(row.created_at), readAt: numberOrNull(row.read_at) };
  if (row.kind === 'report_outcome') return { ...base, outcome: row.outcome };
  return {
    ...base,
    scope: row.scope,
    until: numberOrNull(row.restriction_until),
    guideline: guidelineFor(row.guideline_key),
    category: row.category,
    legalGround: row.legal_ground,
    message: row.rider_message,
    source: row.source,
    automatedDetection: row.automated_detection,
    outcome: row.outcome,
    appealBy: row.kind === 'account_suspended' || row.kind === 'post_removed'
      ? appealDeadline(base.createdAt) : null,
    appealSubmittedAt: numberOrNull(row.appeal_created_at),
    redress: { ...copy.redress, supportEmail: siteDetails['[support email]'] },
  };
}

export async function noticesForRider(riderId: string) {
  await ensureMigrated();
  const { rows } = await getPool().query<RiderNoticeRow>(
    `SELECT ${riderNoticeFields} FROM decision_notices n LEFT JOIN decision_appeals a ON a.notice_id = n.id
      WHERE n.rider_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT 100`, [riderId],
  );
  return rows.map(riderNotice);
}

export async function markNoticeRead(riderId: string, noticeId: string, now: number): Promise<boolean> {
  if (!NOTICE_ID_RE.test(noticeId)) return false;
  await ensureMigrated();
  const { rowCount } = await getPool().query(
    'UPDATE decision_notices SET read_at = COALESCE(read_at, $3) WHERE rider_id = $1 AND id = $2',
    [riderId, noticeId, now],
  );
  return rowCount === 1;
}

export type AppealSubmission =
  | { ok: true }
  | { ok: false; error: 'not_found' | 'expired' | 'already_submitted' | 'invalid_statement' };

/** Caller establishes a real session or a notice-scoped capability before invoking this operation. */
export async function submitAppeal(
  riderId: string, noticeId: string, rawStatement: string, now: number, scopedToken?: string,
): Promise<AppealSubmission> {
  if (!NOTICE_ID_RE.test(noticeId)) return { ok: false, error: 'not_found' };
  const statement = rawStatement.trim();
  if (!statement || statement.length > 2000) return { ok: false, error: 'invalid_statement' };
  await ensureMigrated();
  return withTransaction(async (client) => {
    if (scopedToken) {
      const scope = await client.query(
        `SELECT 1 FROM users u JOIN decision_appeal_tokens t ON t.notice_id = u.active_suspension_notice_id
          WHERE u.id = $1 AND t.notice_id = $2 AND t.token_hash = $3 AND t.expires_at > $4
            AND u.suspended_at IS NOT NULL AND (u.suspended_until IS NULL OR u.suspended_until > $4)
          FOR UPDATE OF u, t`, [riderId, noticeId, digestToken(scopedToken), now],
      );
      if (!scope.rowCount) return { ok: false, error: 'not_found' };
    }
    const notice = await client.query<{ created_at: string }>(
      `SELECT created_at FROM decision_notices WHERE id = $1 AND rider_id = $2
        AND kind IN ('account_suspended', 'post_removed') FOR UPDATE`, [noticeId, riderId],
    );
    if (!notice.rows[0]) return { ok: false, error: 'not_found' };
    if (now > appealDeadline(Number(notice.rows[0].created_at))) return { ok: false, error: 'expired' };
    const existing = await client.query('SELECT 1 FROM decision_appeals WHERE notice_id = $1', [noticeId]);
    if (existing.rowCount) return { ok: false, error: 'already_submitted' };
    const caseId = randomUUID();
    await client.query(
      `INSERT INTO company_cases (id, kind, title, description, subject_rider_id, created_by, created_at, updated_at)
       VALUES ($1, 'appeal', 'Rider decision appeal', $2, $3, $3, $4, $4)`, [caseId, statement, riderId, now],
    );
    await client.query(
      `INSERT INTO company_case_events (id, case_id, actor_id, event, note, to_value, created_at)
       VALUES ($1, $2, $3, 'created', 'Appeal submitted by rider', 'open', $4)`,
      [randomUUID(), caseId, riderId, now],
    );
    await client.query('INSERT INTO decision_appeals (notice_id, case_id, created_at) VALUES ($1, $2, $3)',
      [noticeId, caseId, now]);
    return { ok: true };
  });
}

type AppealDecisionResult = { ok: true } | {
  ok: false;
  error: 'not_found' | 'stale_case' | 'original_reviewer' | 'invalid_outcome' | 'assigned_to_other';
};

interface DecideAppealInput {
  caseId: string;
  actorId: string;
  actorRole: 'admin' | 'moderator';
  expectedVersion: number;
  outcome: AppealOutcome;
  riderMessage: string;
  auditNote: string;
  shortenedUntil?: number;
  now: number;
}

/** The Staff Hub route must enforce staff permission, MFA and recent reauthentication first. */
export async function decideAppeal(input: DecideAppealInput): Promise<AppealDecisionResult> {
  const { caseId, actorId, actorRole, expectedVersion, outcome, shortenedUntil, now } = input;
  const message = input.riderMessage.trim();
  const note = input.auditNote.trim();
  if (!NOTICE_ID_RE.test(caseId)) return { ok: false, error: 'not_found' };
  if (!['upheld', 'reversed', 'partly_reversed'].includes(outcome) ||
    message.length === 0 || message.length > 750 || note.length === 0 || note.length > 1000 ||
    (outcome === 'partly_reversed' && (!Number.isSafeInteger(shortenedUntil) || shortenedUntil! <= now))) {
    return { ok: false, error: 'invalid_outcome' };
  }
  await ensureMigrated();
  return withTransaction(async (client) => {
    const { rows: [current] } = await client.query<{
      status: string; version: number; assigned_to: string | null; original_actor: string;
      notice_id: string; rider_id: string; kind: 'account_suspended' | 'post_removed'; post_id: string | null;
    }>(
      `SELECT c.status, c.version, c.assigned_to, m.moderator_id AS original_actor,
              n.id AS notice_id, n.rider_id, n.kind, n.post_id
         FROM company_cases c JOIN decision_appeals a ON a.case_id = c.id
         JOIN decision_notices n ON n.id = a.notice_id JOIN moderation_actions m ON m.id = n.moderation_action_id
        WHERE c.id = $1 FOR UPDATE OF c, a`, [caseId],
    );
    if (!current) return { ok: false, error: 'not_found' };
    if (current.original_actor === actorId) return { ok: false, error: 'original_reviewer' };
    if (actorRole !== 'admin' && current.assigned_to && current.assigned_to !== actorId) {
      return { ok: false, error: 'assigned_to_other' };
    }
    if (current.version !== expectedVersion || ['closed', 'resolved'].includes(current.status)) {
      return { ok: false, error: 'stale_case' };
    }

    const scope = current.kind === 'account_suspended' ? 'account' : 'post';
    let until: number | null = null;
    let resultMessage = message;
    if (scope === 'account' && outcome !== 'upheld') {
      const { rows: [account] } = await client.query<{ suspended_until: string | null }>(
        `SELECT suspended_until FROM users WHERE id = $1 AND active_suspension_notice_id = $2
          AND suspended_at IS NOT NULL AND (suspended_until IS NULL OR suspended_until > $3) FOR UPDATE`,
        [current.rider_id, current.notice_id, now],
      );
      if (outcome === 'partly_reversed') {
        if (!account || (account.suspended_until !== null && shortenedUntil! >= Number(account.suspended_until))) {
          return { ok: false, error: 'invalid_outcome' };
        }
        until = shortenedUntil!;
        await client.query('UPDATE users SET suspended_until = $2 WHERE id = $1', [current.rider_id, until]);
      } else if (account) {
        await client.query(`UPDATE users
          SET suspended_at = NULL, suspended_until = NULL, active_suspension_notice_id = NULL WHERE id = $1`,
        [current.rider_id]);
      } else {
        resultMessage += '\n\nThis specific suspension is no longer active. No other suspension was changed.';
      }
    } else if (outcome === 'partly_reversed') {
      return { ok: false, error: 'invalid_outcome' };
    } else if (scope === 'post' && outcome === 'reversed') {
      // The current Social removal pipeline irrevocably deletes the post and queues its media for deletion.
      resultMessage += '\n\nThe original post was deleted and cannot be restored.';
    }

    const actionId = randomUUID();
    await client.query(
      `INSERT INTO moderation_actions (id, moderator_id, target_rider_id, action, note, created_at)
       VALUES ($1, $2, $3, 'appeal_decision', $4, $5)`, [actionId, actorId, current.rider_id, note, now],
    );
    await client.query("UPDATE company_cases SET status = 'resolved', updated_at = $2, version = version + 1 WHERE id = $1", [caseId, now]);
    await client.query(
      `INSERT INTO company_case_events (id, case_id, actor_id, event, note, from_value, to_value, created_at)
       VALUES ($1, $2, $3, 'status', $4, $5, 'resolved', $6)`,
      [randomUUID(), caseId, actorId, note, current.status, now],
    );
    await client.query('UPDATE decision_appeals SET outcome = $2, decided_at = $3 WHERE case_id = $1', [caseId, outcome, now]);
    await recordRestrictionNotice(client, {
      riderId: current.rider_id, actionId, kind: 'appeal_outcome', scope, now, outcome, until,
      source: 'staff',
    });
    await client.query('UPDATE decision_notices SET rider_message = $2 WHERE moderation_action_id = $1', [actionId, resultMessage]);
    return { ok: true };
  });
}

export const riderDecisionsEnabled = (): boolean => process.env.RIDER_DECISIONS_ENABLED === 'true';

/** Only called after valid credentials; rechecks the exact current suspension before minting. */
export async function suspendedNoticeForProof(riderId: string, now: number) {
  await ensureMigrated();
  return withTransaction(async (client) => {
    const { rows: [current] } = await client.query<{ id: string; suspended_until: string | null }>(
      `SELECT active_suspension_notice_id AS id, suspended_until FROM users WHERE id = $1 AND suspended_at IS NOT NULL
        AND active_suspension_notice_id IS NOT NULL AND (suspended_until IS NULL OR suspended_until > $2) FOR UPDATE`,
      [riderId, now],
    );
    if (!current) return null;
    const { rows: [notice] } = await client.query<RiderNoticeRow>(
      `SELECT ${riderNoticeFields} FROM decision_notices n LEFT JOIN decision_appeals a ON a.notice_id = n.id
        WHERE n.id = $1 AND n.rider_id = $2 AND n.kind = 'account_suspended'`, [current.id, riderId],
    );
    if (!notice) return null;
    return { notice: riderNotice({ ...notice, restriction_until: current.suspended_until }), appealToken: await issueAppealToken(client, notice.id, now) };
  });
}

export async function scopedAppealNotice(token: string, noticeId: string, now: number) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !NOTICE_ID_RE.test(noticeId)) return null;
  await ensureMigrated();
  const { rows: [match] } = await getPool().query<RiderNoticeRow & { rider_id: string; suspended_until: string | null }>(
    `SELECT ${riderNoticeFields}, n.rider_id, u.suspended_until FROM decision_notices n
      JOIN decision_appeal_tokens t ON t.notice_id = n.id
      JOIN users u ON u.id = n.rider_id AND u.active_suspension_notice_id = n.id
      LEFT JOIN decision_appeals a ON a.notice_id = n.id
      WHERE n.id = $1 AND n.kind = 'account_suspended' AND t.token_hash = $2 AND t.expires_at > $3
        AND u.suspended_at IS NOT NULL AND (u.suspended_until IS NULL OR u.suspended_until > $3)`,
    [noticeId, digestToken(token), now],
  );
  return match ? { notice: riderNotice({ ...match, restriction_until: match.suspended_until }), riderId: match.rider_id } : null;
}

export function moderationDecisionForm() {
  return riderDecisionsEnabled() ? { guidelines: copy.guidelines } : null;
}

export function parseRiderDecision(input: unknown): RiderDecisionDetails | null {
  if (typeof input !== 'object' || input === null) return null;
  const { guidelineKey, message, legalGround } = input as Record<string, unknown>;
  if (typeof guidelineKey !== 'string' || !guidelineFor(guidelineKey) ||
    typeof message !== 'string' || !message.trim() || message.trim().length > 1000 ||
    (legalGround != null && (typeof legalGround !== 'string' || legalGround.trim().length > 500))) return null;
  const ground = typeof legalGround === 'string' ? legalGround.trim() : '';
  return { guidelineKey, message: message.trim(), ...(ground ? { legalGround: ground } : {}) };
}

export async function staffAppealContext(caseId: string, actorId: string) {
  if (!riderDecisionsEnabled()) return null;
  const { rows: [row] } = await getPool().query<{
    kind: 'account_suspended' | 'post_removed'; moderator_id: string; outcome: AppealOutcome | null;
  }>(
    `SELECT n.kind, m.moderator_id, a.outcome FROM decision_appeals a
      JOIN decision_notices n ON n.id = a.notice_id JOIN moderation_actions m ON m.id = n.moderation_action_id
      WHERE a.case_id = $1`, [caseId],
  );
  return row ? { kind: row.kind, outcome: row.outcome, independentReviewerNeeded: row.moderator_id === actorId } : null;
}
