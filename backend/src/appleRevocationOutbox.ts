import { randomUUID } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AppleIdentityService } from './appleIdentity.ts';
import { openAppleRefreshToken } from './appleRefreshToken.ts';

type Query = Pick<PoolClient, 'query'>;
type Job = { client_id: string; subject: string; sealed_refresh_credential: string; attempts: number };
const LEASE_MS = 120_000;
const RETRY_CAP_MS = 60 * 60_000;

export { APPLE_REVOCATION_SCHEMA } from './appleSchema.ts';

/** Used inside the same transaction that deletes the account, never after it. */
export async function queueAppleRevocation(db: Query, riderId: string): Promise<void> {
  await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [riderId]);
  await db.query(
    `INSERT INTO apple_revocation_outbox (client_id, subject, sealed_refresh_credential, next_attempt)
       SELECT client_id, subject, sealed_refresh_credential, $2 FROM apple_account_identities
       WHERE rider_id = $1
       ON CONFLICT (client_id, subject) DO NOTHING`, [riderId, Date.now()],
  );
}

/** One bounded worker iteration; pass a real provider only on an approved environment. */
export async function runAppleRevocation(
  db: Query, provider: Pick<AppleIdentityService, 'revoke'>, clientId: string, key: KeyObject, now = Date.now(),
): Promise<'idle' | 'revoked' | 'retry'> {
  const lease = randomUUID();
  const { rows: [job] } = await db.query<Job>(
    `UPDATE apple_revocation_outbox AS jobs SET lease_id = $2, lease_until = $3
     FROM (
       SELECT client_id, subject FROM apple_revocation_outbox
       WHERE client_id = $1 AND next_attempt <= $4 AND (lease_until IS NULL OR lease_until <= $4)
       ORDER BY next_attempt, subject LIMIT 1 FOR UPDATE SKIP LOCKED
     ) due WHERE jobs.client_id = due.client_id AND jobs.subject = due.subject
     RETURNING jobs.client_id, jobs.subject, jobs.sealed_refresh_credential, jobs.attempts`,
    [clientId, lease, now + LEASE_MS, now],
  );
  if (!job) return 'idle';
  try {
    await provider.revoke(openAppleRefreshToken(key, { clientId, subject: job.subject }, job.sealed_refresh_credential));
  } catch {
    const retryAt = now + Math.min(RETRY_CAP_MS, 30_000 * 2 ** Math.min(20, job.attempts));
    await db.query(
      `UPDATE apple_revocation_outbox SET attempts = attempts + 1, next_attempt = $4, lease_id = NULL, lease_until = NULL
       WHERE client_id = $1 AND subject = $2 AND lease_id = $3`, [clientId, job.subject, lease, retryAt],
    );
    return 'retry';
  }
  await db.query(
    'DELETE FROM apple_revocation_outbox WHERE client_id = $1 AND subject = $2 AND lease_id = $3',
    [clientId, job.subject, lease],
  );
  return 'revoked';
}
