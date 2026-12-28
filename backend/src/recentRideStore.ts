import { accountRideSummary, mergeAccountRideHistory, RIDE_HISTORY_MAX, type RideHistoryEntry } from '@rider-comms/shared';
import { ensureMigrated, getPool } from './db.ts';

export function validateRecentRideBatch(body: Record<string, unknown>, now = Date.now()): RideHistoryEntry[] | null {
  if (Object.keys(body).some(key => key !== 'entries') || !Array.isArray(body.entries) || body.entries.length > RIDE_HISTORY_MAX) return null;
  const entries = body.entries.map(accountRideSummary);
  if (entries.some(entry => !entry || entry.endedAt > now + 300_000)) return null;
  return entries as RideHistoryEntry[];
}

/** Store only the authenticated rider's latest ten self-reported summaries.
 * Lock the account before merging, so concurrent devices cannot overwrite
 * each other, and a racing account deletion cannot recreate its history. */
export async function syncRecentRides(riderId: string, entries: RideHistoryEntry[]): Promise<RideHistoryEntry[] | null> {
  await ensureMigrated();
  const db = await getPool().connect();
  try {
    await db.query('BEGIN');
    const account = await db.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [riderId]);
    if (!account.rowCount) {
      await db.query('ROLLBACK');
      return null;
    }
    const { rows: [row] } = await db.query<{ entries: RideHistoryEntry[] }>('SELECT entries FROM rider_recent_rides WHERE rider_id = $1', [riderId]);
    const merged = mergeAccountRideHistory(row?.entries ?? [], entries);
    if (merged.length && JSON.stringify(merged) !== JSON.stringify(mergeAccountRideHistory(row?.entries ?? []))) {
      await db.query(`INSERT INTO rider_recent_rides (rider_id, entries, updated_at) VALUES ($1, $2::jsonb, $3)
        ON CONFLICT (rider_id) DO UPDATE SET entries = EXCLUDED.entries, updated_at = EXCLUDED.updated_at`,
        [riderId, JSON.stringify(merged), Date.now()]);
    }
    await db.query('COMMIT');
    return merged;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}
