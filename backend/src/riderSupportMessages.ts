import { SUPPORT_INBOX_NOTICE_SUBJECT, supportInboxNoticeText } from '@rider-comms/shared';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash } from './authStore.ts';
import { STAFF_REAUTH_WINDOW_MS } from './routes/context.ts';
import { getPool, withTransaction } from './db.ts';
import type { CaseKind, CaseStatus } from './companyCaseStore.ts';
import type { StaffRole } from './staffRoles.ts';
import { parseSupportReplyDraft, supportReplyRecipient } from './supportReplyPolicy.ts';
import { validateSupportReplyReview } from './supportReplyPreparation.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ENVELOPE_PREFIX = 28;
const NOTICE_TTL_MS = 5 * 60_000;

export function canonicalCaseOrigin(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && value === url.origin && !url.port ? value : null;
  } catch {
    return null;
  }
}

type Binding = { caseId: string; riderId: string; reference: string; preparationId: string };
const additionalData = ({ caseId, riderId, reference, preparationId }: Binding, kind: 'staff' | 'rider') =>
  Buffer.from(JSON.stringify([kind === 'staff' ? 'rider-support-message-v1' : 'rider-support-follow-up-v1', caseId, riderId, reference, preparationId]));

function seal(key: Buffer, binding: Binding, body: string, kind: 'staff' | 'rider' = 'staff'): Buffer {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(additionalData(binding, kind));
  const encrypted = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
}

function open(key: Buffer, binding: Binding, envelope: Buffer, kind: 'staff' | 'rider' = 'staff'): string | null {
  if (envelope.length <= ENVELOPE_PREFIX) return null;
  try {
    const cipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(0, 12));
    cipher.setAAD(additionalData(binding, kind));
    cipher.setAuthTag(envelope.subarray(12, ENVELOPE_PREFIX));
    const body = Buffer.concat([cipher.update(envelope.subarray(ENVELOPE_PREFIX)), cipher.final()]).toString('utf8');
    return parseSupportReplyDraft(body) === body ? body : null;
  } catch {
    return null;
  }
}

export async function privateStaffAccess(
  client: PoolClient, actorId: string, tokenHash: string, assignedTo: string | null,
): Promise<{ role: 'support' | 'admin' } | { error: 'not_found' | 'staff_session_required' | 'reauth_required' }> {
    const { rows: actors } = await client.query<{ is_admin: boolean }>(
      'SELECT is_admin FROM users WHERE id = $1 AND suspended_at IS NULL FOR SHARE', [actorId]);
    if (!actors[0]) return { error: 'not_found' } as const;
    const { rows: roles } = await client.query<{ role: StaffRole }>(
      'SELECT role FROM staff_roles WHERE rider_id = $1 FOR SHARE', [actorId]);
    const role = actors[0].is_admin ? 'admin' : roles[0]?.role;
    if ((role !== 'admin' && role !== 'support') || (assignedTo && assignedTo !== actorId)) {
      return { error: 'not_found' } as const;
    }
    // Do not rely on the dashboard guard's memory cache: verify active MFA
    // enrollment and this exact persisted bearer session under row locks
    // before the same transaction can access participant content.
    const { rows: sessions } = await client.query<{ mfa_ok: boolean; reauth_ok: boolean }>(`
      SELECT COALESCE(s.mfa_verified_at >= to_timestamp(m.enabled_at / 1000.0)
        AND s.mfa_verified_at <= clock_timestamp(), false) AS mfa_ok,
        COALESCE(s.reauthenticated_at > clock_timestamp() - ($3::bigint * interval '1 millisecond')
        AND s.reauthenticated_at <= clock_timestamp(), false) AS reauth_ok
      FROM account_sessions s
      JOIN staff_mfa m ON m.rider_id = s.user_id AND m.enabled_at IS NOT NULL
      WHERE s.token_hash = $1 AND s.user_id = $2 AND s.expires_at > clock_timestamp()
      FOR SHARE OF s, m`, [tokenHash, actorId, STAFF_REAUTH_WINDOW_MS]);
    if (!sessions[0]?.mfa_ok) return { error: 'staff_session_required' } as const;
    if (!sessions[0].reauth_ok) return { error: 'reauth_required' } as const;
  return { role } as const;
}

/** Internal fixture service, not constructed by production startup. The future
 * caller supplies the authenticated actor and its bearer token; MFA and fresh
 * password confirmation are rechecked durably at publication. This module never sends mail or creates audiences. */
export function createRiderSupportMessageStore(
  keys?: { encryption: Buffer; review: Buffer },
  fixture?: { approvedCaseOrigin: string },
) {
  if (!keys || keys.encryption.length !== 32 || keys.review.length !== 32 || keys.encryption.equals(keys.review) ||
      new Set(keys.encryption).size < 2 || new Set(keys.review).size < 2) return null;
  const encryption = Buffer.from(keys.encryption);
  const review = Buffer.from(keys.review);
  const caseOrigin = canonicalCaseOrigin(fixture?.approvedCaseOrigin);
  // Process-local proof, minted only after a successful commit by this store.
  // Nothing about the rider or case is serialized into the receipt itself.
  const noticeReceipts = new WeakMap<object, { reference: string; preparationId: string; publishedAt: number }>();

  function routeFingerprint(preparationId: string, riderId: string, email: string): Buffer {
    return createHmac('sha256', review).update(JSON.stringify(
      ['private-support-notice-v1', caseOrigin, preparationId, riderId, email],
    )).digest();
  }

  async function changeAudience(input: { actorId: string; sessionToken: string; caseId: string; version: number;
    action: 'share' | 'withdraw' }) {
    if (!UUID.test(input.caseId) || !Number.isSafeInteger(input.version) || input.version <= 0 ||
        !input.sessionToken || input.sessionToken.length > 256) return { error: 'not_found' } as const;
    return withTransaction(async (client) => {
      const { rows: [item] } = await client.query<{ version: number; status: CaseStatus;
        assigned_to: string | null; subject_rider_id: string | null }>(`
        SELECT version, status, assigned_to, subject_rider_id FROM company_cases
        WHERE id = $1 AND kind = 'support' FOR UPDATE`, [input.caseId]);
      if (!item?.subject_rider_id) return { error: 'not_found' } as const;
      const staff = await privateStaffAccess(client, input.actorId, sessionTokenHash(input.sessionToken), item.assigned_to);
      if ('error' in staff) return staff;
      if (item.version !== input.version) return { error: 'stale_case' } as const;
      const now = Date.now();
      if (input.action === 'share') {
        const rider = await client.query(`SELECT 1 FROM users WHERE id = $1 AND email IS NOT NULL
          AND email_verified_at IS NOT NULL AND suspended_at IS NULL FOR SHARE`, [item.subject_rider_id]);
        if (!rider.rowCount || item.status === 'closed' || item.status === 'resolved') return { error: 'not_found' } as const;
        const shared = await client.query(`INSERT INTO rider_support_case_audience (reference, case_id, rider_id, visible_since)
          VALUES ($1, $2, $3, $4) ON CONFLICT (case_id) DO NOTHING`,
        [randomUUID(), input.caseId, item.subject_rider_id, now]);
        if (!shared.rowCount) return { error: 'case_sharing_conflict' } as const;
      } else {
        const withdrawn = await client.query(`UPDATE rider_support_case_audience
          SET withdrawn_at = GREATEST(visible_since, $2) WHERE case_id = $1 AND withdrawn_at IS NULL`, [input.caseId, now]);
        if (!withdrawn.rowCount) return { error: 'not_found' } as const;
      }
      const note = input.action === 'share' ? 'Enabled private replies for the linked rider.' : 'Withdrew private rider access.';
      await client.query(`INSERT INTO company_case_events (id, case_id, actor_id, event, note, created_at)
        VALUES ($1, $2, $3, 'note', $4, $5)`, [randomUUID(), input.caseId, input.actorId, note, now]);
      await client.query('UPDATE company_cases SET version = version + 1, updated_at = $2 WHERE id = $1', [input.caseId, now]);
      return { state: input.action === 'share' ? 'shared' : 'withdrawn' } as const;
    });
  }

  async function publishInternal(input: {
    actorId: string; sessionToken: string; caseId: string; version: number; preparationId: string; reference: string;
    message: unknown; reviewToken: unknown; confirmed: unknown; now: number;
  }, stageNotice: boolean) {
    if (input.confirmed !== true) return { error: 'confirmation_required' } as const;
    if (typeof input.sessionToken !== 'string' || input.sessionToken.length < 1 || input.sessionToken.length > 256) {
      return { error: 'staff_session_required' } as const;
    }
    const tokenHash = sessionTokenHash(input.sessionToken);
    const message = parseSupportReplyDraft(input.message);
    if (!message || ![input.caseId, input.preparationId, input.reference].every((id) => UUID.test(id)) ||
        !Number.isSafeInteger(input.now) || input.now <= 0 ||
        !Number.isSafeInteger(input.version) || input.version <= 0) return { error: 'invalid_request' } as const;

    return withTransaction(async (client) => {
      const { rows: cases } = await client.query<{ version: number; kind: CaseKind; status: CaseStatus;
        assigned_to: string | null; subject_rider_id: string | null }>(`
        SELECT version, kind, status, assigned_to, subject_rider_id
        FROM company_cases WHERE id = $1 AND kind = 'support' FOR UPDATE`, [input.caseId]);
      const item = cases[0];
      if (!item || !item.subject_rider_id) return { error: 'not_found' } as const;
      const staff = await privateStaffAccess(client, input.actorId, tokenHash, item.assigned_to);
      if ('error' in staff) return staff;
      const { role } = staff;
      if (item.version !== input.version) return { error: 'stale_case' } as const;
      const { rows: riders } = await client.query<{ id: string; email: string | null; verified: boolean }>(`
        SELECT id, email, email_verified_at IS NOT NULL AS verified FROM users
        WHERE id = $1 AND suspended_at IS NULL FOR SHARE`, [item.subject_rider_id]);
      const rider = riders[0];
      const email = supportReplyRecipient({ kind: item.kind, status: item.status, assignedTo: item.assigned_to,
        subjectRiderId: item.subject_rider_id }, { id: input.actorId, role },
      rider ? { riderId: rider.id, email: rider.email, emailVerified: rider.verified } : null);
      if (!email || !rider) return { error: 'not_found' } as const;

      const audience = await client.query(`SELECT 1 FROM rider_support_case_audience
        WHERE reference = $1 AND case_id = $2 AND rider_id = $3
          AND withdrawn_at IS NULL AND visible_since <= $4 FOR SHARE`,
      [input.reference, input.caseId, rider.id, input.now]);
      if (!audience.rowCount) return { error: 'not_found' } as const;
      const fingerprint = validateSupportReplyReview(review, { caseId: input.caseId, version: item.version,
        actorId: input.actorId, riderId: rider.id, email, message }, input.reviewToken, input.now);
      if (!fingerprint) return { error: 'reply_review_required' } as const;
      const prepared = await client.query(`SELECT 1 FROM support_reply_preparations
        WHERE id = $1 AND case_id = $2 AND case_version = $3 AND actor_id = $4
          AND rider_id = $5 AND review_fingerprint = $6 FOR SHARE`, [
        input.preparationId, input.caseId, item.version, input.actorId, rider.id, fingerprint,
      ]);
      if (!prepared.rowCount) return { error: 'not_found' } as const;

      const encrypted = seal(encryption, { ...input, riderId: rider.id }, message);
      const inserted = await client.query(`INSERT INTO rider_support_published_messages
        (preparation_id, audience_reference, published_at, sealed_body) VALUES ($1, $2, $3, $4)
        ON CONFLICT (preparation_id) DO NOTHING`, [input.preparationId, input.reference, input.now, encrypted]);
      if (inserted.rowCount) {
        // Append the case event in the same transaction; duplicate attempts
        // never create one. No message, recipient, reference or tokens.
        await client.query(`INSERT INTO company_case_events
          (id, case_id, actor_id, event, note, created_at)
          VALUES ($1, $2, $3, 'support_reply_published', 'Published a private rider reply.', $4)`,
        [randomUUID(), input.caseId, input.actorId, input.now]);
        if (stageNotice) {
          await client.query(`INSERT INTO support_notification_fixture_outbox (preparation_id, routing_fingerprint)
            VALUES ($1, $2)`, [input.preparationId, routeFingerprint(input.preparationId, rider.id, email)]);
        }
        return { state: 'published' } as const;
      }
      const alreadyPublished = await client.query(`SELECT 1 FROM rider_support_published_messages
        WHERE preparation_id = $1 AND audience_reference = $2`, [input.preparationId, input.reference]);
      return alreadyPublished.rowCount ? { state: 'already_published' } as const : { error: 'not_found' } as const;
    });
  }

  const publish = (input: Parameters<typeof publishInternal>[0]) => publishInternal(input, false);

  async function publishForNotice(input: Parameters<typeof publish>[0]) {
    if (!caseOrigin) return { error: 'notification_unavailable' } as const;
    const snapshot = { ...input };
    const result = await publishInternal(snapshot, true);
    if (!('state' in result) || result.state !== 'published') return result;
    const receipt = Object.freeze({});
    noticeReceipts.set(receipt, { reference: snapshot.reference, preparationId: snapshot.preparationId, publishedAt: snapshot.now });
    return { state: 'published', receipt } as const;
  }

  /** Content builder only: no recipient, credentials, sender or transport. */
  async function buildNotification(receipt: object) {
    const prepared = noticeReceipts.get(receipt);
    const now = Date.now();
    if (!caseOrigin || !prepared || prepared.publishedAt > now || prepared.publishedAt <= now - NOTICE_TTL_MS) {
      return null;
    }
    // Consume proof before I/O so concurrent consumers cannot both succeed.
    noticeReceipts.delete(receipt);
    const visible = await getPool().query(`SELECT 1 FROM rider_support_published_messages m
      JOIN support_reply_preparations p ON p.id = m.preparation_id
      JOIN rider_support_case_audience a ON a.reference = m.audience_reference
        AND a.case_id = p.case_id AND a.rider_id = p.rider_id
      JOIN company_cases c ON c.id = a.case_id AND c.kind = 'support' AND c.subject_rider_id = a.rider_id
      JOIN users u ON u.id = a.rider_id AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL
      WHERE m.preparation_id = $1 AND a.reference = $2 AND a.withdrawn_at IS NULL
        AND m.published_at = $3 AND a.visible_since <= m.published_at`,
    [prepared.preparationId, prepared.reference, prepared.publishedAt]);
    if (!visible.rowCount) return null;
    return notificationCopy(caseOrigin);
  }

  function notificationCopy(origin: string) {
    return { subject: SUPPORT_INBOX_NOTICE_SUBJECT, text: supportInboxNoticeText(origin) };
  }

  /** Single foreground rehearsal using an explicitly injected fake function.
   * A provider exception or undefined disposition is terminal unknown, not a
   * retry. A crash leaving a claimed record also never permits a replay. */
  async function dispatchFixtureNotice(preparationId: string, fakeDispatch: (
    data: Readonly<{ to: string; subject: string; text: string; idempotencyKey: string }>
  ) => Promise<'accepted' | 'refused' | 'unknown'>) {
    if (!caseOrigin || !UUID.test(preparationId) || typeof fakeDispatch !== 'function') return 'unavailable';
    const now = Date.now();
    const claim = await withTransaction(async (client) => {
      const { rows: [outbox] } = await client.query<{ routing_fingerprint: Buffer; state: string }>(`
        SELECT routing_fingerprint, state FROM support_notification_fixture_outbox
        WHERE preparation_id = $1 FOR UPDATE`, [preparationId]);
      if (!outbox || outbox.state !== 'pending') return null;
      const { rows: [target] } = await client.query<{ email: string; rider_id: string }>(`
        SELECT u.email, a.rider_id
        FROM rider_support_published_messages m
        JOIN support_reply_preparations p ON p.id = m.preparation_id
        JOIN rider_support_case_audience a ON a.reference = m.audience_reference
          AND a.case_id = p.case_id AND a.rider_id = p.rider_id
        JOIN company_cases c ON c.id = a.case_id AND c.kind = 'support' AND c.subject_rider_id = a.rider_id
        JOIN users u ON u.id = a.rider_id AND u.email IS NOT NULL AND u.email_verified_at IS NOT NULL
          AND u.suspended_at IS NULL
        WHERE m.preparation_id = $1 AND a.withdrawn_at IS NULL AND a.visible_since <= m.published_at
          AND m.published_at <= $2
        FOR SHARE OF m, p, a, c, u`, [preparationId, now]);
      const allowed = target && timingSafeEqual(outbox.routing_fingerprint,
        routeFingerprint(preparationId, target.rider_id, target.email.trim()));
      await client.query('UPDATE support_notification_fixture_outbox SET state = $2 WHERE preparation_id = $1',
        [preparationId, allowed ? 'claimed' : 'suppressed']);
      return allowed ? target : null;
    });
    if (!claim) return 'unavailable';
    let result: 'accepted' | 'refused' | 'unknown' = 'unknown';
    try {
      const disposition = await fakeDispatch(Object.freeze({ to: claim.email.trim(),
        ...notificationCopy(caseOrigin), idempotencyKey: 'private-support-notice:' + preparationId }));
      if (disposition === 'accepted' || disposition === 'refused') result = disposition;
    } catch {
      // Do not log provider errors, which can contain recipient details.
    }
    await getPool().query(`UPDATE support_notification_fixture_outbox SET state = $2
      WHERE preparation_id = $1 AND state = 'claimed'`, [preparationId, result]);
    return result;
  }

  /** The reference is an identifier, never a credential. Recheck current
   * membership on every read and return only explicitly published content. */
  async function readThread(input: { riderId: string; reference: string; now: number; sessionToken?: string }) {
    if (!UUID.test(input.reference) || !Number.isSafeInteger(input.now) || input.now <= 0) return null;
    const token = input.sessionToken === undefined ? null : sessionTokenHash(input.sessionToken);
    const { rows } = await getPool().query<{ case_id: string; visible_since: string; follow_up_available: boolean; preparation_id: string | null;
      published_at: string | null; sealed_body: Buffer | null }>(`
      SELECT a.case_id, a.visible_since, c.status NOT IN ('closed', 'resolved') AS follow_up_available,
        m.preparation_id, m.published_at, m.sealed_body
      FROM rider_support_case_audience a
      JOIN company_cases c ON c.id = a.case_id AND c.kind = 'support' AND c.subject_rider_id = a.rider_id
      JOIN users u ON u.id = a.rider_id AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL
      LEFT JOIN LATERAL (
        SELECT published.preparation_id, published.published_at, published.sealed_body
        FROM rider_support_published_messages published
        JOIN support_reply_preparations p ON p.id = published.preparation_id AND p.case_id = a.case_id
          AND p.rider_id = a.rider_id
        WHERE published.audience_reference = a.reference AND published.published_at BETWEEN a.visible_since AND $3
        ORDER BY published.published_at DESC, published.preparation_id DESC LIMIT 20
      ) m ON TRUE
      WHERE a.reference = $1 AND a.rider_id = $2 AND a.withdrawn_at IS NULL AND a.visible_since <= $3
        AND ($4::text IS NULL OR EXISTS (
          SELECT 1 FROM account_sessions s WHERE s.user_id = a.rider_id AND s.token_hash = $4
          AND s.expires_at > clock_timestamp()))
      ORDER BY m.published_at DESC, m.preparation_id DESC`, [input.reference, input.riderId, input.now, token]);
    if (!rows.length) return null;
    const messages: { publishedAt: number; message: string }[] = [];
    for (const row of rows) {
      if (!row.preparation_id || !row.published_at || !row.sealed_body) continue;
      const message = open(encryption, { ...input, caseId: row.case_id, preparationId: row.preparation_id }, row.sealed_body);
      // Do not silently omit an unreadable stored message or reveal internals.
      if (message === null) return null;
      messages.push({ publishedAt: Number(row.published_at), message });
    }
    return { availableSince: Number(rows[0]!.visible_since), messages, followUpAvailable: rows[0]!.follow_up_available };
  }

  async function listThreads(riderId: string, sessionToken: string) {
    if (!sessionToken || sessionToken.length > 256) return [];
    const { rows } = await getPool().query<{ reference: string; updated_at: string }>(`
      SELECT a.reference, MAX(m.published_at) AS updated_at
      FROM rider_support_case_audience a
      JOIN company_cases c ON c.id = a.case_id AND c.kind = 'support' AND c.subject_rider_id = a.rider_id
      JOIN users u ON u.id = a.rider_id AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL
      JOIN account_sessions s ON s.user_id = a.rider_id AND s.token_hash = $2 AND s.expires_at > clock_timestamp()
      JOIN rider_support_published_messages m ON m.audience_reference = a.reference
      JOIN support_reply_preparations p ON p.id = m.preparation_id AND p.case_id = a.case_id AND p.rider_id = a.rider_id
      WHERE a.rider_id = $1 AND a.withdrawn_at IS NULL
        AND m.published_at BETWEEN a.visible_since AND (extract(epoch FROM clock_timestamp()) * 1000)::bigint
      GROUP BY a.reference ORDER BY MAX(m.published_at) DESC, a.reference LIMIT 20`, [riderId, sessionTokenHash(sessionToken)]);
    return rows.map((row) => ({ reference: row.reference, updatedAt: Number(row.updated_at) }));
  }

  async function read(input: Parameters<typeof readThread>[0]) {
    return (await readThread(input))?.messages ?? null;
  }

  /** Fixture-only rider write; the reference alone confers no access. */
  async function submitFollowUp(input: { reference: string; riderId: string; sessionToken: string;
    submissionId: unknown; message: unknown }) {
    const message = parseSupportReplyDraft(input.message);
    if (!message || typeof input.submissionId !== 'string' || !UUID.test(input.submissionId) ||
      !UUID.test(input.reference) || !input.sessionToken || input.sessionToken.length > 256) {
      return { error: 'invalid_follow_up' } as const;
    }
    const { reference, riderId, submissionId } = input;
    const tokenHash = sessionTokenHash(input.sessionToken);
    return withTransaction(async (client) => {
      const { rows: [scope] } = await client.query<{ case_id: string; created_at: string }>(`
        SELECT a.case_id, (extract(epoch FROM clock_timestamp()) * 1000)::bigint AS created_at
        FROM rider_support_case_audience a
        JOIN company_cases c ON c.id = a.case_id AND c.kind = 'support' AND c.subject_rider_id = a.rider_id
          AND c.status NOT IN ('closed', 'resolved')
        JOIN users u ON u.id = a.rider_id AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL
        JOIN account_sessions s ON s.user_id = a.rider_id AND s.token_hash = $3 AND s.expires_at > clock_timestamp()
        WHERE a.reference = $1 AND a.rider_id = $2 AND a.withdrawn_at IS NULL
          AND a.visible_since <= (extract(epoch FROM clock_timestamp()) * 1000)::bigint
        FOR UPDATE OF a FOR SHARE OF c, u, s`, [reference, riderId, tokenHash]);
      if (!scope) return { error: 'not_found' } as const;
      const binding = { reference, riderId, caseId: scope.case_id, preparationId: submissionId };
      const { rows: [prior] } = await client.query<{ sealed_body: Buffer }>(`
        SELECT sealed_body FROM rider_support_fixture_follow_ups
        WHERE audience_reference = $1 AND submission_id = $2`, [reference, submissionId]);
      if (prior) {
        return open(encryption, binding, prior.sealed_body, 'rider') === message
          ? { state: 'already_submitted' } as const : { error: 'submission_conflict' } as const;
      }
      const now = Number(scope.created_at);
      const { rows: [limits] } = await client.query<{ total: number; recent: number }>(`
        SELECT count(*)::int AS total,
          (count(*) FILTER (WHERE created_at > $2))::int AS recent
        FROM rider_support_fixture_follow_ups WHERE audience_reference = $1`, [reference, now - 60_000]);
      if (limits!.total >= 20) return { error: 'follow_up_limit_reached' } as const;
      if (limits!.recent >= 5) return { error: 'rate_limited' } as const;
      await client.query(`INSERT INTO rider_support_fixture_follow_ups
        (audience_reference, submission_id, created_at, sealed_body) VALUES ($1, $2, $3, $4)`,
      [reference, submissionId, now, seal(encryption, binding, message, 'rider')]);
      return { state: 'submitted' } as const;
    });
  }

  async function staffReadFollowUps(input: { caseId: string; actorId: string; sessionToken: string }) {
    if (!UUID.test(input.caseId) || !input.sessionToken || input.sessionToken.length > 256) return { error: 'not_found' } as const;
    return withTransaction(async (client) => {
      const { caseId, actorId, sessionToken } = input;
      const { rows: [item] } = await client.query<{ assigned_to: string | null; subject_rider_id: string | null }>(
        "SELECT assigned_to, subject_rider_id FROM company_cases WHERE id = $1 AND kind = 'support' FOR SHARE", [caseId],
      );
      if (!item?.subject_rider_id) return { error: 'not_found' } as const;
      const staff = await privateStaffAccess(client, actorId, sessionTokenHash(sessionToken), item.assigned_to);
      if ('error' in staff) return staff;
      const { rows } = await client.query<{ reference: string; submission_id: string | null; created_at: string | null; sealed_body: Buffer | null }>(`
        SELECT a.reference, follow_up.submission_id, follow_up.created_at, follow_up.sealed_body
        FROM rider_support_case_audience a
        JOIN users u ON u.id = a.rider_id AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL
        LEFT JOIN LATERAL (
          SELECT f.submission_id, f.created_at, f.sealed_body FROM rider_support_fixture_follow_ups f
          WHERE f.audience_reference = a.reference AND f.created_at >= a.visible_since
          ORDER BY f.created_at DESC, f.submission_id DESC LIMIT 20
        ) follow_up ON TRUE
        WHERE a.case_id = $1 AND a.rider_id = $2 AND a.withdrawn_at IS NULL
          AND a.visible_since <= (extract(epoch FROM clock_timestamp()) * 1000)::bigint
        ORDER BY follow_up.created_at DESC, follow_up.submission_id DESC
        FOR SHARE OF a, u`, [caseId, item.subject_rider_id]);
      if (!rows.length) return { error: 'not_found' } as const;
      const items: { createdAt: number; message: string }[] = [];
      for (const row of rows) {
        if (!row.submission_id || !row.created_at || !row.sealed_body) continue;
        const message = open(encryption, { caseId, riderId: item.subject_rider_id,
          reference: row.reference, preparationId: row.submission_id }, row.sealed_body, 'rider');
        if (message === null) return { error: 'not_found' } as const;
        items.push({ createdAt: Number(row.created_at), message });
      }
      return { items };
    });
  }

  return { changeAudience, listThreads, publish, read, readThread, publishForNotice, buildNotification, dispatchFixtureNotice, submitFollowUp, staffReadFollowUps };
}
