import type { PoolClient } from 'pg';
import { hostingAllowance, hostingMonth, type HostingTier } from './rideHostingPolicy.ts';

/** Staged schema: register via the ordered migration runner after coordination.
 * A consumed entry deliberately survives deletion of the ride itself. */
export const RIDE_HOSTING_LEDGER_SQL = `
  CREATE TABLE IF NOT EXISTS ride_hosting_ledger (
    ride_id TEXT PRIMARY KEY,
    rider_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reserved_at BIGINT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('reserved', 'consumed', 'released')),
    consumed_at BIGINT,
    usage_month TEXT,
    CHECK ((state = 'consumed' AND consumed_at IS NOT NULL AND usage_month IS NOT NULL)
      OR (state <> 'consumed' AND consumed_at IS NULL AND usage_month IS NULL)),
    CHECK (consumed_at IS NULL OR consumed_at >= reserved_at)
  );
  CREATE INDEX IF NOT EXISTS ride_hosting_ledger_rider_state_idx
    ON ride_hosting_ledger (rider_id, state, usage_month);
`;

type Client = Pick<PoolClient, 'query'>;

/** All mutation methods must run inside the caller's ride transaction. Existing
 * ride rows are locked before this account lock; new rides have no prior row.
 * Billing changes must take the same account lock before changing entitlements. */
export async function lockHostingAccount(client: Client, riderId: string): Promise<void> {
  const result = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [riderId]);
  if (result.rowCount !== 1) throw new Error('Hosting account unavailable');
}

export async function readHostingAllowance(client: Client, riderId: string, tier: HostingTier, at: number, freeLimit?: number) {
  const month = hostingMonth(at);
  const { rows } = await client.query<{ used: number; reserved: number }>(
    `SELECT COUNT(*) FILTER (WHERE ledger.state = 'consumed' AND ledger.usage_month = $2)::int AS used,
       COUNT(*) FILTER (WHERE ledger.state = 'reserved' AND EXISTS (
         SELECT 1 FROM ride_codes code WHERE code.ride_id = ledger.ride_id AND code.expires_at > $3
       ))::int AS reserved
     FROM ride_hosting_ledger ledger WHERE ledger.rider_id = $1`,
    [riderId, month, at],
  );
  const row = rows[0];
  if (!row) throw new Error('Hosting ledger unavailable');
  return { month, ...hostingAllowance(tier, row.used, row.reserved, freeLimit) };
}

/** Caller has locked the account, then read its authoritative tier. Insert the
 * ride and its invite code in the same transaction, or roll the reservation back.
 * Never use a client-supplied tier, timestamp, limit or ride ID. */
export async function reserveRideHosting(client: Client, riderId: string, rideId: string, tier: HostingTier, at: number, freeLimit?: number) {
  const allowance = await readHostingAllowance(client, riderId, tier, at, freeLimit);
  if (!allowance.canHost) return { ok: false as const, allowance };
  // Duplicate IDs are a programming error, not a second reservation or a retry.
  await client.query(
    `INSERT INTO ride_hosting_ledger (ride_id, rider_id, reserved_at, state)
     VALUES ($1, $2, $3, 'reserved')`, [rideId, riderId, at],
  );
  return { ok: true as const, allowance };
}

/** Called after a successful first non-host join, inside the same transaction.
 * Grandfathered rooms have no reservation; repeat joins cannot consume twice.
 * Do not deny the guest even after a downgrade or month rollover. */
export async function consumeRideHosting(client: Client, riderId: string, rideId: string, at: number): Promise<void> {
  await lockHostingAccount(client, riderId);
  await client.query(
    `UPDATE ride_hosting_ledger SET state = 'consumed', consumed_at = $3, usage_month = $4
     WHERE rider_id = $1 AND ride_id = $2 AND state = 'reserved'`,
    [riderId, rideId, at, hostingMonth(at)],
  );
}

/** Ending a room before the first guest releases its slot; never erase usage. */
export async function releaseRideHosting(client: Client, riderId: string, rideId: string): Promise<void> {
  await lockHostingAccount(client, riderId);
  await client.query(
    `UPDATE ride_hosting_ledger SET state = 'released'
     WHERE rider_id = $1 AND ride_id = $2 AND state = 'reserved'`, [riderId, rideId],
  );
}
