import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { runMigrations } from '../src/db.ts';
import { safeStartupDiagnostic } from '../src/server.ts';

// Boots the real production entry point (src/server.ts run as a script) and
// drives it through startup, a request and graceful shutdown.

const SERVER = fileURLToPath(new URL('../src/server.ts', import.meta.url));
const hasDatabase = Boolean(process.env.DATABASE_URL);

interface Run { logs: Array<Record<string, unknown>>; code: Promise<number | null>; kill: (signal: NodeJS.Signals) => void; waitFor: (event: string) => Promise<Record<string, unknown>> }

function startServer(env: Record<string, string | undefined>): Run {
  const child = spawn(process.execPath, ['--experimental-strip-types', SERVER], {
    env: { ...process.env, PUBLIC_APP_URL: 'http://127.0.0.1:9/', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs: Array<Record<string, unknown>> = [];
  const listeners: Array<() => void> = [];
  const onData = (chunk: Buffer) => {
    for (const line of chunk.toString('utf8').split('\n')) {
      if (!line.startsWith('{')) continue;
      try { logs.push(JSON.parse(line) as Record<string, unknown>); } catch { continue; }
      for (const listener of listeners) listener();
    }
  };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  const code = new Promise<number | null>((resolve) => child.once('exit', (exitCode) => resolve(exitCode)));
  const waitFor = (event: string) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const check = () => {
      const found = logs.find((entry) => entry.event === event);
      if (found) resolve(found);
    };
    listeners.push(check);
    check();
    void code.then(() => { check(); reject(new Error(`exited before ${event}: ${JSON.stringify(logs)}`)); });
  });
  return { logs, code, kill: (signal) => child.kill(signal), waitFor };
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

describe('production entry point', () => {
  it('does not reflect arbitrary startup exceptions or non-error reasons', () => {
    assert.equal(safeStartupDiagnostic(new Error('unexpected-private-marker')), 'Startup failed; check configuration and connectivity');
    assert.equal(safeStartupDiagnostic('PORT must be an integer from 1 to 65535'), 'Startup failed; check configuration and connectivity');
  });
  it('logs a startup failure and exits non-zero for an invalid PORT', async () => {
    const run = startServer({ PORT: 'not-a-port' });
    assert.equal(await run.code, 1);
    assert.equal((await run.waitFor('startup_failed')).message, 'PORT must be an integer from 1 to 65535');
  });

  it('refuses to start without a database', async () => {
    const run = startServer({ PORT: String(await freePort()), DATABASE_URL: '' });
    assert.equal(await run.code, 1);
    assert.match(String((await run.waitFor('startup_failed')).message), /DATABASE_URL is not set/);
  });

  it('cleans up, serves requests and shuts down gracefully on SIGTERM', { skip: !hasDatabase && 'DATABASE_URL not set' }, async () => {
    const port = await freePort();
    const run = startServer({ PORT: String(port), HOST: '127.0.0.1', ADMIN_RIDER_IDS: 'prod-boot-admin' });
    const started = await run.waitFor('server_started');
    assert.equal(started.port, port);
    for (const event of ['auth_records_cleaned', 'rate_limit_events_cleaned', 'social_rate_events_cleaned', 'social_state_cleaned', 'retention_sweep_completed', 'billing_configured']) {
      assert.ok(run.logs.some((entry) => entry.event === event), `missing ${event}`);
    }

    const health = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(health.status, 200);
    await run.waitFor('http_request');

    run.kill('SIGTERM');
    await run.waitFor('shutdown_complete');
    assert.equal(await run.code, 0);
  });
});

// This fault is installed only in a uniquely named disposable schema within
// the local test database. It never touches the default or production schema.
const startupFixtureDb = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL);
const isLocalFixtureDb = Boolean(startupFixtureDb && ['127.0.0.1', 'localhost', '[::1]'].includes(startupFixtureDb.hostname)
  && startupFixtureDb.pathname === '/rider_comms_test');

async function startupDeadline<T>(promise: Promise<T>, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${step}`)), 8_000);
      timer.unref();
    })]);
  } finally { if (timer) clearTimeout(timer); }
}

it('refuses to serve when required retention cleanup fails, records the failure, and retries on a clean restart',
  { skip: !isLocalFixtureDb && 'Requires the local disposable test database', timeout: 45_000 }, async () => {
    const schema = 'boot_retention_' + randomUUID().replaceAll('-', '');
    const scopedUrl = new URL(process.env.DATABASE_URL!);
    scopedUrl.searchParams.set('options', `-c search_path=${schema},pg_catalog`);
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const db = await pool.connect();
    let run: Run | undefined;
    try {
      await db.query(`CREATE SCHEMA ${schema}`);
      await db.query(`SET search_path TO ${schema}, pg_catalog`);
      await runMigrations(db);
      await db.query(`CREATE FUNCTION local_retention_failure() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'test-only retention storage failure'; END; $$;
        CREATE TRIGGER local_retention_failure BEFORE DELETE ON rider_presence
        FOR EACH STATEMENT EXECUTE FUNCTION local_retention_failure();`);
      const port = await freePort();
      const before = Date.now();
      run = startServer({ DATABASE_URL: scopedUrl.toString(), HOST: '127.0.0.1', PORT: String(port), ADMIN_RIDER_IDS: '' });
      assert.equal(await startupDeadline(run.code, 'failed-start exit'), 1);
      assert.equal((await run.waitFor('startup_failed')).message, 'Startup failed; check configuration and connectivity');
      assert.equal(run.logs.some((entry) => entry.event === 'server_started'), false);
      assert.equal(run.logs.some((entry) => JSON.stringify(entry).includes('test-only retention storage failure')), false);
      const status = (await db.query('SELECT last_success_at, last_failure_at FROM retention_sweep_status WHERE job = $1', ['retention_sweep'])).rows[0];
      assert.equal(status.last_success_at, null);
      assert.ok(Number(status.last_failure_at) >= before);
      await assert.rejects(fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(1000) }));

      await db.query('DROP TRIGGER local_retention_failure ON rider_presence');
      run = startServer({ DATABASE_URL: scopedUrl.toString(), HOST: '127.0.0.1', PORT: String(port), ADMIN_RIDER_IDS: '' });
      await startupDeadline(run.waitFor('server_started'), 'clean restart');
      assert.equal((await fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(3000) })).status, 200);
      const recovered = (await db.query('SELECT last_success_at, last_failure_at FROM retention_sweep_status WHERE job = $1', ['retention_sweep'])).rows[0];
      assert.ok(Number(recovered.last_success_at) >= Number(status.last_failure_at));
      run.kill('SIGTERM');
      await startupDeadline(run.waitFor('shutdown_complete'), 'shutdown');
      assert.equal(await startupDeadline(run.code, 'clean exit'), 0);
    } finally {
      try {
        if (run) { run.kill('SIGKILL'); await startupDeadline(run.code, 'forced exit'); }
      } finally {
        try {
          await db.query('RESET search_path');
          await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        } finally {
          db.release();
          await pool.end();
        }
      }
    }
  });
