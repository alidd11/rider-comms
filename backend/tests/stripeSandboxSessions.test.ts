import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSandboxCheckout, createSandboxPortal, type SandboxSessionProvider } from '../src/stripeSandboxSessions.ts';
import type { SandboxCheckoutConfig, CheckoutEvidence } from '../src/stripeCheckoutPolicy.ts';

const config: SandboxCheckoutConfig = { accountId: 'acct_sandbox', origin: 'https://example.test', prices: { 'premium:month': 'price_pm', 'premium:year': 'price_py', 'premium_plus:month': 'price_ppm', 'premium_plus:year': 'price_ppy' } };
const evidence: CheckoutEvidence = { accountId: config.accountId, livemode: false, customerId: 'cus_rider', activeOrPendingSubscription: false, previouslyUsedPaidTrialOrPlan: false, exclusiveCheckoutReservation: true };
const now = 1_800_000_000_000;
const reservation = 'reservation_12345678';
const price = { id: 'price_pm', livemode: false, active: true, currency: 'gbp', unit_amount: 499, billing_scheme: 'per_unit', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } };
const checkout = { id: 'cs_test_abc', livemode: false, customer: 'cus_rider', mode: 'subscription', status: 'open', url: 'https://checkout.stripe.com/c/pay/test', expires_at: now / 1000 + 1800 };
const portal = { id: 'bps_abc', livemode: false, customer: 'cus_rider', url: 'https://billing.stripe.com/p/session/test' };
function fake(overrides: Partial<SandboxSessionProvider> = {}) {
  const calls: string[] = [];
  const provider: SandboxSessionProvider = {
    account: async () => { calls.push('account'); return { id: config.accountId }; },
    customer: async () => { calls.push('customer'); return { id: 'cus_rider', livemode: false }; },
    price: async () => { calls.push('price'); return price; },
    checkout: async (params, options) => { calls.push('checkout'); assert.equal(params.customer, evidence.customerId); assert.equal(params.subscription_data.trial_period_days, 14); assert.equal(options.idempotencyKey, `rc-checkout-${config.accountId}-${reservation}`); return checkout; },
    portal: async params => { calls.push('portal'); assert.deepEqual(params, { customer: evidence.customerId, configuration: 'bpc_sandbox', return_url: `${config.origin}/?billing=manage` }); return portal; },
    ...overrides,
  };
  return { provider, calls };
}
const start = (provider: SandboxSessionProvider, ev = evidence, id = reservation, at = now) => createSandboxCheckout(provider, config, 'premium:month', ev, id, at);

describe('sandbox Stripe session orchestration', () => {
  it('verifies account, customer and price before creating an idempotent checkout', async () => {
    const { provider, calls } = fake();
    assert.deepEqual(await start(provider), { sessionId: checkout.id, url: checkout.url, expiresAt: checkout.expires_at * 1000 });
    assert.deepEqual(calls, ['account', 'customer', 'price', 'checkout']);
  });
  it('rejects bad reservation, time, offer or checkout evidence before provider access', async () => {
    const { provider, calls } = fake();
    for (const ev of [{ ...evidence, activeOrPendingSubscription: true }, { ...evidence, livemode: true }, { ...evidence, exclusiveCheckoutReservation: false }]) await assert.rejects(start(provider, ev));
    await assert.rejects(start(provider, evidence, 'short'));
    await assert.rejects(start(provider, evidence, reservation, NaN));
    await assert.rejects(start(provider, evidence, reservation, -1));
    await assert.rejects(createSandboxCheckout(provider, config, 'unknown', evidence, reservation, now));
    assert.deepEqual(calls, []);
  });
  it('does not create a session for another account, customer or deleted/live customer', async () => {
    await assert.rejects(start(fake({ account: async () => ({ id: 'acct_wrong' }) }).provider));
    for (const customer of [{ id: 'cus_other', livemode: false }, { id: 'cus_rider', livemode: true }, { id: 'cus_rider', deleted: true }, { id: 'cus_rider', livemode: false, deleted: true }]) {
      const { provider, calls } = fake({ customer: async () => customer });
      await assert.rejects(start(provider)); assert.ok(!calls.includes('checkout'));
    }
    await assert.rejects(createSandboxPortal(fake().provider, config, { ...evidence, customerId: 'bad' }, 'bpc_sandbox'));
  });
  it('rejects a mismatched, inactive, live or wrongly priced SKU before checkout', async () => {
    for (const invalid of [{ ...price, id: 'price_wrong' }, { ...price, livemode: true }, { ...price, active: false }, { ...price, currency: 'usd' }, { ...price, unit_amount: 999 }, { ...price, billing_scheme: 'tiered' }, { ...price, recurring: null }, { ...price, recurring: { ...price.recurring, interval: 'year' } }, { ...price, recurring: { ...price.recurring, interval_count: 2 } }, { ...price, recurring: { ...price.recurring, usage_type: 'metered' } }]) {
      const { provider, calls } = fake({ price: async () => invalid });
      await assert.rejects(start(provider)); assert.ok(!calls.includes('checkout'));
    }
  });
  it('rejects unsafe provider responses, including non-Stripe redirects', async () => {
    for (const invalid of [{ ...checkout, id: 'cs_live_abc' }, { ...checkout, livemode: true }, { ...checkout, customer: 'cus_other' }, { ...checkout, mode: 'payment' }, { ...checkout, status: 'complete' }, { ...checkout, expires_at: now / 1000 }, { ...checkout, expires_at: NaN }, ...[null, 'not a url', 'http://checkout.stripe.com/test', 'https://checkout.stripe.com.evil.test/test', 'https://user@checkout.stripe.com/test', 'https://user:password@checkout.stripe.com/test', 'https://checkout.stripe.com:8443/test'].map(url => ({ ...checkout, url }))]) await assert.rejects(start(fake({ checkout: async () => invalid }).provider));
  });
  it('creates a portal only for the bound customer and explicit sandbox configuration', async () => {
    const { provider, calls } = fake();
    assert.deepEqual(await createSandboxPortal(provider, config, evidence, 'bpc_sandbox'), { url: portal.url });
    assert.deepEqual(calls, ['account', 'customer', 'portal']);
    for (const ev of [{ ...evidence, accountId: 'acct_other' }, { ...evidence, livemode: true }]) await assert.rejects(createSandboxPortal(provider, config, ev, 'bpc_sandbox'));
    await assert.rejects(createSandboxPortal(provider, config, evidence, ''));
    for (const invalid of [{ ...portal, id: 'bad' }, { ...portal, livemode: true }, { ...portal, customer: 'cus_other' }, { ...portal, url: 'https://evil.test/' }]) await assert.rejects(createSandboxPortal(fake({ portal: async () => invalid }).provider, config, evidence, 'bpc_sandbox'));
  });
});
