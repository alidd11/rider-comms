import { RIDE_CODE_IDLE_TTL_MS } from '@rider-comms/shared';
import { ensureMigrated, withTransaction } from './db.ts';
import { MOVEMENT_ANCHOR_WINDOW_MS } from './presenceStore.ts';
import { CLIENT_ERROR_RETENTION_DAYS, epochDay } from './clientErrorStore.ts';

// Scheduled retention sweep for data that request paths only prune lazily.
// Presence, ride locations and expired hazard reports are otherwise removed
// only when some rider happens to query nearby data, so without this sweep a
// quiet deployment would keep stale coordinates indefinitely. Every window
// here is deliberately far longer than the product's own freshness window
// (30s for presence/ride locations), so the sweep only removes rows the API
// can no longer serve. RETENTION.md documents the full schedule.

/** Public nearby-presence rows older than this are deleted (zone pairs
 * cascade). Presence is ignored by the API after 30 seconds. */
export const PRESENCE_RETENTION_MS = 60 * 60 * 1000;
/** Private-ride coordinates older than this are deleted. The API only serves
 * ride locations updated in the last 30 seconds. */
export const RIDE_LOCATION_RETENTION_MS = 60 * 60 * 1000;
/** Rides (with their members, codes and locations, via cascade) are deleted
 * this long after creation. Rides are short-lived group sessions; a ride
 * still open after this long has been abandoned. */
export const RIDE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** Last-fix anchors used by the presence speed gate are deleted once they
 * are older than the window the gate compares against (30 minutes). */
export const MOVEMENT_ANCHOR_RETENTION_MS = MOVEMENT_ANCHOR_WINDOW_MS;

export interface RetentionSweepCounts {
  presence: number;
  movementAnchors: number;
  rideLocations: number;
  rideCodes: number;
  rides: number;
  /** Rides ended because nobody used them for RIDE_CODE_IDLE_TTL_MS. */
  idleRides: number;
  hazardReports: number;
  /** App crash report groups not seen for CLIENT_ERROR_RETENTION_DAYS. */
  clientErrorGroups: number;
}

export class RetentionStore {
  async sweep(now = Date.now()): Promise<RetentionSweepCounts> {
    await ensureMigrated();
    return withTransaction(async (client) => {
      const presence = await client.query(
        'DELETE FROM rider_presence WHERE updated_at < $1',
        [now - PRESENCE_RETENTION_MS],
      );
      const movementAnchors = await client.query(
        'DELETE FROM presence_movement_anchors WHERE recorded_at < $1',
        [now - MOVEMENT_ANCHOR_RETENTION_MS],
      );
      const rideLocations = await client.query(
        'DELETE FROM ride_locations WHERE updated_at < $1',
        [now - RIDE_LOCATION_RETENTION_MS],
      );
      const rideCodes = await client.query('DELETE FROM ride_codes WHERE expires_at <= $1', [now]);
      const rides = await client.query('DELETE FROM rides WHERE created_at < $1', [now - RIDE_RETENTION_MS]);
      // A ride in use keeps its invite code sliding forward (rideStore), so
      // a ride with no live code left has been idle for 12 hours: end it,
      // rather than leaving it on members' screens until the 30-day sweep.
      const idleRides = await client.query(
        `DELETE FROM rides ride WHERE ride.created_at < $1
         AND NOT EXISTS (SELECT 1 FROM ride_codes code WHERE code.ride_id = ride.id AND code.expires_at > $2)`,
        [now - RIDE_CODE_IDLE_TTL_MS, now],
      );
      // Votes cascade with their report (hazard_report_votes_report_fk).
      const hazardReports = await client.query('DELETE FROM hazard_reports WHERE expires_at <= $1', [now]);
      // Daily counts older than the window go first; a group whose last
      // report is that old goes with whatever counts it had left.
      await client.query('DELETE FROM client_error_daily WHERE day < $1', [epochDay(now) - CLIENT_ERROR_RETENTION_DAYS]);
      const clientErrorGroups = await client.query(
        'DELETE FROM client_error_groups WHERE last_seen < $1',
        [now - CLIENT_ERROR_RETENTION_DAYS * 24 * 60 * 60 * 1000],
      );
      return {
        presence: presence.rowCount ?? 0,
        movementAnchors: movementAnchors.rowCount ?? 0,
        rideLocations: rideLocations.rowCount ?? 0,
        rideCodes: rideCodes.rowCount ?? 0,
        rides: rides.rowCount ?? 0,
        idleRides: idleRides.rowCount ?? 0,
        hazardReports: hazardReports.rowCount ?? 0,
        clientErrorGroups: clientErrorGroups.rowCount ?? 0,
      };
    });
  }
}
