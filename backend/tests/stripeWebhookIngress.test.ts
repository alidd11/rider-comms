import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { MAX_STRIPE_WEBHOOK_BYTES, readStripeWebhookBody, receiveSandboxStripeWebhook, enqueueSandboxStripeWebhook, type StripeWebhookReceipt } from '../src/stripeWebhookIngress.ts';

const raw = Buffer.from('{"note":"é"}');
const event = { id: 'evt_test123', type: 'customer.subscription.updated', livemode: false, data: { object: { id: 'sub_test123', object: 'subscription' } } };
const expected: StripeWebhookReceipt = { accountId: 'acct_sandbox', eventId: event.id, eventType: event.type as StripeWebhookReceipt['eventType'], resourceId: 'sub_test123' };
function deps(value: unknown = event) {
  const receipts: StripeWebhookReceipt[] = [];
  let verifies = 0;
  return { receipts, get verifies() { return verifies; }, accountId: expected.accountId,
    verify: (body: Buffer, signature: string) => { verifies++; assert.equal(body, raw); assert.equal(signature, 'signed'); return value; },
    enqueue: async (receipt: StripeWebhookReceipt) => { receipts.push(receipt); },
  };
}

describe('sandbox Stripe webhook ingress', () => {
  it('preserves raw UTF-8 bytes, rejects oversized and decoded input', async () => {
    assert.deepEqual(await readStripeWebhookBody(Readable.from([raw.subarray(0, 10), raw.subarray(10)])), raw);
    assert.deepEqual(await readStripeWebhookBody(Readable.from([])), Buffer.alloc(0));
    assert.equal(await readStripeWebhookBody(Readable.from([Buffer.alloc(MAX_STRIPE_WEBHOOK_BYTES), Buffer.alloc(1)])), null);
    await assert.rejects(readStripeWebhookBody(Readable.from(['decoded'])), /raw bytes/);
  });
  it('rejects missing/ambiguous signatures and invalid sizes before verification', async () => {
    const d = deps();
    for (const signature of [undefined, '', ' ', ['signed'], 'x'.repeat(8193)]) assert.equal((await receiveSandboxStripeWebhook(d, raw, signature)).status, 400);
    assert.equal((await receiveSandboxStripeWebhook(d, Buffer.alloc(0), 'signed')).status, 400);
    assert.equal((await receiveSandboxStripeWebhook(d, Buffer.alloc(MAX_STRIPE_WEBHOOK_BYTES + 1), 'signed')).status, 413);
    assert.equal((await receiveSandboxStripeWebhook({ ...d, accountId: '' }, raw, 'signed')).status, 503);
    assert.equal(d.verifies, 0);
  });
  it('does not trust unsigned, malformed, live or cross-account events', async () => {
    const d = deps();
    assert.equal((await receiveSandboxStripeWebhook({ ...d, verify: () => { throw new Error('secret'); } }, raw, 'signed')).status, 400);
    for (const invalid of [null, 'bad', { ...event, livemode: true }, { ...event, livemode: undefined }, { ...event, account: 'acct_other' }, { ...event, context: 'org_other' }, { ...event, id: 4 }, { ...event, id: 'bad' }, { ...event, type: undefined }]) {
      const bad = deps(invalid); assert.equal((await receiveSandboxStripeWebhook(bad, raw, 'signed')).status, 400); assert.deepEqual(bad.receipts, []);
    }
  });
  it('ignores only verified unsupported event types, including prototype keys', async () => {
    for (const type of ['customer.updated', 'constructor']) {
      const d = deps({ ...event, type }); assert.deepEqual(await receiveSandboxStripeWebhook(d, raw, 'signed'), { status: 200, outcome: 'ignored' }); assert.deepEqual(d.receipts, []);
    }
  });
  it('rejects malformed supported resource references', async () => {
    for (const data of [undefined, { object: { object: 'invoice', id: 'in_test' } }, { object: { object: 'subscription', id: 42 } }, { object: { object: 'subscription', id: 'invalid' } }, { object: { object: 'subscription', id: 'sub_' + 'x'.repeat(260) } }]) {
      const d = deps({ ...event, data }); assert.equal((await receiveSandboxStripeWebhook(d, raw, 'signed')).status, 400); assert.deepEqual(d.receipts, []);
    }
  });
  it('queues verified minimal receipts before acknowledging and retries storage failures', async () => {
    const d = deps({ ...event, account: 'acct_sandbox', data: { object: { ...event.data.object, email: 'private@example.test' } } });
    assert.deepEqual(await receiveSandboxStripeWebhook(d, raw, 'signed'), { status: 200, outcome: 'queued' });
    assert.deepEqual(d.receipts, [expected]);
    assert.deepEqual(await receiveSandboxStripeWebhook({ ...d, enqueue: async () => { throw new Error('database down'); } }, raw, 'signed'), { status: 503, outcome: 'retry' });
  });
  it('deduplicates by account/event and rejects conflicting receipts in the SQL contract', async () => {
    const calls: { sql: string; params: string[] }[] = [];
    await enqueueSandboxStripeWebhook({ query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1 }; } }, expected);
    assert.match(calls[0].sql, /ON CONFLICT \(account_id, event_id\)/);
    assert.match(calls[0].sql, /resource_id = EXCLUDED.resource_id/);
    assert.deepEqual(calls[0].params, [expected.accountId, expected.eventId, expected.eventType, expected.resourceId]);
    await assert.rejects(enqueueSandboxStripeWebhook({ query: async () => ({ rowCount: 0 }) }, expected), /receipt conflict/);
  });
});
