import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { getPool, resetDbForTests, withTransaction } from '../src/db.ts';
import { openSecret, sealSecret } from '../src/staffMfa.ts';
import { inventoryStaffMfaInTransaction, migrateStaffMfaInTransaction } from '../src/staffMfaMigration.ts';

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

  it('inventories formats and enrolment states without an encryption key or record changes', async () => {
    await withTransaction(async (client) => {
      await fixture(client);
      await client.query("INSERT INTO staff_mfa VALUES ('d', 'unknown-format', NULL, NULL, ARRAY[]::text[])");
      const beforeRows = await snapshot(client);
      const previousKey = process.env.STAFF_MFA_ENCRYPTION_KEY;
      try {
        delete process.env.STAFF_MFA_ENCRYPTION_KEY;
        assert.deepEqual(await inventoryStaffMfaInTransaction(client),
          { total: 4, enabled: 2, pending: 2, legacy: 2, encrypted: 1, unknown: 1 });
        assert.deepEqual(await snapshot(client), beforeRows);
      } finally {
        if (previousKey === undefined) delete process.env.STAFF_MFA_ENCRYPTION_KEY;
        else process.env.STAFF_MFA_ENCRYPTION_KEY = previousKey;
      }
    });
  });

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

  it('detects an apparently successful write that did not persist the expected ciphertext', async () => {
    await withTransaction(async (client) => {
      await fixture(client);
      await client.query(`CREATE FUNCTION pg_temp.retain_mfa_secret() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          NEW.secret := OLD.secret;
          RETURN NEW;
        END;
      $$`);
      await client.query(`CREATE TRIGGER retain_mfa_secret BEFORE UPDATE ON staff_mfa
        FOR EACH ROW EXECUTE FUNCTION pg_temp.retain_mfa_secret()`);
      const beforeRows = await snapshot(client);
      await client.query('SAVEPOINT migration_attempt');
      await assert.rejects(migrateStaffMfaInTransaction(client, 'apply'), /mfa_migration_incomplete/);
      await client.query('ROLLBACK TO SAVEPOINT migration_attempt');
      assert.deepEqual(await snapshot(client), beforeRows);
      await client.query('DROP TRIGGER retain_mfa_secret ON staff_mfa');
      await client.query('DROP FUNCTION pg_temp.retain_mfa_secret()');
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

// The operator CLI itself, as a separate process against a throwaway schema
// that shadows staff_mfa through search_path. Synthetic rows only.
describe('staff MFA migration CLI', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const schema = `mfa_cli_${process.pid}`;
  const appName = `${schema}_cli`;
  const script = fileURLToPath(new URL('../scripts/staff-mfa-migration.ts', import.meta.url));
  const legacy = 'plain:' + seed;
  const pool = () => getPool();

  function cliUrl(): string {
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    url.searchParams.set('application_name', appName);
    return url.toString();
  }

  function runCli(args: string[]): { exit: Promise<number | null>; kill: () => boolean; stdout: () => string; stderr: () => string } {
    const child = spawn(process.execPath, ['--experimental-strip-types', script, ...args], {
      env: { ...process.env, DATABASE_URL: cliUrl(), STAFF_MFA_ENCRYPTION_KEY: key },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    return { exit: once(child, 'exit').then(([code]) => code as number | null), kill: () => child.kill('SIGKILL'), stdout: () => out, stderr: () => err };
  }

  const secrets = async () => (await pool().query<{ secret: string }>(`SELECT secret FROM ${schema}.staff_mfa ORDER BY rider_id`)).rows.map((r) => r.secret);

  before(async () => {
    await pool().query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await pool().query(`CREATE SCHEMA ${schema}`);
    await pool().query(`CREATE TABLE ${schema}.staff_mfa (
      rider_id text PRIMARY KEY, secret text NOT NULL, enabled_at bigint,
      last_step bigint, recovery_hashes text[] NOT NULL
    )`);
  });
  beforeEach(async () => {
    await pool().query(`TRUNCATE ${schema}.staff_mfa`);
    await pool().query(
      `INSERT INTO ${schema}.staff_mfa VALUES ('synthetic-a', $1, 100, 9, ARRAY['synthetic-hash']), ('synthetic-b', $1, NULL, NULL, ARRAY[]::text[])`,
      [legacy],
    );
  });
  after(async () => {
    await pool().query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await resetDbForTests();
  });

  it('prints counts only and changes nothing in check mode', async () => {
    const cli = runCli(['--check']);
    assert.equal(await cli.exit, 0);
    assert.deepEqual(JSON.parse(cli.stdout()),
      { mode: 'check', total: 2, legacy: 2, encrypted: 0, migrated: 0, remainingLegacy: 2, previousKey: 0, remainingPreviousKey: 0 });
    assert.equal(cli.stderr(), '');
    assert.deepEqual(await secrets(), [legacy, legacy]);
  });

  it('rolls back every conversion if the operator process is killed after the first write', async () => {
    // In this throwaway schema only, pause the second ordered update on an
    // advisory lock. Reaching that trigger proves the first update ran.
    const beforeRows = (await pool().query(`SELECT * FROM ${schema}.staff_mfa ORDER BY rider_id`)).rows;
    const blocker = await pool().connect();
    let cli: ReturnType<typeof runCli> | undefined;
    const lockKind = 655;
    try {
      await blocker.query('SELECT pg_advisory_lock($1, $2)', [process.pid, lockKind]);
      await blocker.query(`CREATE FUNCTION ${schema}.pause_second_mfa_write() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN PERFORM pg_advisory_xact_lock(${process.pid}, ${lockKind}); RETURN NEW; END
      $$`);
      await blocker.query(`CREATE TRIGGER pause_second_mfa_write BEFORE UPDATE ON ${schema}.staff_mfa
        FOR EACH ROW WHEN (OLD.rider_id = 'synthetic-b') EXECUTE FUNCTION ${schema}.pause_second_mfa_write()`);
      cli = runCli(['--apply', '--confirm-staff-mfa-migration']);
      let blockedAfterFirst = false;
      for (let attempt = 0; attempt < 100 && !blockedAfterFirst; attempt += 1) {
        const { rows } = await pool().query<{ blocked: boolean }>(
          `SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event = 'advisory') AS blocked`, [appName],
        );
        blockedAfterFirst = rows[0]?.blocked === true;
        if (!blockedAfterFirst) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(blockedAfterFirst, true, 'the CLI did not reach the second write');
      assert.equal(cli.kill(), true);
      assert.equal(await cli.exit, null, 'SIGKILL is not a successful migration');
      assert.equal(cli.stdout(), '');
      await blocker.query('SELECT pg_advisory_unlock($1, $2)', [process.pid, lockKind]);
      // When its client disappears PostgreSQL must roll back the transaction.
      // Acquiring this lock proves the interrupted write transaction ended.
      await blocker.query('BEGIN');
      await blocker.query("SET LOCAL lock_timeout = '3s'");
      await blocker.query(`LOCK TABLE ${schema}.staff_mfa IN ACCESS EXCLUSIVE MODE`);
      assert.deepEqual((await blocker.query(`SELECT * FROM ${schema}.staff_mfa ORDER BY rider_id`)).rows, beforeRows);
      await blocker.query('COMMIT');
      await blocker.query(`DROP TRIGGER pause_second_mfa_write ON ${schema}.staff_mfa`);
      await blocker.query(`DROP FUNCTION ${schema}.pause_second_mfa_write()`);
      const retry = runCli(['--apply', '--confirm-staff-mfa-migration']);
      assert.equal(await retry.exit, 0);
      assert.equal(JSON.parse(retry.stdout()).remainingLegacy, 0);
      assert.ok((await secrets()).every((secret) => secret.startsWith('v1:')));
      const check = runCli(['--check']);
      assert.equal(await check.exit, 0);
      assert.deepEqual(JSON.parse(check.stdout()), { mode: 'check', total: 2, legacy: 0, encrypted: 2, migrated: 0, remainingLegacy: 0, previousKey: 0, remainingPreviousKey: 0 });
    } finally {
      cli?.kill();
      await blocker.query('ROLLBACK').catch(() => undefined);
      await blocker.query('SELECT pg_advisory_unlock($1, $2)', [process.pid, lockKind]).catch(() => undefined);
      await blocker.query(`DROP TRIGGER IF EXISTS pause_second_mfa_write ON ${schema}.staff_mfa`).catch(() => undefined);
      await blocker.query(`DROP FUNCTION IF EXISTS ${schema}.pause_second_mfa_write()`).catch(() => undefined);
      blocker.release();
    }
  });

  it('reports a dropped database connection with the safe message only, exits nonzero and changes nothing', async () => {
    // Hold a conflicting lock so apply waits inside its transaction, then
    // terminate its backend as a server restart or network loss would.
    const blocker = await pool().connect();
    let cli: ReturnType<typeof runCli> | undefined;
    try {
      await blocker.query('BEGIN');
      await blocker.query(`LOCK TABLE ${schema}.staff_mfa IN ACCESS EXCLUSIVE MODE`);
      cli = runCli(['--apply', '--confirm-staff-mfa-migration']);
      let terminated = false;
      for (let attempt = 0; attempt < 100 && !terminated; attempt += 1) {
        const { rows } = await pool().query<{ ok: boolean }>(
          `SELECT pg_terminate_backend(pid) AS ok FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'`, [appName],
        );
        terminated = rows.some((row) => row.ok);
        if (!terminated) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(terminated, true, 'the CLI never waited on the lock');
      assert.equal(await cli.exit, 1);
    } finally {
      await blocker.query('ROLLBACK').catch(() => undefined);
      blocker.release();
    }
    assert.equal(cli.stdout(), '');
    assert.equal(cli.stderr().trim(),
      'Staff MFA migration failed; no successful migration was reported. Verify the key, record formats, database connectivity and lock availability.');
    assert.doesNotMatch(cli.stderr(), /synthetic|GEZDG|Unhandled|\n\s+at /);
    assert.deepEqual(await secrets(), [legacy, legacy]);
  });
});
