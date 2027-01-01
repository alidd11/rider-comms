import { ensureMigrated, getPool } from './db.ts';
import { generateVapidKeys, type VapidKeys } from './webPush.ts';

export type PushKind = 'web' | 'expo';

export interface PushSubscriptionRecord {
  riderId: string;
  kind: PushKind;
  /** Web: the push service endpoint URL. Expo: the ExponentPushToken. */
  address: string;
  p256dh: string | null;
  auth: string | null;
  /** The sign-in that registered it; revoking that session removes the device. */
  sessionTokenHash?: string | null;
  registrationRevision?: string;
}

interface SubscriptionRow {
  rider_id: string;
  kind: PushKind;
  address: string;
  p256dh: string | null;
  auth: string | null;
  registration_revision: string;
}

const MAX_SUBSCRIPTIONS_PER_RIDER = 10;

/**
 * Where to deliver each rider's notifications: one row per device (a
 * browser's push subscription or a phone's Expo token), plus this server's
 * VAPID key pair, generated once and kept in Postgres so it survives
 * restarts and deploys without any configuration.
 */
export class PushStore {
  private vapid: Promise<VapidKeys> | null = null;

  getVapidKeys(): Promise<VapidKeys> {
    this.vapid ??= (async () => {
      await ensureMigrated();
      const pool = getPool();
      const generated = generateVapidKeys();
      // Two instances starting together: whichever inserts first wins, and
      // both read back the same pair.
      await pool.query(
        `INSERT INTO server_keys (name, value, created_at) VALUES ('vapid', $1, $2) ON CONFLICT (name) DO NOTHING`,
        [JSON.stringify(generated), Date.now()],
      );
      const { rows } = await pool.query<{ value: VapidKeys | string }>(`SELECT value FROM server_keys WHERE name = 'vapid'`);
      const value = rows[0]?.value;
      if (!value) throw new Error('VAPID keys missing');
      return typeof value === 'string' ? JSON.parse(value) as VapidKeys : value;
    })().catch((error) => {
      this.vapid = null;
      throw error;
    });
    return this.vapid;
  }

  /**
   * Saves a device for this rider. A device moves to another account only
   * when it has really changed hands: the sign-in that registered it has
   * ended (signing out removes it anyway), or, for a browser, the request
   * carries the subscription's secret auth key, which only that browser
   * holds. Otherwise someone who learned a device's push address could
   * pull it away from the rider still signed in there and redirect their
   * notifications. Returns false when the address stays with its owner.
   */
  async upsert(record: PushSubscriptionRecord, now = Date.now()): Promise<boolean> {
    await ensureMigrated();
    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (record.sessionTokenHash) {
        const active = await client.query(
          'SELECT 1 FROM account_sessions WHERE token_hash = $1 AND user_id = $2 AND expires_at > now() FOR KEY SHARE',
          [record.sessionTokenHash, record.riderId],
        );
        if (!active.rowCount) {
          await client.query('ROLLBACK');
          return false;
        }
      }
      const saved = await client.query(
      `INSERT INTO push_subscriptions AS current (rider_id, kind, address, p256dh, auth, session_token_hash, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
       ON CONFLICT (address) DO UPDATE SET
         rider_id = EXCLUDED.rider_id, kind = EXCLUDED.kind, p256dh = EXCLUDED.p256dh,
         auth = EXCLUDED.auth, session_token_hash = EXCLUDED.session_token_hash, updated_at = EXCLUDED.updated_at
       WHERE current.rider_id = EXCLUDED.rider_id
         OR (current.kind = 'web' AND EXCLUDED.kind = 'web' AND current.auth = EXCLUDED.auth)
         OR NOT EXISTS (
           SELECT 1 FROM account_sessions s
           WHERE s.token_hash = current.session_token_hash AND s.expires_at > now()
         )`,
      [record.riderId, record.kind, record.address, record.p256dh, record.auth, record.sessionTokenHash ?? null, now],
    );
      if ((saved.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        return false;
      }
    // Keep the newest few devices per rider; old browsers otherwise pile up.
    await client.query(
      `DELETE FROM push_subscriptions WHERE rider_id = $1 AND address NOT IN (
         SELECT address FROM push_subscriptions WHERE rider_id = $1 ORDER BY updated_at DESC LIMIT $2
       )`,
      [record.riderId, MAX_SUBSCRIPTIONS_PER_RIDER],
    );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Removes one of this rider's devices (signing out, or switching notifications off). */
  async remove(riderId: string, address: string, sessionTokenHash?: string | null): Promise<void> {
    await ensureMigrated();
    await getPool().query(
      'DELETE FROM push_subscriptions WHERE rider_id = $1 AND address = $2 AND (session_token_hash IS NULL OR session_token_hash = $3)',
      [riderId, address, sessionTokenHash ?? null],
    );
  }

  /** Removes devices the push service says no longer exist. */
  async removeAddresses(addresses: readonly string[], sent: readonly PushSubscriptionRecord[]): Promise<void> {
    if (addresses.length === 0) return;
    await ensureMigrated();
    const dead = new Set(addresses);
    for (const device of sent) {
      if (!dead.has(device.address) || !device.registrationRevision) continue;
      // A late provider receipt cannot erase a newer registration for the same address.
      await getPool().query(
        'DELETE FROM push_subscriptions WHERE address = $1 AND rider_id = $2 AND xmin::text = $3',
        [device.address, device.riderId, device.registrationRevision],
      );
    }
  }

  /**
   * Devices for a staff push: riders who haven't turned Rider Comms updates
   * off and aren't suspended. `onlyRiderId` limits it to one rider (a test
   * send to the sender's own devices).
   */
  async listBroadcastAudience(onlyRiderId?: string): Promise<PushSubscriptionRecord[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<SubscriptionRow>(
      `SELECT s.rider_id, s.kind, s.address, s.p256dh, s.auth, s.xmin::text AS registration_revision
       FROM push_subscriptions s
       JOIN users u ON u.id = s.rider_id AND u.suspended_at IS NULL
       LEFT JOIN rider_profiles p ON p.rider_id = s.rider_id
       WHERE (s.session_token_hash IS NULL OR EXISTS (SELECT 1 FROM account_sessions a WHERE a.token_hash = s.session_token_hash AND a.user_id = s.rider_id AND a.expires_at > now()))
         AND COALESCE(p.notify_updates, TRUE) AND ($1::text IS NULL OR s.rider_id = $1)
       ORDER BY s.rider_id, s.updated_at DESC`,
      [onlyRiderId ?? null],
    );
    return rows.map((row) => ({ riderId: row.rider_id, kind: row.kind, address: row.address, p256dh: row.p256dh, auth: row.auth, registrationRevision: row.registration_revision }));
  }

  async listForRider(riderId: string): Promise<PushSubscriptionRecord[]> {
    await ensureMigrated();
    const { rows } = await getPool().query<SubscriptionRow>(
      'SELECT s.rider_id, s.kind, s.address, s.p256dh, s.auth, s.xmin::text AS registration_revision FROM push_subscriptions s WHERE s.rider_id = $1 AND (s.session_token_hash IS NULL OR EXISTS (SELECT 1 FROM account_sessions a WHERE a.token_hash = s.session_token_hash AND a.user_id = s.rider_id AND a.expires_at > now())) ORDER BY s.updated_at DESC',
      [riderId],
    );
    return rows.map((row) => ({ riderId: row.rider_id, kind: row.kind, address: row.address, p256dh: row.p256dh, auth: row.auth, registrationRevision: row.registration_revision }));
  }
}
