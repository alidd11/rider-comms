import { closeDatabase, getPool } from '../src/db.ts';
import { inventoryStaffMfa, migrateStaffMfa } from '../src/staffMfaMigration.ts';

const args = process.argv.slice(2);
const mode = args.length === 1 && args[0] === '--inventory'
  ? 'inventory'
  : args.length === 1 && args[0] === '--check'
    ? 'check'
    : args.length === 2 && args[0] === '--apply' && args[1] === '--confirm-staff-mfa-migration'
      ? 'apply'
      : null;

if (!mode) {
  console.error('Usage: staff-mfa-migration.ts --inventory | --check | --apply --confirm-staff-mfa-migration');
  process.exitCode = 1;
} else {
  try {
    // A dropped connection (server restart, terminated backend, network loss)
    // makes pg emit 'error' on the client or pool as well as rejecting the
    // query. Unhandled, that event crashes Node with the raw pg error and a
    // stack. The rejected query already reaches the catch below, which rolls
    // back, reports failure safely and exits nonzero, so these listeners only
    // keep the raw error out of the output.
    const pool = getPool();
    pool.on('error', () => undefined);
    pool.on('connect', (client) => { client.on('error', () => undefined); });
    const counts = mode === 'inventory' ? await inventoryStaffMfa() : await migrateStaffMfa(mode);
    console.log(JSON.stringify({ mode, ...counts }));
  } catch {
    // Never print database errors, stack traces, keys, records or identifiers.
    console.error('Staff MFA migration failed; no successful migration was reported. Verify the key, record formats, database connectivity and lock availability.');
    process.exitCode = 1;
  } finally {
    try {
      await closeDatabase();
    } catch {
      console.error('Database connection cleanup failed.');
      process.exitCode = 1;
    }
  }
}
