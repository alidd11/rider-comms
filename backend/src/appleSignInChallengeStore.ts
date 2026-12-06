import type { AppleChallengeStore } from './appleSignInChallenge.ts';

type Row = { id_hash: string; expected_nonce: string; scope_hash: string; expires_at: string | number };
type ChallengeDatabase = {
  query(sql: string, values: Array<string | number>): Promise<{ rows: Row[]; rowCount: number | null }>;
};

/** Dormant schema proposal. Do not add to the live migration registry until the flow and retention are reviewed. */
export { APPLE_SIGN_IN_CHALLENGE_SCHEMA } from './appleSchema.ts';

/** Postgres-backed challenge persistence; the caller supplies an isolated or managed pool. */
export function createPostgresAppleChallengeStore(db: ChallengeDatabase): AppleChallengeStore {
  return {
    async insert(record) {
      await db.query(
        `INSERT INTO apple_sign_in_challenges (id_hash, expected_nonce, scope_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [record.idHash, record.expectedNonce, record.scopeHash, record.expiresAt],
      );
    },
    async find(idHash) {
      const { rows: [row] } = await db.query(
        `SELECT id_hash, expected_nonce, scope_hash, expires_at
         FROM apple_sign_in_challenges
         WHERE id_hash = $1 AND expires_at > FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000)`,
        [idHash],
      );
      if (!row) return undefined;
      const expiresAt = Number(row.expires_at);
      if (!Number.isSafeInteger(expiresAt)) return undefined;
      return { idHash: row.id_hash, expectedNonce: row.expected_nonce, scopeHash: row.scope_hash, expiresAt };
    },
    async consumeIfCurrent(record, now) {
      if (!Number.isSafeInteger(now)) return false;
      // One DELETE is the compare-and-consume boundary shared by all app replicas.
      // Re-check expiry at the database in case a request waited in the pool.
      const { rowCount } = await db.query(
        `DELETE FROM apple_sign_in_challenges
         WHERE id_hash = $1 AND expected_nonce = $2 AND scope_hash = $3
           AND expires_at = $4 AND expires_at > $5
           AND expires_at > FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000)`,
        [record.idHash, record.expectedNonce, record.scopeHash, record.expiresAt, now],
      );
      return rowCount === 1;
    },
  };
}
