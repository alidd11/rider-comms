import { randomUUID } from 'node:crypto';
import { getPool, withTransaction } from './db.ts';
import type { CaseKind, CaseStatus } from './companyCaseStore.ts';
import type { StaffRole } from './staffRoles.ts';
import { parseSupportReplyDraft, supportReplyRecipient } from './supportReplyPolicy.ts';
import { issueSupportReplyDispatchGrant } from './supportReplyDispatchGrant.ts';
import { supportReplyPreparationKey, validateSupportReplyReview } from './supportReplyPreparation.ts';

export type SupportReplyDeliveryOutcome = 'not_attempted' | 'provider_accepted' | 'provider_refused' | 'unknown';
type DeliveryState = 'claimed' | SupportReplyDeliveryOutcome;

/** Internal groundwork only. No route or transport calls this module. A later
 * caller must require fresh staff session and explicit confirmation. */
export async function claimReviewedSupportReply(input: {
  preparationId: string; caseId: string; expectedVersion: number; actorId: string;
  message: unknown; reviewToken: unknown; now: number;
}, env: NodeJS.ProcessEnv = process.env) {
  const key = supportReplyPreparationKey(env);
  if (env.BTS_SUPPORT_REPLY_DELIVERY_ENABLED !== 'true' || !key) return { error: 'disabled' } as const;
  const message = parseSupportReplyDraft(input.message);
  if (!message) return { error: 'invalid_reply_message' } as const;
  const claimed = await withTransaction(async (client) => {
    // Same case → rider order as preparation. Do not fetch internal notes.
    const { rows: cases } = await client.query<{ version: number; kind: CaseKind; status: CaseStatus;
      assigned_to: string | null; subject_rider_id: string | null }>(`SELECT version, kind, status, assigned_to, subject_rider_id
      FROM company_cases WHERE id = $1 AND kind = 'support' FOR UPDATE`, [input.caseId]);
    const item = cases[0];
    if (!item) return { error: 'not_found' } as const;
    if (item.version !== input.expectedVersion) return { error: 'stale_case' } as const;
    // Check authoritative actor permissions again, without trusting a caller-supplied role.
    const { rows: reviewers } = await client.query<{ is_admin: boolean; suspended_at: unknown }>(
      'SELECT is_admin, suspended_at FROM users WHERE id = $1 FOR SHARE', [input.actorId]);
    const actor = reviewers[0];
    if (!actor || actor.suspended_at !== null) return { error: 'not_found' } as const;
    const { rows: roles } = await client.query<{ role: StaffRole }>(
      'SELECT role FROM staff_roles WHERE rider_id = $1 FOR SHARE', [input.actorId]);
    const role = actor.is_admin ? 'admin' : roles[0]?.role;
    if (role !== 'admin' && role !== 'support') return { error: 'not_found' } as const;
    const { rows: riders } = await client.query<{ id: string; email: string | null; verified: boolean }>(
      'SELECT id, email, (email_verified_at IS NOT NULL) AS verified FROM users WHERE id = $1 FOR SHARE',
      [item.subject_rider_id],
    );
    const rider = riders[0];
    const email = supportReplyRecipient({ kind: item.kind, status: item.status, assignedTo: item.assigned_to,
      subjectRiderId: item.subject_rider_id }, { id: input.actorId, role },
    rider ? { riderId: rider.id, email: rider.email, emailVerified: rider.verified } : null);
    if (!email || !rider) return { error: 'reply_preview_unavailable' } as const;
    const fingerprint = validateSupportReplyReview(key, { caseId: input.caseId, version: item.version, actorId: input.actorId,
      riderId: rider.id, email, message }, input.reviewToken, input.now);
    if (!fingerprint) return { error: 'reply_review_required' } as const;
    const { rows: preparations } = await client.query<{ id: string }>(`SELECT id FROM support_reply_preparations
      WHERE id = $1 AND case_id = $2 AND case_version = $3 AND actor_id = $4 AND rider_id = $5 AND review_fingerprint = $6`,
    [input.preparationId, input.caseId, item.version, input.actorId, rider.id, fingerprint]);
    if (!preparations[0]) return { error: 'not_found' } as const;

    const attemptId = randomUUID();
    const { rowCount } = await client.query(`INSERT INTO support_reply_delivery_claims (preparation_id, attempt_id, claimed_at)
      VALUES ($1, $2, $3) ON CONFLICT (preparation_id) DO NOTHING`, [input.preparationId, attemptId, input.now]);
    if (rowCount) return { state: 'claimed', acquired: true, attemptId, email } as const;
    const { rows } = await client.query<{ state: DeliveryState }>(
      'SELECT state FROM support_reply_delivery_claims WHERE preparation_id = $1', [input.preparationId]);
    return rows[0] ? { state: rows[0].state, acquired: false } as const : { error: 'not_found' } as const;
  });
  if (!claimed.acquired) return claimed;
  const { email, ...safe } = claimed;
  // Issue only after the winning transaction commits. This ephemeral grant
  // cannot be reconstructed from JSON or reused after a transport attempt.
  return { ...safe, grant: issueSupportReplyDispatchGrant({ attemptId: safe.attemptId,
    caseReference: input.caseId, recipient: email, message, expiresAt: input.now + 30_000 }) };
}

/** Only the holder of the matching attempt may record a completion. An
 * ambiguous result or abandoned attempt is terminal, never auto-retried.
 * Provider acceptance is never called device/email delivery. */
export async function settleSupportReplyAttempt(input: {
  preparationId: string; attemptId: string; now: number;
} & ({ outcome: 'provider_accepted'; providerId: string } | { outcome: Exclude<SupportReplyDeliveryOutcome, 'provider_accepted'> })): Promise<boolean> {
  const { rowCount } = await getPool().query(`UPDATE support_reply_delivery_claims
    SET state = $3, finished_at = $4, provider_message_id = $5 WHERE preparation_id = $1 AND attempt_id = $2
    AND state = 'claimed' AND claimed_at <= $4`, [input.preparationId, input.attemptId, input.outcome, input.now,
    input.outcome === 'provider_accepted' ? input.providerId : null]);
  return rowCount === 1;
}

const ABANDONED_CLAIM_MS = 15 * 60_000;

/** For later reconciliation tooling only: quarantine a stale claim. No
 * automatic retry or automatic worker is wired; the provider may have it. */
export async function markAbandonedSupportReplyUnknown(preparationId: string, now: number): Promise<boolean> {
  const { rowCount } = await getPool().query(`UPDATE support_reply_delivery_claims
    SET state = 'unknown', finished_at = $2 WHERE preparation_id = $1 AND state = 'claimed'
    AND claimed_at <= $3`, [preparationId, now, now - ABANDONED_CLAIM_MS]);
  return rowCount === 1;
}


/** Case reader sees status and timestamps only, including after a case closes.
 * The database resolves the current support/admin role and case assignment;
 * the HTTP caller is still responsible for session/MFA checks. */
export async function readSupportReplyStatuses(caseId: string, actorId: string) {
  const { rows } = await getPool().query<{ id: string | null;
    state: DeliveryState | 'prepared_not_sent' | 'private_published';
    prepared_at: string | null; finished_at: string | null; published_at: string | null;
    notice_state: 'pending' | 'claimed' | 'suppressed' | 'accepted' | 'refused' | 'unknown' | null }>(`
    SELECT p.id,
      CASE WHEN m.preparation_id IS NOT NULL THEN 'private_published'
        ELSE COALESCE(d.state, 'prepared_not_sent') END AS state,
      p.prepared_at, d.finished_at, m.published_at, o.state AS notice_state
    FROM company_cases c
    JOIN users actor ON actor.id = $2 AND actor.suspended_at IS NULL
    LEFT JOIN staff_roles sr ON sr.rider_id = actor.id
    LEFT JOIN support_reply_preparations p ON p.case_id = c.id
    LEFT JOIN support_reply_delivery_claims d ON d.preparation_id = p.id
    LEFT JOIN rider_support_published_messages m ON m.preparation_id = p.id
    LEFT JOIN support_notification_fixture_outbox o ON o.preparation_id = m.preparation_id
    WHERE c.id = $1 AND c.kind = 'support' AND (actor.is_admin OR sr.role = 'support')
      AND (c.assigned_to IS NULL OR c.assigned_to = actor.id)
    ORDER BY p.prepared_at DESC NULLS LAST, p.id DESC LIMIT 20`, [caseId, actorId]);
  if (!rows.length) return null;
  return rows.filter((row) => row.id !== null).map((row) => ({ id: row.id, state: row.state,
    preparedAt: Number(row.prepared_at), finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    // A private publication and its generic notice are a different channel
    // from the legacy email-reply rehearsal. Never imply delivery, and do
    // not expose recipient, sealed body, audience or provider identifiers.
    ...(row.state === 'private_published' ? {
      publishedAt: Number(row.published_at), noticeState: row.notice_state ?? 'not_staged',
    } : {}),
  }));
}
