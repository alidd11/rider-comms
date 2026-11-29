import type { PoolClient } from 'pg';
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
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
type Row = { id: string; owner_id: string | null; mime: SocialMediaMime; total_bytes: number; received_bytes: number;
  receipts: ChunkReceipt[]; expires_at: string; cancelled: boolean };

function owned(row: Row | undefined, actor: string): UploadSession {
  if (!row || row.cancelled || row.owner_id !== actor) throw new UploadProtocolError('not_found');
  return { id: row.id, ownerId: actor, mime: row.mime, totalBytes: row.total_bytes,
    receivedBytes: row.received_bytes, receipts: row.receipts, expiresAt: Number(row.expires_at) };
}

async function locked(client: PoolClient, id: string, actor: string): Promise<UploadSession> {
  if (!UUID.test(id)) throw new UploadProtocolError('not_found');
  const { rows } = await client.query<Row>('SELECT * FROM social_upload_sessions WHERE id = $1 AND owner_id = $2 FOR UPDATE', [id, actor]);
  return owned(rows[0], actor);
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
         FROM social_upload_sessions`, [actor]);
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
      const session = await locked(client, id, actor);
      const accepted = acceptChunk(session, actor, offset, bytes, now ?? Date.now());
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
  async stage(id: string, actor: string, now?: number) {
    await ensureMigrated();
    let staged: Awaited<ReturnType<typeof stageUpload>> | undefined;
    try {
      return await withTransaction(async client => {
        const session = await locked(client, id, actor);
        staged = await stageUpload(verifiedUploadBytes(session, actor,
          receipt => this.quarantine.read(id, receipt), now ?? Date.now()), session.totalBytes);
        return { staged, mime: session.mime };
      });
    } catch (error) {
      await staged?.cleanup();
      throw error;
    }
  }

  async cancel(id: string, actor: string): Promise<void> {
    if (!UUID.test(id)) throw new UploadProtocolError('not_found');
    await ensureMigrated();
    const result = await getPool().query('UPDATE social_upload_sessions SET cancelled = TRUE WHERE id = $1 AND owner_id = $2', [id, actor]);
    if (!result.rowCount) throw new UploadProtocolError('not_found');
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
      'SELECT id FROM social_upload_sessions WHERE cancelled OR owner_id IS NULL OR expires_at <= $1 ORDER BY expires_at, id LIMIT $2', [now, limit]);
    let purged = 0, deferred = 0;
    for (const { id } of candidates.rows) {
      try {
        const removed = await withTransaction(async client => {
          const { rows } = await client.query(
            `SELECT id FROM social_upload_sessions WHERE id = $1 AND
             (cancelled OR owner_id IS NULL OR expires_at <= $2) FOR UPDATE SKIP LOCKED`, [id, now]);
          if (!rows.length) return false;
          await this.quarantine.purge(id);
          await client.query('DELETE FROM social_upload_sessions WHERE id = $1', [id]);
          return true;
        });
        if (removed) purged++;
        else deferred++;
      } catch { deferred++; }
    }
    return { purged, deferred };
  }
}
