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

export type StaffMfaInventory = {
  total: number;
  enabled: number;
  pending: number;
  legacy: number;
  encrypted: number;
  unknown: number;
};

/** Inventory formats before any key is provisioned. Only aggregate counts
 * leave PostgreSQL; no credentials or enrolment identifiers are selected.
 * Format counts are not cryptographic validation (use check with the key). */
export async function inventoryStaffMfaInTransaction(client: PoolClient): Promise<StaffMfaInventory> {
  await client.query("SET LOCAL lock_timeout = '3s'");
  await client.query("SET LOCAL statement_timeout = '15s'");
  const { rows } = await client.query<{
    total: string; enabled: string; pending: string; legacy: string; encrypted: string; unknown: string;
  }>(`SELECT count(*)::text AS total,
    count(*) FILTER (WHERE enabled_at IS NOT NULL)::text AS enabled,
    count(*) FILTER (WHERE enabled_at IS NULL)::text AS pending,
    count(*) FILTER (WHERE secret LIKE 'plain:%')::text AS legacy,
    count(*) FILTER (WHERE secret LIKE 'v1:%')::text AS encrypted,
    count(*) FILTER (WHERE secret NOT LIKE 'plain:%' AND secret NOT LIKE 'v1:%')::text AS unknown
    FROM staff_mfa`);
  const row = rows[0];
  if (!row) throw new Error('mfa_inventory_unavailable');
  return { total: Number(row.total), enabled: Number(row.enabled), pending: Number(row.pending),
    legacy: Number(row.legacy), encrypted: Number(row.encrypted), unknown: Number(row.unknown) };
}

export function inventoryStaffMfa(): Promise<StaffMfaInventory> {
  return withTransaction(inventoryStaffMfaInTransaction, 'BEGIN READ ONLY');
}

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
  const expected = new Map<string, string>();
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
      expected.set(row.rider_id, sealed);
    } else {
      expected.set(row.rider_id, row.secret);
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
    // Verify the actual stored values, not just row counts or the locally
    // generated ciphertext. All expected values have already authenticated
    // under the current key. Detect any changed/missing/unexpected record
    // (including a trigger silently retaining the previous-key ciphertext).
    const persisted = await client.query<{ rider_id: string; secret: string }>(
      'SELECT rider_id, secret FROM staff_mfa ORDER BY rider_id LIMIT $1', [MAX_ROWS + 1],
    );
    if (persisted.rows.length !== expected.size || persisted.rows.some(
      (row) => expected.get(row.rider_id) !== row.secret,
    )) throw new Error('mfa_migration_incomplete');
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
