import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOptionalMaintenanceRunners } from '../src/server.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { onceAcrossReplicas } from '../src/jobLease.ts';
import { runMaintenance } from '../src/processLifecycle.ts';

const prefix = 'test_optional_maintenance_';
const syntheticLease: typeof onceAcrossReplicas = (job, interval, task) =>
  onceAcrossReplicas(prefix + job, interval, task);
const jobKey = (suffix: string) => prefix + suffix;

describe('optional startup and periodic maintenance share a durable lease', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const clean = () => getPool().query('DELETE FROM job_runs WHERE job = ANY($1::text[])', [[jobKey('billing_sweep'), jobKey('active_riders_snapshot')]]);
  before(async () => { await ensureMigrated(); await clean(); });
  after(async () => { await clean(); await resetDbForTests(); });

  const markDue = async () => {
    await getPool().query('UPDATE job_runs SET last_run_at = $2 WHERE job = ANY($1::text[])',
      [[jobKey('billing_sweep'), jobKey('active_riders_snapshot')], Date.now() - 15 * 60_000]);
  };

  it('first needed sweep and snapshot run once across replicas, same-interval ticks and restarts, then again when due', async () => {
    let providerLookups = 0;
    let snapshots = 0;
    const options = {
      billingEnabled: true,
      sweepBilling: async () => { providerLookups++; },
      recordActiveRiders: async () => { snapshots++; },
    };
    const a = createOptionalMaintenanceRunners(options, syntheticLease);
    const b = createOptionalMaintenanceRunners(options, syntheticLease);
    await Promise.all([a.billing(), b.billing(), a.activeRiders(), b.activeRiders()]);
    assert.deepEqual([providerLookups, snapshots], [1, 1]);
    // On restart a fresh runner uses the same persistent job identity, and
    // interval ticks are exactly the same callback as startup.
    const restarted = createOptionalMaintenanceRunners(options, syntheticLease);
    await Promise.all([a.billing(), b.billing(), restarted.billing(), a.activeRiders(), restarted.activeRiders()]);
    assert.deepEqual([providerLookups, snapshots], [1, 1]);
    await markDue();
    await Promise.all([restarted.billing(), b.billing(), restarted.activeRiders(), b.activeRiders()]);
    assert.deepEqual([providerLookups, snapshots], [2, 2]);
  });

  it('unconfigured replica leaves first billing lease available, failure uses normal next-interval retry', async () => {
    await clean();
    let providerLookups = 0;
    const options = {
      sweepBilling: async () => { providerLookups++; if (providerLookups === 1) throw new Error('synthetic provider unavailable'); },
      recordActiveRiders: async () => undefined,
    };
    const off = createOptionalMaintenanceRunners({ ...options, billingEnabled: false }, syntheticLease);
    await off.billing();
    assert.equal(providerLookups, 0);
    assert.equal((await getPool().query('SELECT 1 FROM job_runs WHERE job = $1', [jobKey('billing_sweep')])).rowCount, 0);
    const on = createOptionalMaintenanceRunners({ ...options, billingEnabled: true }, syntheticLease);
    await runMaintenance('synthetic_billing_sweep_failed', on.billing);
    assert.equal(providerLookups, 1);
    await createOptionalMaintenanceRunners({ ...options, billingEnabled: true }, syntheticLease).billing();
    assert.equal(providerLookups, 1);
    // Existing scheduled cadence is the retry boundary after a failed sweep.
    await markDue();
    await on.billing();
    assert.equal(providerLookups, 2);
  });
});
