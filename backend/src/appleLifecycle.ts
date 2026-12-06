import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AppleIdentityError } from './appleIdentity.ts';
import type { AppleIdentityService } from './appleIdentity.ts';

type Transaction = <T>(run: (db: Pick<PoolClient, 'query'>) => Promise<T>) => Promise<T>;

export { APPLE_LIFECYCLE_SCHEMA } from './appleSchema.ts';

export function createAppleLifecycle(transaction: Transaction, provider: Pick<AppleIdentityService, 'notification'>, clientId: string) {
  return {
    async consume(signedPayload: unknown): Promise<void> {
      const event = await provider.notification(signedPayload);
      const now = Date.now();
      // A bounded receipt history, independent of the lifetime of an account.
      if (event.occurredAt < now - 30 * 86_400_000) throw new AppleIdentityError('invalid_apple_credential');
      const digest = createHash('sha256').update(JSON.stringify([clientId, event.id])).digest('hex');
      await transaction(async db => {
        const receipt = await db.query(
          `INSERT INTO apple_lifecycle_events(event_digest,processed_at) VALUES ($1,$2)
           ON CONFLICT (event_digest) DO NOTHING RETURNING event_digest`, [digest, now],
        );
        if (!receipt.rows.length) return;
        if (event.type === 'email-disabled' || event.type === 'email-enabled') {
          await db.query(
            `UPDATE apple_account_identities SET relay_enabled = $3, relay_changed_at = $4
             WHERE client_id = $1 AND subject = $2 AND (relay_changed_at IS NULL OR relay_changed_at < $4)`,
            [clientId, event.subject, event.type === 'email-enabled', event.occurredAt],
          );
          return;
        }
        // A delayed Apple notice must not invalidate a newer authorization.
        const { rows: [binding] } = await db.query<{ rider_id: string }>(
          `UPDATE apple_account_identities SET revoked_at = $3
           WHERE client_id = $1 AND subject = $2
             AND authorized_at <= $3 AND (revoked_at IS NULL OR revoked_at < $3)
           RETURNING rider_id`, [clientId, event.subject, event.occurredAt],
        );
        if (!binding) return;
        await db.query(
          `DELETE FROM account_sessions WHERE user_id = $1 AND sign_in_method = 'apple'`, [binding.rider_id],
        );
      });
    },
  };
}
