import type { PoolClient } from 'pg';
import { withTransaction } from './db.ts';
import { inspectSecret, sealSecret } from './staffMfa.ts';

export type StaffMfaMigrationMode = 'check' | 'apply';
export type StaffMfaMigrationCounts = {
  total: number;
  legacy: number;
  encrypted: number;
  migrated: number;
  remainingLegacy: number;
  previousKey: number;
  remainingPreviousKey: number;
};

const MAX_ROWS = 5000;

/** Run only inside a transaction. A table lock excludes enrolment, reset and
 * verification writes during the preflight and conversion. Never log rows,
 * identifiers, plaintext seeds or ciphertext. The caller owns rollback. */
export async function migrateStaffMfaInTransaction(
  client: PoolClient, mode: StaffMfaMigrationMode,
): Promise<StaffMfaMigrationCounts> {
  if (mode !== 'check' && mode !== 'apply') throw new Error('mfa_migration_invalid_mode');
  // Validate the configured key even when there are no enrolments.
  sealSecret('migration-key-check');
  await client.query("SET LOCAL lock_timeout = '3s'");
  await client.query("SET LOCAL statement_timeout = '15s'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
  await client.query('LOCK TABLE staff_mfa IN SHARE ROW EXCLUSIVE MODE');
  const { rows } = await client.query<{ rider_id: string; secret: string }>(
    'SELECT rider_id, secret FROM staff_mfa ORDER BY rider_id LIMIT $1', [MAX_ROWS + 1],
  );
  if (rows.length > MAX_ROWS) throw new Error('mfa_migration_row_limit');

  const updates: { riderId: string; sealed: string }[] = [];
  let encrypted = 0;
  let legacy = 0;
  let previousKey = 0;
  // Validate every existing ciphertext against the configured key before
  // making any writes. Reject unexpected seed formats rather than silently
  // damaging a live enrolment. Current enrolments use 20-byte base32 seeds.
  for (const row of rows) {
    if (!row.secret.startsWith('plain:') && !row.secret.startsWith('v1:')) {
      throw new Error('mfa_migration_invalid_record');
    }
    let record: ReturnType<typeof inspectSecret>;
    try {
      record = inspectSecret(row.secret);
    } catch {
      throw new Error('mfa_migration_unreadable_record');
    }
    if (!/^[A-Z2-7]{32}$/.test(record.seed)) throw new Error('mfa_migration_invalid_seed');
    if (record.key === 'legacy') legacy += 1;
    else encrypted += 1;
    if (record.key === 'previous') previousKey += 1;
    if (record.key !== 'current') {
      const sealed = sealSecret(record.seed);
      const verified = inspectSecret(sealed);
      if (verified.seed !== record.seed || verified.key !== 'current') throw new Error('mfa_migration_roundtrip_failed');
      updates.push({ riderId: row.rider_id, sealed });
    }
  }
  if (mode === 'apply') {
    for (const update of updates) {
      const result = await client.query(
        'UPDATE staff_mfa SET secret = $2 WHERE rider_id = $1',
        [update.riderId, update.sealed],
      );
      if (result.rowCount !== 1) throw new Error('mfa_migration_concurrent_change');
    }
    const remaining = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM staff_mfa WHERE secret LIKE 'plain:%'",
    );
    if (remaining.rows[0]?.count !== '0') throw new Error('mfa_migration_incomplete');
  }
  const migrated = mode === 'apply' ? updates.length : 0;
  return { total: rows.length, legacy, encrypted, migrated,
    remainingLegacy: mode === 'apply' ? 0 : legacy,
    previousKey, remainingPreviousKey: mode === 'apply' ? 0 : previousKey };
}

/** Explicit operator action only; never called by application startup. */
export function migrateStaffMfa(mode: StaffMfaMigrationMode): Promise<StaffMfaMigrationCounts> {
  return withTransaction((client) => migrateStaffMfaInTransaction(client, mode));
}
