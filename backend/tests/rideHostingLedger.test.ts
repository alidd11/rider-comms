import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PoolClient } from 'pg';
import { lockHostingAccount, readHostingAllowance, reserveRideHosting, consumeRideHosting, releaseRideHosting } from '../src/rideHostingLedger.ts';

const NOW = Date.parse('2026-06-30T23:00:00Z');
function fakeClient(rows: { used: number; reserved: number }[] = [{ used: 0, reserved: 0 }], rowCount = 1) {
  const calls: { sql: string; values: unknown[] }[] = [];
  const client = { query: async (sql: string, values: unknown[]) => {
    calls.push({ sql, values });
    return { rows, rowCount };
  } } as unknown as PoolClient;
  return { client, calls };
}

describe('ride hosting ledger query contract', () => {
  it('locks only the specified account and rejects a missing account', async () => {
    const { client, calls } = fakeClient();
    await lockHostingAccount(client, 'host');
    assert.match(calls[0].sql, /FOR UPDATE/);
    assert.deepEqual(calls[0].values, ['host']);
    await assert.rejects(lockHostingAccount(fakeClient([], 0).client, 'host'), /unavailable/);
  });
  it('counts used UK-month entries and only unexpired reservations across months', async () => {
    const { client, calls } = fakeClient([{ used: 1, reserved: 1 }]);
    assert.deepEqual(await readHostingAllowance(client, 'host', 'free', NOW), { month: '2026-07', limit: 2, used: 1, reserved: 1, remaining: 0, canHost: false });
    assert.match(calls[0].sql, /usage_month = \$2/);
    assert.match(calls[0].sql, /expires_at > \$3/);
    assert.deepEqual(calls[0].values, ['host', '2026-07', NOW]);
    await assert.rejects(readHostingAllowance(fakeClient([]).client, 'host', 'free', NOW), /unavailable/);
  });
  it('does not insert a reservation when a free account has reached its quota', async () => {
    const { client, calls } = fakeClient([{ used: 2, reserved: 0 }]);
    assert.equal((await reserveRideHosting(client, 'host', 'ride', 'free', NOW)).ok, false);
    assert.equal(calls.length, 1);
  });
  it('inserts a unique account reservation for free or paid hosts with capacity', async () => {
    for (const tier of ['free', 'premium', 'premium_plus'] as const) {
      const { client, calls } = fakeClient();
      assert.equal((await reserveRideHosting(client, 'host', 'ride', tier, NOW)).ok, true);
      assert.match(calls[1].sql, /INSERT INTO ride_hosting_ledger/);
      assert.deepEqual(calls[1].values, ['ride', 'host', NOW]);
    }
  });
  it('consumes only a pending reservation in the first guest month', async () => {
    const { client, calls } = fakeClient();
    await consumeRideHosting(client, 'host', 'ride', NOW);
    assert.match(calls[0].sql, /FOR UPDATE/);
    assert.match(calls[1].sql, /state = 'consumed'/);
    assert.match(calls[1].sql, /WHERE rider_id = \$1 AND ride_id = \$2 AND state = 'reserved'/);
    assert.deepEqual(calls[1].values, ['host', 'ride', NOW, '2026-07']);
  });
  it('releases only pending reservations without deleting consumed history', async () => {
    const { client, calls } = fakeClient();
    await releaseRideHosting(client, 'host', 'ride');
    assert.match(calls[0].sql, /FOR UPDATE/);
    assert.match(calls[1].sql, /SET state = 'released'/);
    assert.match(calls[1].sql, /WHERE rider_id = \$1 AND ride_id = \$2 AND state = 'reserved'/);
    assert.deepEqual(calls[1].values, ['host', 'ride']);
  });
});
