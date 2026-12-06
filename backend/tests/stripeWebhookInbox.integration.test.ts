import { it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ensureMigrated, withTransaction, resetDbForTests } from '../src/db.ts';
import { STRIPE_WEBHOOK_INBOX_SQL, enqueueSandboxStripeWebhook, type StripeWebhookReceipt } from '../src/stripeWebhookIngress.ts';

it('stores and deduplicates webhook receipts in PostgreSQL without retaining payloads', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, async () => {
  const rollback = new Error('rollback webhook inbox test');
  try {
    await ensureMigrated();
    await assert.rejects(withTransaction(async client => {
      // Exercise the staged SQL in the test transaction until it is registered
      // in the migration runner. Nothing survives the intentional rollback.
      await client.query(STRIPE_WEBHOOK_INBOX_SQL);
      const suffix = randomUUID().replaceAll('-', '');
      const receipt: StripeWebhookReceipt = { accountId: 'acct_' + suffix, eventId: 'evt_' + suffix, eventType: 'invoice.paid', resourceId: 'in_' + suffix };
      await enqueueSandboxStripeWebhook(client, receipt);
      await client.query('UPDATE stripe_sandbox_webhook_inbox SET processed_at = now() WHERE account_id = $1 AND event_id = $2', [receipt.accountId, receipt.eventId]);
      await enqueueSandboxStripeWebhook(client, receipt);
      await assert.rejects(enqueueSandboxStripeWebhook(client, { ...receipt, resourceId: 'in_conflict' }), /receipt conflict/);
      const { rows } = await client.query('SELECT event_type, resource_id, processed_at FROM stripe_sandbox_webhook_inbox WHERE account_id = $1 AND event_id = $2', [receipt.accountId, receipt.eventId]);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].event_type, receipt.eventType);
      assert.equal(rows[0].resource_id, receipt.resourceId);
      assert.ok(rows[0].processed_at);
      throw rollback;
    }), error => error === rollback);
  } finally {
    await resetDbForTests();
  }
});
