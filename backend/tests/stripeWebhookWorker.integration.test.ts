import { it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ensureMigrated, withTransaction, resetDbForTests } from '../src/db.ts';
import { STRIPE_WEBHOOK_INBOX_SQL, enqueueSandboxStripeWebhook } from '../src/stripeWebhookIngress.ts';
import { STRIPE_WEBHOOK_WORKER_SQL, processNextSandboxStripeWebhook, type WebhookWorkerTransaction } from '../src/stripeWebhookWorker.ts';

it('rolls back failed reconciliation and processes subsequent receipts in PostgreSQL', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, async () => {
  const rollback = new Error('rollback webhook worker test');
  try {
    await ensureMigrated();
    await assert.rejects(withTransaction(async client => {
      await client.query(STRIPE_WEBHOOK_INBOX_SQL);
      await client.query(STRIPE_WEBHOOK_WORKER_SQL);
      const accountId = 'acct_' + randomUUID().replaceAll('-', '');
      await client.query('CREATE TEMP TABLE stripe_worker_test_projection (event_id TEXT PRIMARY KEY) ON COMMIT DROP');
      await enqueueSandboxStripeWebhook(client, { accountId, eventId: 'evt_first', eventType: 'invoice.paid', resourceId: 'in_first' });
      await enqueueSandboxStripeWebhook(client, { accountId, eventId: 'evt_second', eventType: 'invoice.paid', resourceId: 'in_second' });
      // Keep this test's DDL and fixtures inside its outer rollback transaction.
      const transaction: WebhookWorkerTransaction = async work => work(client);
      assert.equal(await processNextSandboxStripeWebhook(transaction, accountId, async (tx, receipt) => {
        assert.equal(receipt.eventId, 'evt_first');
        await tx.query('INSERT INTO stripe_worker_test_projection VALUES ($1)', [receipt.eventId]);
        throw new Error('simulated provider failure');
      }), 'retry');
      const retry = await client.query('SELECT attempt_count, processed_at, next_attempt_at > now() AS deferred FROM stripe_sandbox_webhook_inbox WHERE account_id = $1 AND event_id = $2', [accountId, 'evt_first']);
      assert.deepEqual(retry.rows[0], { attempt_count: 1, processed_at: null, deferred: true });
      assert.equal((await client.query('SELECT * FROM stripe_worker_test_projection')).rowCount, 0);
      assert.equal(await processNextSandboxStripeWebhook(transaction, accountId, async (tx, receipt) => {
        assert.equal(receipt.eventId, 'evt_second');
        await tx.query('INSERT INTO stripe_worker_test_projection VALUES ($1)', [receipt.eventId]);
      }), 'processed');
      assert.equal(await processNextSandboxStripeWebhook(transaction, accountId, async () => assert.fail()), 'empty');
      assert.equal((await client.query('SELECT event_id FROM stripe_worker_test_projection')).rows[0].event_id, 'evt_second');
      await client.query('UPDATE stripe_sandbox_webhook_inbox SET next_attempt_at = now() WHERE account_id = $1 AND event_id = $2', [accountId, 'evt_first']);
      assert.equal(await processNextSandboxStripeWebhook(transaction, accountId, async (tx, receipt) => {
        await tx.query('INSERT INTO stripe_worker_test_projection VALUES ($1)', [receipt.eventId]);
      }), 'processed');
      assert.equal(await processNextSandboxStripeWebhook(transaction, accountId, async () => assert.fail()), 'empty');
      assert.equal((await client.query('SELECT * FROM stripe_worker_test_projection')).rowCount, 2);
      throw rollback;
    }), error => error === rollback);
  } finally {
    await resetDbForTests();
  }
});
