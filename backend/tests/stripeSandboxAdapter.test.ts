import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import Stripe from 'stripe';
import { createStripeSandboxAdapter } from '../src/stripeSandboxAdapter.ts';
import { createSandboxCheckout, createSandboxPortal } from '../src/stripeSandboxSessions.ts';
import { receiveSandboxStripeWebhook } from '../src/stripeWebhookIngress.ts';

const secret = ['whsec', 'offlinefixture'].join('_');
const env = {
  STRIPE_BILLING_ENABLED: 'true', STRIPE_MODE: 'sandbox', STRIPE_ACCOUNT_ID: 'acct_sandbox',
  STRIPE_WEB_RETURN_ORIGIN: 'https://example.test',
  STRIPE_PREMIUM_MONTHLY_PRICE_ID: 'price_pm', STRIPE_PREMIUM_ANNUAL_PRICE_ID: 'price_py',
  STRIPE_PREMIUM_PLUS_MONTHLY_PRICE_ID: 'price_ppm', STRIPE_PREMIUM_PLUS_ANNUAL_PRICE_ID: 'price_ppy',
  STRIPE_API_KEY: ['rk', 'test', 'offlinefixture'].join('_'), STRIPE_WEBHOOK_SECRET: secret,
};
const evidence = { accountId: env.STRIPE_ACCOUNT_ID, livemode: false, customerId: 'cus_rider', activeOrPendingSubscription: false, previouslyUsedPaidTrialOrPlan: false, exclusiveCheckoutReservation: true };

function signature(body: Buffer, timestamp = Math.floor(Date.now() / 1000)) {
  const digest = createHmac('sha256', secret).update(String(timestamp) + '.').update(body).digest('hex');
  return `t=${timestamp},v1=${digest}`;
}
function fixture(accountId = 'acct_sandbox', customer: unknown = { object: 'customer', id: 'cus_rider', livemode: false }) {
  const calls: { path: string; method: string; body: string; idempotencyKey: string | null }[] = [];
  const now = Date.now();
  const client = Stripe.createFetchHttpClient(async (url, init) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    calls.push({ path, method, body: String(init?.body ?? ''), idempotencyKey: headers.get('idempotency-key') });
    const objects: Record<string, unknown> = {
      '/v1/account': { object: 'account', id: accountId },
      '/v1/customers/cus_rider': customer,
      '/v1/prices/price_pm': { object: 'price', id: 'price_pm', livemode: false, active: true, currency: 'gbp', unit_amount: 499, billing_scheme: 'per_unit', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } },
      '/v1/checkout/sessions': { object: 'checkout.session', id: 'cs_test_offline', livemode: false, customer: 'cus_rider', mode: 'subscription', status: 'open', expires_at: Math.floor(now / 1000) + 1800, url: 'https://checkout.stripe.com/c/pay/offline' },
      '/v1/billing_portal/sessions': { object: 'billing_portal.session', id: 'bps_offline', livemode: false, customer: 'cus_rider', url: 'https://billing.stripe.com/p/session/offline' },
    };
    assert.ok(Object.hasOwn(objects, path), 'Unexpected provider path: ' + path);
    return new Response(JSON.stringify(objects[path]), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  const adapter = createStripeSandboxAdapter(env, client);
  assert.ok(adapter);
  return { adapter, calls, now };
}

describe('official Stripe sandbox SDK adapter', () => {
  it('refuses disabled, live, unrestricted and missing credentials', () => {
    for (const invalid of [
      { STRIPE_BILLING_ENABLED: 'false' }, { STRIPE_MODE: 'live' },
      { STRIPE_API_KEY: ['rk', 'live', 'offlinefixture'].join('_') },
      { STRIPE_API_KEY: ['sk', 'test', 'offlinefixture'].join('_') },
      { STRIPE_API_KEY: undefined }, { STRIPE_WEBHOOK_SECRET: undefined },
    ]) assert.equal(createStripeSandboxAdapter({ ...env, ...invalid }), null);
  });
  it('verifies authentic raw bytes with the real SDK and rejects tampering, expiry and live events', async () => {
    const { adapter, calls } = fixture();
    const body = Buffer.from(JSON.stringify({ id: 'evt_offline', type: 'invoice.paid', livemode: false, data: { object: { object: 'invoice', id: 'in_offline' } } }));
    const events: unknown[] = [];
    const deps = { accountId: adapter.config.accountId, verify: adapter.verify, enqueue: async (receipt: unknown) => { events.push(receipt); } };
    assert.equal((await receiveSandboxStripeWebhook(deps, body, signature(body))).status, 200);
    assert.equal(events.length, 1);
    assert.equal((await receiveSandboxStripeWebhook(deps, Buffer.concat([body, Buffer.from(' ')]), signature(body))).status, 400);
    assert.equal((await receiveSandboxStripeWebhook(deps, body, signature(body, Math.floor(Date.now() / 1000) - 600))).status, 400);
    const live = Buffer.from(body.toString().replace('"livemode":false', '"livemode":true'));
    assert.equal((await receiveSandboxStripeWebhook(deps, live, signature(live))).status, 400);
    assert.equal(events.length, 1);
    assert.deepEqual(calls, []);
  });
  it('uses real SDK transport for checkout and portal with a verified platform and stable idempotency', async () => {
    const { adapter, calls, now } = fixture();
    const session = await createSandboxCheckout(adapter.provider, adapter.config, 'premium:month', evidence, 'reservation_12345678', now);
    assert.equal(session.sessionId, 'cs_test_offline');
    assert.deepEqual(await createSandboxPortal(adapter.provider, adapter.config, evidence, 'bpc_offline'), { url: 'https://billing.stripe.com/p/session/offline' });
    assert.deepEqual(calls.map(call => call.path), ['/v1/account', '/v1/customers/cus_rider', '/v1/prices/price_pm', '/v1/checkout/sessions', '/v1/customers/cus_rider', '/v1/billing_portal/sessions']);
    assert.equal(calls[3].method, 'POST');
    assert.equal(calls[3].idempotencyKey, 'rc-checkout-acct_sandbox-reservation_12345678');
    const params = new URLSearchParams(calls[3].body);
    assert.equal(params.get('subscription_data[trial_period_days]'), '14');
    assert.equal(params.get('line_items[0][price]'), 'price_pm');
    assert.ok(!calls[3].body.includes('payment_method_types'));
    assert.equal(new URLSearchParams(calls[5].body).get('configuration'), 'bpc_offline');
  });
  it('normalizes deleted and live customers and refuses to create sessions for them', async () => {
    for (const customer of [
      { object: 'customer', id: 'cus_rider', deleted: true },
      { object: 'customer', id: 'cus_rider', livemode: true },
    ]) {
      const { adapter, calls, now } = fixture('acct_sandbox', customer);
      await assert.rejects(createSandboxCheckout(adapter.provider, adapter.config, 'premium:month', evidence, 'reservation_12345678', now));
      await assert.rejects(createSandboxPortal(adapter.provider, adapter.config, evidence, 'bpc_offline'));
      assert.deepEqual(calls.map(call => call.path), ['/v1/account', '/v1/customers/cus_rider', '/v1/customers/cus_rider']);
    }
  });
  it('rejects the wrong authenticated platform before further API requests and clears the failed account check', async () => {
    const { adapter, calls } = fixture('acct_other');
    await assert.rejects(adapter.provider.customer('cus_rider'), /stripe_sandbox_account_unavailable/);
    await assert.rejects(adapter.provider.account(), /stripe_sandbox_account_unavailable/);
    assert.deepEqual(calls.map(call => call.path), ['/v1/account', '/v1/account']);
  });
});
