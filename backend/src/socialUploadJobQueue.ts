import { randomUUID } from 'node:crypto';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { UploadProtocolError } from './socialUploadProtocol.ts';
import { UploadFinalizationError } from './socialUploadSessionStore.ts';
import type { SocialUploadSessionStore } from './socialUploadSessionStore.ts';
import { finalizeSocialUpload } from './socialUploadFinalizer.ts';
import { SocialMediaIntakeError } from './socialMediaIntake.ts';
import { SocialMediaProcessingError } from './socialMediaProcessor.ts';
import type { SocialMediaService } from './socialMediaService.ts';
import type { SocialPostMedia, SocialPostStore } from './socialPostStore.ts';
import { isMediaSessionId } from './socialMediaService.ts';
import { TERMS_VERSION } from './authStore.ts';
import type { AuthStore } from './authStore.ts';
import { appSwitches } from './appSwitches.ts';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const UPLOAD_JOB_LEASE_MS = 15 * 60_000;
export const UPLOAD_JOB_MAX_ATTEMPTS = 3;
type FailureCode = 'media_rejected' | 'invalid_media' | 'not_eligible' | 'processing_failed';
export type UploadJobStatus =
  | { state: 'queued' | 'processing' }
  | { state: 'completed'; media: SocialPostMedia }
  | { state: 'failed'; error: FailureCode | 'result_gone' };
type JobRow = {
  upload_id: string; owner_id: string; requesting_session_id: string;
  attempts: number; lease_token: string | null; lease_until: string | null;
  failure_code: FailureCode | null; finalized_at: string | null; finalized_media_id: string | null;
  media_id: string | null; media_kind: 'image' | 'video'; width: number; height: number; duration_ms: number | null;
};
export type UploadJobClaim = { id: string; actor: string; sessionId: string; token: string; attempts: number; leaseUntil: number };
function validClock(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - UPLOAD_JOB_LEASE_MS)
    throw new RangeError('invalid_upload_job_clock');
}
const STATUS_SQL = `SELECT j.*, s.owner_id, s.finalized_at, s.finalized_media_id,
  m.id AS media_id, m.kind AS media_kind, m.width, m.height, m.duration_ms
  FROM social_upload_jobs j JOIN social_upload_sessions s ON s.id = j.upload_id
  LEFT JOIN social_media m ON m.id = s.finalized_media_id AND m.owner_id = s.owner_id
  WHERE s.id = $1 AND s.owner_id = $2 AND NOT s.cancelled AND s.expires_at > $3`;
function jobStatus(row: JobRow | undefined, now: number): UploadJobStatus {
  if (!row) throw new UploadProtocolError('not_found');
  if (row.finalized_at !== null) return row.media_id
    ? { state: 'completed', media: { id: row.media_id, kind: row.media_kind, width: row.width, height: row.height, durationMs: row.duration_ms } }
    : { state: 'failed', error: 'result_gone' };
  if (row.failure_code) return { state: 'failed', error: row.failure_code };
  if (row.lease_token && Number(row.lease_until) > now) return { state: 'processing' };
  if (row.attempts >= UPLOAD_JOB_MAX_ATTEMPTS) return { state: 'failed', error: 'processing_failed' };
  return { state: 'queued' };
}

/** Internal queue, no scheduler or live endpoint. No bearer tokens, raw media
 * or object keys are persisted in jobs. The original authorized session ID
 * is fixed at enqueue and must be revalidated by the trusted worker.
 */
export class SocialUploadJobQueue {
  async enqueue(id: string, actor: string, sessionId: string, now = Date.now()): Promise<UploadJobStatus> {
    validClock(now);
    if (!UUID.test(id) || !isMediaSessionId(sessionId)) throw new UploadProtocolError('not_found');
    await ensureMigrated();
    return withTransaction(async client => {
      const { rows } = await client.query(
        `SELECT received_bytes, total_bytes FROM social_upload_sessions
         WHERE id = $1 AND owner_id = $2 AND NOT cancelled AND expires_at > $3 FOR UPDATE`, [id, actor, now]);
      if (!rows[0]) throw new UploadProtocolError('not_found');
      if (rows[0].received_bytes !== rows[0].total_bytes) throw new UploadProtocolError('incomplete');
      await client.query(
        `INSERT INTO social_upload_jobs (upload_id, requesting_session_id, available_at)
         VALUES ($1, $2, $3) ON CONFLICT (upload_id) DO NOTHING`, [id, sessionId, now]);
      const result = await client.query<JobRow>(STATUS_SQL, [id, actor, now]);
      return jobStatus(result.rows[0], now);
    });
  }

  async status(id: string, actor: string, now = Date.now()): Promise<UploadJobStatus> {
    validClock(now);
    if (!UUID.test(id)) throw new UploadProtocolError('not_found');
    await ensureMigrated();
    const { rows } = await getPool().query<JobRow>(STATUS_SQL, [id, actor, now]);
    return jobStatus(rows[0], now);
  }

  /** Claim one eligible job atomically. Expired leases can be recovered by a
   * different worker. A live finalization lease prevents premature reclaim.
   * One invocation never starts a second transcode while the first runs.
   */
  async claim(now = Date.now()): Promise<UploadJobClaim | null> {
    validClock(now);
    await ensureMigrated();
    const token = randomUUID();
    const { rows } = await getPool().query(
      `WITH candidate AS (
        SELECT j.upload_id, s.owner_id, s.expires_at
        FROM social_upload_jobs j JOIN social_upload_sessions s ON s.id = j.upload_id
        WHERE j.failure_code IS NULL AND j.attempts < $1 AND j.available_at <= $2
          AND (j.lease_until IS NULL OR j.lease_until <= $2)
          AND s.owner_id IS NOT NULL AND NOT s.cancelled AND s.expires_at > $2
          AND s.finalized_at IS NULL AND (s.finalization_until IS NULL OR s.finalization_until <= $2)
        ORDER BY j.available_at, j.upload_id FOR UPDATE OF j SKIP LOCKED LIMIT 1
      )
      UPDATE social_upload_jobs j SET lease_token = $3, lease_until = LEAST(candidate.expires_at, $4),
        attempts = j.attempts + 1 FROM candidate WHERE j.upload_id = candidate.upload_id
      RETURNING j.upload_id, candidate.owner_id, j.requesting_session_id, j.attempts, j.lease_until`,
      [UPLOAD_JOB_MAX_ATTEMPTS, now, token, now + UPLOAD_JOB_LEASE_MS]);
    const row = rows[0];
    return row ? { id: row.upload_id, actor: row.owner_id, sessionId: row.requesting_session_id,
      token, attempts: row.attempts, leaseUntil: Number(row.lease_until) } : null;
  }

  async assertLease(job: UploadJobClaim, now = Date.now()): Promise<void> {
    validClock(now);
    const { rowCount } = await getPool().query(
      `SELECT 1 FROM social_upload_jobs j JOIN social_upload_sessions s ON s.id = j.upload_id
       WHERE j.upload_id = $1 AND j.lease_token = $2 AND j.lease_until > $3
         AND s.owner_id = $4 AND NOT s.cancelled AND s.expires_at > $3 AND s.finalized_at IS NULL`,
      [job.id, job.token, now, job.actor]);
    if (!rowCount) throw new UploadFinalizationError('lease_lost');
  }

  /** A terminal rejection never retries automatically. Transient failures
   * back off; the job remains owner-scoped and expires with its upload.
   * Never update a replacement worker's lease.
   */
  async settle(job: UploadJobClaim, failure: FailureCode | null, now = Date.now()): Promise<boolean> {
    validClock(now);
    const result = await getPool().query(
      `UPDATE social_upload_jobs j SET lease_token = NULL, lease_until = NULL,
        failure_code = CASE WHEN s.finalized_at IS NOT NULL THEN NULL
          WHEN $3::text IS NOT NULL THEN $3 WHEN j.attempts >= $4 THEN 'processing_failed' ELSE NULL END,
        available_at = $5
       FROM social_upload_sessions s WHERE j.upload_id = s.id AND j.upload_id = $1
         AND j.lease_token = $2 AND j.lease_until > $6`,
      [job.id, job.token, failure, UPLOAD_JOB_MAX_ATTEMPTS, now + 30_000 * job.attempts, now]);
    return result.rowCount === 1;
  }
}

/** Build authorization from server-owned dependencies, not a request body or
 * a captured bearer token. A signed-out initiating session cannot finish.
 * Posting pauses are transient; the eventual scheduler should not claim
 * while paused, so a maintenance pause does not exhaust the retry budget.
 */
export function queuedUploadAuthorization(
  auth: Pick<AuthStore, 'isSessionActive'>,
  entitled: (actor: string) => boolean,
  postingEnabled: () => boolean,
): (actor: string, sessionId: string) => Promise<void> {
  return async (actor, sessionId) => {
    if (!entitled(actor) || !(await auth.isSessionActive(actor, sessionId)))
      throw new UploadFinalizationError('not_eligible');
    const result = await getPool().query(
      'SELECT 1 FROM users WHERE id = $1 AND email_verified_at IS NOT NULL AND terms_version = $2 AND suspended_at IS NULL',
      [actor, TERMS_VERSION]);
    if (!result.rowCount) throw new UploadFinalizationError('not_eligible');
    if (!postingEnabled() || !(await appSwitches.isOn('social_posting')))
      throw new Error('social_posting_disabled');
  };
}

/** Trusted worker entry point, deliberately not scheduled in production.
 * The authorization callback checks current session, entitlement, account
 * and posting switch using server-owned state, never a client token.
 * Return only whether work was claimed; owner status comes from the database.
 */
export async function processOneSocialUploadJob(
  queue: SocialUploadJobQueue, sessions: SocialUploadSessionStore, posts: SocialPostStore,
  media: SocialMediaService, authorize: (actor: string, sessionId: string) => Promise<void>,
): Promise<boolean> {
  const job = await queue.claim();
  if (!job) return false;
  let failure: FailureCode | null = null;
  try {
    await finalizeSocialUpload(sessions, posts, media, job.actor, job.id, async () => {
      await queue.assertLease(job);
      await authorize(job.actor, job.sessionId);
    });
  } catch (error) {
    if (error instanceof SocialMediaIntakeError)
      failure = error.code === 'media_rejected' ? 'media_rejected' : 'invalid_media';
    else if (error instanceof SocialMediaProcessingError && (error.code === 'invalid_media' || error.code === 'media_too_long'))
      failure = 'invalid_media';
    else if (error instanceof UploadFinalizationError && error.code === 'not_eligible')
      failure = 'not_eligible';
    else if (error instanceof UploadProtocolError && error.code === 'corrupt_chunk')
      failure = 'invalid_media';
  }
  await queue.settle(job, failure);
  return true;
}
