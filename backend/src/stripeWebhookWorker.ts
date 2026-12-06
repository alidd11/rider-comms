import type { StripeWebhookReceipt } from './stripeWebhookIngress.ts';

/** Apply after the inbox schema, through the ordered migration runner. */
export const STRIPE_WEBHOOK_WORKER_SQL = `
  ALTER TABLE stripe_sandbox_webhook_inbox ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0);
  ALTER TABLE stripe_sandbox_webhook_inbox ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now();
  CREATE INDEX IF NOT EXISTS stripe_sandbox_webhook_due_idx
    ON stripe_sandbox_webhook_inbox (account_id, next_attempt_at, received_at, event_id)
    WHERE processed_at IS NULL;
`;

type QueryClient = {
  query(sql: string, params?: (string | number)[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
};
export type WebhookWorkerTransaction = <T>(work: (client: QueryClient) => Promise<T>) => Promise<T>;
export type WebhookWorkerResult = 'empty' | 'processed' | 'retry';

/** Process one due receipt in an isolated sandbox database transaction.
 * Reconcile must retrieve current provider state, not replay event snapshots.
 * It may write only through the supplied transaction; no external mutations.
 * Provider requests need bounded timeouts. Acknowledgment and projection commit
 * together. Serialize per Stripe account so stale snapshots cannot race. */
export async function processNextSandboxStripeWebhook(
  transaction: WebhookWorkerTransaction,
  accountId: string,
  reconcile: (client: QueryClient, receipt: StripeWebhookReceipt) => Promise<void>,
): Promise<WebhookWorkerResult> {
  if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) throw new Error('Invalid sandbox account');
  return transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [`stripe-sandbox-webhooks:${accountId}`]);
    const { rows } = await client.query(
      `SELECT event_id, event_type, resource_id, attempt_count
       FROM stripe_sandbox_webhook_inbox
       WHERE account_id = $1 AND processed_at IS NULL AND next_attempt_at <= now()
       ORDER BY next_attempt_at, received_at, event_id LIMIT 1 FOR UPDATE SKIP LOCKED`, [accountId],
    );
    if (!rows[0]) return 'empty';
    const row = rows[0];
    if (typeof row.event_id !== 'string' || typeof row.event_type !== 'string' || typeof row.resource_id !== 'string' || typeof row.attempt_count !== 'number' || !Number.isSafeInteger(row.attempt_count) || row.attempt_count < 0) throw new Error('Invalid sandbox receipt');
    const receipt = { accountId, eventId: row.event_id, eventType: row.event_type as StripeWebhookReceipt['eventType'], resourceId: row.resource_id };
    await client.query('SAVEPOINT stripe_reconcile');
    try {
      await reconcile(client, receipt);
    } catch {
      // Roll back partial projection writes before recording retry metadata.
      // Never persist an exception message; it might contain provider secrets.
      await client.query('ROLLBACK TO SAVEPOINT stripe_reconcile');
      await client.query('RELEASE SAVEPOINT stripe_reconcile');
      const delay = Math.min(3600, 30 * 2 ** Math.min(row.attempt_count, 7));
      const retry = await client.query(
        `UPDATE stripe_sandbox_webhook_inbox
         SET attempt_count = LEAST(attempt_count::bigint + 1, 2147483647)::int,
             next_attempt_at = now() + ($3::int * interval '1 second')
         WHERE account_id = $1 AND event_id = $2 AND processed_at IS NULL`, [accountId, receipt.eventId, delay],
      );
      if (retry.rowCount !== 1) throw new Error('Sandbox receipt retry update failed');
      return 'retry';
    }
    await client.query('RELEASE SAVEPOINT stripe_reconcile');
    const completed = await client.query(
      `UPDATE stripe_sandbox_webhook_inbox SET processed_at = now()
       WHERE account_id = $1 AND event_id = $2 AND processed_at IS NULL`, [accountId, receipt.eventId],
    );
    if (completed.rowCount !== 1) throw new Error('Sandbox receipt completion failed');
    return 'processed';
  });
}
