import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { processNextSandboxStripeWebhook, type WebhookWorkerTransaction } from '../src/stripeWebhookWorker.ts';

const account = 'acct_sandbox';
const row = { event_id: 'evt_test', event_type: 'invoice.paid', resource_id: 'in_test', attempt_count: 0 };
function fake(rows: Record<string, unknown>[] = [row], updateCount = 1) {
  const calls: { sql: string; params?: (string | number)[] }[] = [];
  const transaction: WebhookWorkerTransaction = async work => work({ query: async (sql, params) => {
    calls.push({ sql, params });
    return { rows: sql.includes('SELECT event_id') ? rows : [], rowCount: updateCount };
  } });
  return { calls, transaction };
}

describe('sandbox Stripe webhook transaction worker', () => {
  it('locks the sandbox account, reconciles and marks processed in order', async () => {
    const { calls, transaction } = fake();
    assert.equal(await processNextSandboxStripeWebhook(transaction, account, async (client, receipt) => {
      assert.deepEqual(receipt, { accountId: account, eventId: row.event_id, eventType: row.event_type, resourceId: row.resource_id });
      await client.query('projection');
    }), 'processed');
    assert.match(calls[0].sql, /pg_advisory_xact_lock/);
    assert.deepEqual(calls[0].params, ['stripe-sandbox-webhooks:' + account]);
    assert.match(calls[1].sql, /next_attempt_at <= now\(\)/);
    assert.deepEqual(calls[1].params, [account]);
    assert.equal(calls[2].sql, 'SAVEPOINT stripe_reconcile');
    assert.equal(calls[3].sql, 'projection');
    assert.equal(calls[4].sql, 'RELEASE SAVEPOINT stripe_reconcile');
    assert.match(calls[5].sql, /SET processed_at = now\(\)/);
    assert.deepEqual(calls[5].params, [account, row.event_id]);
  });
  it('returns empty without invoking reconciliation', async () => {
    const { calls, transaction } = fake([]);
    assert.equal(await processNextSandboxStripeWebhook(transaction, account, async () => assert.fail()), 'empty');
    assert.equal(calls.length, 2);
  });
  it('rejects invalid account IDs and malformed durable receipts', async () => {
    const { transaction, calls } = fake();
    await assert.rejects(processNextSandboxStripeWebhook(transaction, 'bad', async () => assert.fail()), /Invalid sandbox account/);
    assert.equal(calls.length, 0);
    for (const invalid of [{ ...row, event_id: null }, { ...row, event_type: null }, { ...row, resource_id: null }, { ...row, attempt_count: '0' }, { ...row, attempt_count: -1 }, { ...row, attempt_count: 0.5 }]) {
      await assert.rejects(processNextSandboxStripeWebhook(fake([invalid]).transaction, account, async () => assert.fail()), /Invalid sandbox receipt/);
    }
  });
  it('rolls back partial writes and schedules a bounded retry without storing the error', async () => {
    for (const [attempt, seconds] of [[0, 30], [1, 60], [8, 3600]]) {
      const { calls, transaction } = fake([{ ...row, attempt_count: attempt }]);
      assert.equal(await processNextSandboxStripeWebhook(transaction, account, async client => {
        await client.query('projection'); throw new Error('private provider error');
      }), 'retry');
      assert.equal(calls[4].sql, 'ROLLBACK TO SAVEPOINT stripe_reconcile');
      assert.equal(calls[5].sql, 'RELEASE SAVEPOINT stripe_reconcile');
      assert.match(calls[6].sql, /next_attempt_at = now\(\)/);
      assert.deepEqual(calls[6].params, [account, row.event_id, seconds]);
      assert.ok(!JSON.stringify(calls).includes('private provider error'));
    }
  });
  it('fails the transaction when marking completion or retry does not update exactly one receipt', async () => {
    await assert.rejects(processNextSandboxStripeWebhook(fake([row], 0).transaction, account, async () => {}), /completion failed/);
    await assert.rejects(processNextSandboxStripeWebhook(fake([row], 0).transaction, account, async () => { throw new Error('provider unavailable'); }), /retry update failed/);
  });
});
