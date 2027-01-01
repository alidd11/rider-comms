import { deleteRiderSocialContent } from './socialPostStore.ts';
import type { Pool, PoolClient } from 'pg';
import { ensureMigrated, getPool } from './db.ts';

type DeletionClient = Pick<PoolClient, 'query' | 'release'>;
type DeletionPool = Pick<Pool, 'connect'>;

interface AccountDeletionDependencies {
  ensureMigrated: () => Promise<void>;
  getPool: () => DeletionPool;
  /** Optional Apple lifecycle hook. Must run on this deletion transaction. */
  queueAppleRevocation?: (client: DeletionClient, riderId: string) => Promise<void>;
}

const defaultDependencies: AccountDeletionDependencies = {
  ensureMigrated,
  getPool,
};

/**
 * Deletes every durable row associated with a rider in one transaction.
 *
 * The schema deliberately supports guest riders that do not have a `users`
 * row, so most rider-owned tables cannot currently use a foreign key to
 * `users`. Keep the complete deletion set here rather than spreading it
 * across store methods: either every delete commits, or none of them do.
 */
export class AccountDeletionStore {
  private readonly dependencies: AccountDeletionDependencies;

  constructor(dependencies: AccountDeletionDependencies = defaultDependencies) {
    this.dependencies = dependencies;
  }

  /** `alongside` writes related rows (an audit entry) before the commit. */
  async deleteRider(riderId: string, alongside?: (client: DeletionClient) => Promise<void>): Promise<void> {
    await this.dependencies.ensureMigrated();
    const client = await this.dependencies.getPool().connect() as DeletionClient;
    try {
      await client.query('BEGIN');
      await this.dependencies.queueAppleRevocation?.(client, riderId);

      // Remove dependent rows before their owners. The ride-location and
      // hideout-participant foreign keys handle their respective cascades.
      // Their last position in rides other riders started (no foreign key to users).
      await client.query('DELETE FROM ride_locations WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM ride_members WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM ride_removed_members WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM rides WHERE created_by = $1', [riderId]);
      await client.query('DELETE FROM friendships WHERE rider_id = $1 OR friend_id = $1', [riderId]);
      await client.query('DELETE FROM friend_requests WHERE from_rider_id = $1 OR to_rider_id = $1', [riderId]);
      await client.query(
        `DELETE FROM direct_message_reads
         WHERE rider_id = $1
            OR conversation_key IN (
              SELECT DISTINCT conversation_key
              FROM direct_messages
              WHERE from_rider_id = $1 OR to_rider_id = $1
            )`,
        [riderId],
      );
      await client.query('DELETE FROM direct_messages WHERE from_rider_id = $1 OR to_rider_id = $1', [riderId]);
      await client.query('DELETE FROM hideout_participants WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM hideouts WHERE created_by = $1', [riderId]);
      await client.query('DELETE FROM rider_presence WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM presence_movement_anchors WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM rider_activity WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM push_subscriptions WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM social_events WHERE rider_id = $1 OR actor_id = $1', [riderId]);
      await client.query('DELETE FROM social_rate_events WHERE actor_id = $1', [riderId]);
      await deleteRiderSocialContent(client, riderId);
      await client.query('DELETE FROM rider_profiles WHERE rider_id = $1', [riderId]);
      // Internal staff notes about them (riderNotes.ts) go with the account.
      await client.query('DELETE FROM rider_staff_notes WHERE rider_id = $1', [riderId]);
      // The store subscription itself carries on until the rider cancels it
      // in App Store or Google Play settings (the delete screen says so); the
      // link to this account goes, so it can be restored to a new account.
      await client.query('DELETE FROM store_subscriptions WHERE rider_id = $1', [riderId]);
      await client.query('DELETE FROM rider_blocks WHERE rider_id = $1 OR blocked_rider_id = $1', [riderId]);
      // Safety reports and moderation decisions about or by this rider are
      // kept as moderation evidence: open reports until a moderator closes
      // them, then 2 years; decisions for 2 years (retentionStore.ts).
      await client.query(
        'DELETE FROM hazard_report_votes WHERE rider_id = $1 OR report_id IN (SELECT id FROM hazard_reports WHERE reported_by = $1)',
        [riderId],
      );
      await client.query('DELETE FROM hazard_reports WHERE reported_by = $1', [riderId]);
      await client.query('DELETE FROM scenic_routes WHERE created_by = $1', [riderId]);

      // Recent ride summaries, private device identities/challenges, sessions and email-verification tokens cascade from a persistent
      // account. Guest riders have no users row, which is an intentional no-op.
      await client.query('DELETE FROM users WHERE id = $1', [riderId]);
      await alongside?.(client);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
