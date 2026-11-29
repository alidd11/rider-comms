import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolClient } from 'pg';
import { resetDbForTests, withTransaction } from '../src/db.ts';
import { openSecret, sealSecret } from '../src/staffMfa.ts';
import { migrateStaffMfaInTransaction } from '../src/staffMfaMigration.ts';

const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const key = Buffer.alloc(32, 7).toString('base64');

describe('staff MFA bulk migration', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const previous = process.env.STAFF_MFA_ENCRYPTION_KEY;
  before(() => { process.env.STAFF_MFA_ENCRYPTION_KEY = key; });
  after(async () => {
    if (previous === undefined) delete process.env.STAFF_MFA_ENCRYPTION_KEY;
    else process.env.STAFF_MFA_ENCRYPTION_KEY = previous;
    await resetDbForTests();
  });

  // A transaction-local temporary table shadows the real staff_mfa table.
  // No real user identities or enrolments are needed, even on a shared test DB.
  async function fixture(client: PoolClient): Promise<void> {
    await client.query(`CREATE TEMP TABLE staff_mfa (
      rider_id text PRIMARY KEY, secret text NOT NULL, enabled_at bigint,
      last_step bigint, recovery_hashes text[] NOT NULL
    ) ON COMMIT DROP`);
    await client.query(
      'INSERT INTO staff_mfa VALUES ($1,$2,100,9,ARRAY[$3]), ($4,$5,NULL,NULL,ARRAY[]::text[]), ($6,$7,200,10,ARRAY[$3])',
      ['a', 'plain:' + seed, 'synthetic-hash', 'b', 'plain:' + seed, 'c', sealSecret(seed)],
    );
  }

  const snapshot = async (client: PoolClient) => (await client.query<{
    rider_id: string; secret: string; enabled_at: string | null; last_step: string | null; recovery_hashes: string[];
  }>('SELECT * FROM staff_mfa ORDER BY rider_id')).rows;

  it('preflights without writes, upgrades enabled and pending records, preserves metadata and is idempotent', async () => {
    await withTransaction(async (client) => {
      await fixture(client);
      const beforeRows = await snapshot(client);
      assert.deepEqual(await migrateStaffMfaInTransaction(client, 'check'),
        { total: 3, legacy: 2, encrypted: 1, migrated: 0, remainingLegacy: 2, previousKey: 0, remainingPreviousKey: 0 });
      assert.deepEqual(await snapshot(client), beforeRows);
      assert.deepEqual(await migrateStaffMfaInTransaction(client, 'apply'),
        { total: 3, legacy: 2, encrypted: 1, migrated: 2, remainingLegacy: 0, previousKey: 0, remainingPreviousKey: 0 });
      const afterRows = await snapshot(client);
      for (const [index, row] of afterRows.entries()) {
        assert.match(row.secret, /^v1:/);
        assert.equal(openSecret(row.secret), seed);
        assert.deepEqual({ ...row, secret: beforeRows[index]!.secret }, beforeRows[index]);
      }
      assert.equal(afterRows[2]!.secret, beforeRows[2]!.secret);
      assert.deepEqual(await migrateStaffMfaInTransaction(client, 'apply'),
        { total: 3, legacy: 0, encrypted: 3, migrated: 0, remainingLegacy: 0, previousKey: 0, remainingPreviousKey: 0 });
      assert.deepEqual(await snapshot(client), afterRows);
    });
  });

  it('rejects a wrong key before any legacy writes', async () => {
    await withTransaction(async (client) => {
      await fixture(client);
      const beforeRows = await snapshot(client);
      process.env.STAFF_MFA_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString('base64');
      try {
        await assert.rejects(migrateStaffMfaInTransaction(client, 'apply'), /mfa_migration_unreadable_record/);
        assert.deepEqual(await snapshot(client), beforeRows);
      } finally {
        process.env.STAFF_MFA_ENCRYPTION_KEY = key;
      }
    });
  });

  it('rotates previous-key records and plaintext in the same transaction, then verifies with only the new key', async () => {
    await withTransaction(async (client) => {
      await fixture(client);
      const beforeRows = await snapshot(client);
      const nextKey = Buffer.alloc(32, 9).toString('base64');
      const oldPrevious = process.env.STAFF_MFA_PREVIOUS_ENCRYPTION_KEY;
      try {
        process.env.STAFF_MFA_PREVIOUS_ENCRYPTION_KEY = key;
        process.env.STAFF_MFA_ENCRYPTION_KEY = nextKey;
        assert.deepEqual(await migrateStaffMfaInTransaction(client, 'check'),
          { total: 3, legacy: 2, encrypted: 1, migrated: 0, remainingLegacy: 2, previousKey: 1, remainingPreviousKey: 1 });
        assert.deepEqual(await snapshot(client), beforeRows);
        assert.deepEqual(await migrateStaffMfaInTransaction(client, 'apply'),
          { total: 3, legacy: 2, encrypted: 1, migrated: 3, remainingLegacy: 0, previousKey: 1, remainingPreviousKey: 0 });
        delete process.env.STAFF_MFA_PREVIOUS_ENCRYPTION_KEY;
        const afterRows = await snapshot(client);
        for (const [index, row] of afterRows.entries()) {
          assert.equal(openSecret(row.secret), seed);
          assert.notEqual(row.secret, beforeRows[index]!.secret);
          assert.deepEqual({ ...row, secret: beforeRows[index]!.secret }, beforeRows[index]);
        }
        assert.deepEqual(await migrateStaffMfaInTransaction(client, 'check'),
          { total: 3, legacy: 0, encrypted: 3, migrated: 0, remainingLegacy: 0, previousKey: 0, remainingPreviousKey: 0 });
      } finally {
        process.env.STAFF_MFA_ENCRYPTION_KEY = key;
        if (oldPrevious === undefined) delete process.env.STAFF_MFA_PREVIOUS_ENCRYPTION_KEY;
        else process.env.STAFF_MFA_PREVIOUS_ENCRYPTION_KEY = oldPrevious;
      }
    });
  });

  it('rolls back a partially attempted conversion when a later write fails', async () => {
    await withTransaction(async (client) => {
      await fixture(client);
      // Deliberately fail the second write, after the first write succeeded.
      await client.query("ALTER TABLE staff_mfa ADD CHECK (rider_id <> 'b' OR secret LIKE 'plain:%')");
      const beforeRows = await snapshot(client);
      await client.query('SAVEPOINT migration_attempt');
      await assert.rejects(migrateStaffMfaInTransaction(client, 'apply'));
      await client.query('ROLLBACK TO SAVEPOINT migration_attempt');
      assert.deepEqual(await snapshot(client), beforeRows);
    });
  });
});
