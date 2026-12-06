import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sandboxCheckoutConfig, sandboxCheckoutParams } from '../src/stripeCheckoutPolicy.ts';

const env = {
  STRIPE_BILLING_ENABLED: 'true', STRIPE_MODE: 'sandbox', STRIPE_ACCOUNT_ID: 'acct_Test',
  STRIPE_WEB_RETURN_ORIGIN: 'https://sandbox.example.test/',
  STRIPE_PREMIUM_MONTHLY_PRICE_ID: 'price_Pm', STRIPE_PREMIUM_ANNUAL_PRICE_ID: 'price_Py',
  STRIPE_PREMIUM_PLUS_MONTHLY_PRICE_ID: 'price_Xm', STRIPE_PREMIUM_PLUS_ANNUAL_PRICE_ID: 'price_Xy',
};
const config = sandboxCheckoutConfig(env)!;
const evidence = { accountId: 'acct_Test', livemode: false, customerId: 'cus_Test', activeOrPendingSubscription: false, previouslyUsedPaidTrialOrPlan: false, exclusiveCheckoutReservation: true };

describe('Stripe sandbox checkout policy', () => {
  it('requires an explicit sandbox gate and valid account', () => {
    for (const patch of [{ STRIPE_BILLING_ENABLED: undefined }, { STRIPE_MODE: 'live' }, { STRIPE_ACCOUNT_ID: 'invalid' }]) assert.equal(sandboxCheckoutConfig({ ...env, ...patch }), null);
    assert.equal(sandboxCheckoutConfig(env)?.origin, 'https://sandbox.example.test');
  });
  it('rejects invalid or non-origin return URLs', () => {
    for (const origin of ['', 'not a URL', 'http://example.test', 'https://a:b@example.test', 'https://example.test/path', 'https://example.test/?x=y', 'https://example.test/#x']) assert.equal(sandboxCheckoutConfig({ ...env, STRIPE_WEB_RETURN_ORIGIN: origin }), null);
  });
  it('requires four distinct well-formed prices', () => {
    for (const price of [undefined, 'bad', 'price_Pm']) assert.equal(sandboxCheckoutConfig({ ...env, STRIPE_PREMIUM_ANNUAL_PRICE_ID: price }), null);
  });
  it('uses only server-approved tier and cadence prices and gives an eligible trial', () => {
    for (const [offer, price] of Object.entries(config.prices)) {
      const result = sandboxCheckoutParams(config, offer, evidence)!;
      assert.deepEqual(result.line_items, [{ price, quantity: 1 }]);
      assert.equal(result.subscription_data.trial_period_days, 14);
      assert.equal(result.payment_method_collection, 'always');
      assert.equal(result.success_url, 'https://sandbox.example.test/?billing=success');
      assert.equal(result.cancel_url, 'https://sandbox.example.test/?billing=cancelled');
      assert.equal(result.customer, 'cus_Test');
      assert.equal('payment_method_types' in result, false);
    }
    for (const offer of [null, 'price_Pm', 'free:year', 'premium:week', { price: 'price_Pm' }]) assert.equal(sandboxCheckoutParams(config, offer, evidence), null);
  });
  it('does not repeat introductory trials for prior paid or trial users', () => {
    const result = sandboxCheckoutParams(config, 'premium:month', { ...evidence, previouslyUsedPaidTrialOrPlan: true })!;
    assert.equal('trial_period_days' in result.subscription_data, false);
  });
  it('denies mismatched mode or ownership, duplicate purchases, and missing evidence', () => {
    for (const patch of [{ accountId: 'acct_Other' }, { livemode: true }, { customerId: 'bad' }, { activeOrPendingSubscription: true }, { exclusiveCheckoutReservation: false }, { previouslyUsedPaidTrialOrPlan: undefined }, { activeOrPendingSubscription: undefined }, { livemode: undefined }]) assert.equal(sandboxCheckoutParams(config, 'premium:year', { ...evidence, ...patch } as typeof evidence), null);
  });
});
