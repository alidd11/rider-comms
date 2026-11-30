import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { assertSocialObjectKey } from './socialMediaDeletionOutbox.ts';
import type { NewSocialMedia, SocialPostMedia } from './socialPostStore.ts';
import { requireUploadOwner } from './socialUploadProtocol.ts';
import { SOCIAL_MEDIA_TYPES } from './socialMediaPolicy.ts';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { acceptChunk, beginUpload, uploadStatus, verifiedUploadBytes, UploadProtocolError } from './socialUploadProtocol.ts';
import type { ChunkReceipt, UploadSession } from './socialUploadProtocol.ts';
import type { SocialMediaMime } from './socialMediaPolicy.ts';
import { stageUpload } from './socialMediaProcessor.ts';

/** Private, durable quarantine contract. Calls occur under a manifest row
 * lock; writes must be durable before resolving and purge must be idempotent.
 * No processed-object credentials, serving URLs, or raw bytes in Postgres.
 */
export interface UploadQuarantine {
  write(id: string, receipt: ChunkReceipt, bytes: Uint8Array): Promise<void>;
  read(id: string, receipt: ChunkReceipt): Promise<Uint8Array>;
  purge(id: string): Promise<void>;
}

const MIB = 1024 * 1024;
export const UPLOAD_QUOTA = { accountSessions: 3, accountBytes: 400 * MIB, globalSessions: 16, globalBytes: 1024 * MIB } as const;
export class UploadCapacityError extends Error {
  constructor() { super('upload_capacity'); }
}
export const FINALIZATION_LEASE_MS = 10 * 60_000;
export class UploadFinalizationError extends Error {
  readonly code: 'busy' | 'lease_lost' | 'result_gone' | 'invalid_media' | 'not_eligible' | 'already_finalized';
  constructor(code: UploadFinalizationError['code']) { super('upload_' + code); this.code = code; }
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
type Row = { id: string; owner_id: string | null; mime: SocialMediaMime; total_bytes: number; received_bytes: number;
  receipts: ChunkReceipt[]; expires_at: string; cancelled: boolean;
  finalization_token: string | null; finalization_until: string | null;
  finalized_at: string | null; finalized_media_id: string | null; raw_purged: boolean };
type FinalizationClaim = { kind: 'claimed'; token: string; leaseUntil: number } |
  { kind: 'completed'; media: SocialPostMedia };
async function lockedRow(client: PoolClient, id: string, actor: string): Promise<Row> {
  if (!UUID.test(id)) throw new UploadProtocolError('not_found');
  const { rows } = await client.query<Row>('SELECT * FROM social_upload_sessions WHERE id = $1 AND owner_id = $2 FOR UPDATE', [id, actor]);
  const row = rows[0];
  if (!row || row.cancelled || row.owner_id !== actor) throw new UploadProtocolError('not_found');
  return row;
}
function hasLease(row: Row, now: number): boolean {
  return row.finalization_token !== null && Number(row.finalization_until) > now;
}
function checkLease(row: Row, token: string, now: number): void {
  if (row.finalization_token !== token || !hasLease(row, now) || row.finalized_at !== null)
    throw new UploadFinalizationError('lease_lost');
}

function owned(row: Row | undefined, actor: string): UploadSession {
  if (!row || row.cancelled || row.owner_id !== actor) throw new UploadProtocolError('not_found');
  return { id: row.id, ownerId: actor, mime: row.mime, totalBytes: row.total_bytes,
    receivedBytes: row.received_bytes, receipts: row.receipts, expiresAt: Number(row.expires_at) };
}

function ensureClock(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - FINALIZATION_LEASE_MS)
    throw new RangeError('invalid_finalization_clock');
}
function mediaResult(row: { id: string; kind: 'image' | 'video'; width: number; height: number; duration_ms: number | null }): SocialPostMedia {
  return { id: row.id, kind: row.kind, width: row.width, height: row.height, durationMs: row.duration_ms };
}
async function existingResult(client: PoolClient, row: Row, actor: string): Promise<SocialPostMedia> {
  const { rows } = await client.query('SELECT id, kind, width, height, duration_ms FROM social_media WHERE id = $1 AND owner_id = $2',
    [row.finalized_media_id, actor]);
  if (!rows.length) throw new UploadFinalizationError('result_gone');
  return mediaResult(rows[0]);
}

/** Internal store only. No HTTP handler, worker schedule or production storage
 * initialization yet. A future caller must enforce entitlement and rate limits.
 */
export class SocialUploadSessionStore {
  private readonly quarantine: UploadQuarantine;
  constructor(quarantine: UploadQuarantine) { this.quarantine = quarantine; }

  async start(actor: string, mime: unknown, size: unknown, now = Date.now()) {
    const session = beginUpload(actor, mime, size, now);
    await ensureMigrated();
    return withTransaction(async client => {
      // Serialize all quota reservations across replicas. Expired/cancelled
      // sessions count until their raw bytes have actually been purged.
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('social-upload-capacity-v1', 0))");
      const { rows } = await client.query(
        `SELECT COUNT(*) AS global_count, COALESCE(SUM(total_bytes),0) AS global_bytes,
          COUNT(*) FILTER (WHERE owner_id = $1) AS account_count,
          COALESCE(SUM(total_bytes) FILTER (WHERE owner_id = $1),0) AS account_bytes
         FROM social_upload_sessions WHERE NOT raw_purged`, [actor]);
      const q = rows[0];
      if (Number(q.global_count) >= UPLOAD_QUOTA.globalSessions || Number(q.global_bytes) + session.totalBytes > UPLOAD_QUOTA.globalBytes ||
          Number(q.account_count) >= UPLOAD_QUOTA.accountSessions || Number(q.account_bytes) + session.totalBytes > UPLOAD_QUOTA.accountBytes)
        throw new UploadCapacityError();
      await client.query(`INSERT INTO social_upload_sessions (id, owner_id, mime, total_bytes, expires_at)
        VALUES ($1, $2, $3, $4, $5)`, [session.id, actor, session.mime, session.totalBytes, session.expiresAt]);
      return uploadStatus(session, actor, now);
    });
  }

  async status(id: string, actor: string, now = Date.now()) {
    if (!UUID.test(id)) throw new UploadProtocolError('not_found');
    await ensureMigrated();
    const { rows } = await getPool().query<Row>('SELECT * FROM social_upload_sessions WHERE id = $1 AND owner_id = $2', [id, actor]);
    return uploadStatus(owned(rows[0], actor), actor, now);
  }

  async append(id: string, actor: string, offset: number, bytes: Uint8Array, now?: number) {
    await ensureMigrated();
    return withTransaction(async client => {
      const row = await lockedRow(client, id, actor);
      const clock = now ?? Date.now();
      if (row.finalized_at !== null) throw new UploadFinalizationError('already_finalized');
      if (hasLease(row, clock)) throw new UploadFinalizationError('busy');
      const session = owned(row, actor);
      const accepted = acceptChunk(session, actor, offset, bytes, clock);
      if (!accepted.replay) {
        // A crash before the database commit leaves an unacknowledged slot.
        // It can be rewritten on retry; a committed slot is never rewritten.
        await this.quarantine.write(id, accepted.receipt, bytes);
        await client.query('UPDATE social_upload_sessions SET received_bytes = $2, receipts = $3::jsonb WHERE id = $1',
          [id, accepted.session.receivedBytes, JSON.stringify(accepted.session.receipts)]);
      }
      return uploadStatus(accepted.session, actor, now ?? Date.now());
    });
  }

  /** A bounded private staging operation. The row lock prevents concurrent
   * purge while assembling. Future finalization must acquire its own lease
   * and atomically commit a single processed media result; do not publish here.
   */
  async stage(id: string, actor: string, now?: number, token?: string) {
    await ensureMigrated();
    let staged: Awaited<ReturnType<typeof stageUpload>> | undefined;
    try {
      return await withTransaction(async client => {
        const row = await lockedRow(client, id, actor);
        const clock = now ?? Date.now();
        if (token !== undefined) checkLease(row, token, clock);
        const session = owned(row, actor);
        staged = await stageUpload(verifiedUploadBytes(session, actor,
          receipt => this.quarantine.read(id, receipt), clock), session.totalBytes);
        return { staged, mime: session.mime };
      });
    } catch (error) {
      await staged?.cleanup();
      throw error;
    }
  }

  /** A worker receives an opaque lease only after all bytes are acknowledged.
   * Expired workers cannot commit. Completed retries return the same media ID.
   * The caller still must verify the session, entitlement and posting switch.
   */
  async claimFinalization(id: string, actor: string, now?: number): Promise<FinalizationClaim> {
    await ensureMigrated();
    return withTransaction(async client => {
      const row = await lockedRow(client, id, actor);
      const clock = now ?? Date.now();
      ensureClock(clock);
      const session = owned(row, actor);
      requireUploadOwner(session, actor, clock);
      if (row.finalized_at !== null) return { kind: 'completed', media: await existingResult(client, row, actor) };
      if (session.receivedBytes !== session.totalBytes) throw new UploadProtocolError('incomplete');
      if (hasLease(row, clock)) throw new UploadFinalizationError('busy');
      const token = randomUUID();
      const leaseUntil = Math.min(clock + FINALIZATION_LEASE_MS, session.expiresAt);
      await client.query('UPDATE social_upload_sessions SET finalization_token = $2, finalization_until = $3 WHERE id = $1',
        [id, token, leaseUntil]);
      return { kind: 'claimed', token, leaseUntil };
    });
  }

  async assertFinalizationLease(id: string, actor: string, token: string, now?: number): Promise<void> {
    await ensureMigrated();
    await withTransaction(async client => {
      const row = await lockedRow(client, id, actor);
      const clock = now ?? Date.now();
      requireUploadOwner(owned(row, actor), actor, clock);
      checkLease(row, token, clock);
    });
  }

  /** Only the current worker may release a lease after a recoverable failure. */
  async releaseFinalization(id: string, actor: string, token: string): Promise<boolean> {
    if (!UUID.test(id) || !UUID.test(token)) throw new UploadFinalizationError('lease_lost');
    await ensureMigrated();
    const result = await getPool().query(
      `UPDATE social_upload_sessions SET finalization_token = NULL, finalization_until = NULL
       WHERE id = $1 AND owner_id = $2 AND finalization_token = $3 AND finalized_at IS NULL`,
      [id, actor, token]);
    return result.rowCount === 1;
  }

  /** Trusted worker only: the caller must stage, decode, re-encode, scan,
   * reserve unique processed keys and store the sanitized files first.
   * Never pass client JSON to this method. Each attempt uses distinct keys.
   * Register media, release its deletion reservations and record the result
   * in a single transaction. Cancelled, expired and stale workers cannot commit.
   */
  async commitFinalization(id: string, actor: string, token: string, media: NewSocialMedia, now?: number): Promise<SocialPostMedia> {
    await ensureMigrated();
    return withTransaction(async client => {
      // Lock the account before the session (account deletion uses the user row).
      const account = await client.query(
        'SELECT id FROM users WHERE id = $1 AND email_verified_at IS NOT NULL AND suspended_at IS NULL FOR SHARE', [actor]);
      if (!account.rows.length) throw new UploadFinalizationError('not_eligible');
      const row = await lockedRow(client, id, actor);
      const clock = now ?? Date.now();
      ensureClock(clock);
      requireUploadOwner(owned(row, actor), actor, clock);
      checkLease(row, token, clock);
      const kind = SOCIAL_MEDIA_TYPES[row.mime].kind;
      if (media.kind !== kind || !Number.isSafeInteger(media.width) || media.width < 1 ||
          !Number.isSafeInteger(media.height) || media.height < 1 ||
          !Number.isSafeInteger(media.bytes) || media.bytes < 1 || media.bytes > 80 * MIB ||
          (kind === 'image' ? media.posterKey !== null || media.durationMs !== null || !media.objectKey.endsWith('.jpg')
            : !media.posterKey?.endsWith('.jpg') || !media.objectKey.endsWith('.mp4') ||
              !Number.isSafeInteger(media.durationMs) || Number(media.durationMs) < 1 || Number(media.durationMs) > 60_500))
        throw new UploadFinalizationError('invalid_media');
      const keys = [media.objectKey, ...(media.posterKey ? [media.posterKey] : [])];
      for (const key of keys) assertSocialObjectKey(key);
      // A deletion worker may already have claimed a failed attempt's keys.
      // Only fresh, unclaimed reservations may be adopted by a media row.
      const reserved = await client.query(
        `SELECT object_key FROM social_media_delete_outbox WHERE object_key = ANY($1::text[])
           AND completed_at IS NULL AND lease_token IS NULL AND attempts = 0 AND next_attempt_at > now()
         ORDER BY object_key FOR UPDATE`, [keys]);
      if (reserved.rows.length !== keys.length) throw new UploadFinalizationError('invalid_media');
      const { rows } = await client.query(
        `INSERT INTO social_media (owner_id, kind, object_key, poster_key, width, height, duration_ms, bytes, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, kind, width, height, duration_ms`,
        [actor, kind, media.objectKey, media.posterKey, media.width, media.height, media.durationMs, media.bytes, clock]);
      const result = mediaResult(rows[0]);
      await client.query('DELETE FROM social_media_delete_outbox WHERE object_key = ANY($1::text[])', [keys]);
      await client.query(
        `UPDATE social_upload_sessions SET finalized_at = $2, finalized_media_id = $3,
           finalization_token = NULL, finalization_until = NULL WHERE id = $1`, [id, clock, result.id]);
      return result;
    });
  }

  async cancel(id: string, actor: string): Promise<void> {
    if (!UUID.test(id)) throw new UploadProtocolError('not_found');
    await ensureMigrated();
    await withTransaction(async client => {
      const row = await lockedRow(client, id, actor);
      if (row.finalized_at !== null) throw new UploadFinalizationError('already_finalized');
      await client.query('UPDATE social_upload_sessions SET cancelled = TRUE WHERE id = $1', [id]);
    });
  }

  /** Retryable bounded cleanup. A failed purge retains the reservation and
   * tombstone. Row locks prevent another worker from deleting the same session
   * while an append/stage is active. Account deletion nulls the owner via FK.
   */
  async sweep(now = Date.now(), limit = 8): Promise<{ purged: number; deferred: number }> {
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 16)
      throw new RangeError('invalid_upload_sweep');
    await ensureMigrated();
    const candidates = await getPool().query<{ id: string }>(
      `SELECT id FROM social_upload_sessions
       WHERE (cancelled OR owner_id IS NULL OR expires_at <= $1 OR (finalized_at IS NOT NULL AND NOT raw_purged))
       AND (finalization_until IS NULL OR finalization_until <= $1)
       ORDER BY expires_at, id LIMIT $2`, [now, limit]);
    let purged = 0, deferred = 0;
    for (const { id } of candidates.rows) {
      try {
        const removed = await withTransaction(async client => {
          const { rows } = await client.query<Row>(
            `SELECT * FROM social_upload_sessions WHERE id = $1 AND
             (cancelled OR owner_id IS NULL OR expires_at <= $2 OR (finalized_at IS NOT NULL AND NOT raw_purged))
             AND (finalization_until IS NULL OR finalization_until <= $2) FOR UPDATE SKIP LOCKED`, [id, now]);
          const row = rows[0];
          if (!row) return false;
          if (!row.raw_purged) await this.quarantine.purge(id);
          if (row.finalized_at !== null && row.owner_id !== null && !row.cancelled && Number(row.expires_at) > now) {
            // Retain only the result until the original session expiry.
            await client.query("UPDATE social_upload_sessions SET raw_purged = TRUE, receipts = '[]'::jsonb WHERE id = $1", [id]);
          } else {
            await client.query('DELETE FROM social_upload_sessions WHERE id = $1', [id]);
          }
          return true;
        });
        if (removed) purged++;
        else deferred++;
      } catch { deferred++; }
    }
    return { purged, deferred };
  }
}
