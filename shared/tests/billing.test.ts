import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { APPLE_ANNUAL_PRODUCT_IDS, SUBSCRIPTION_FALLBACK_PRICES, SUBSCRIPTION_PRODUCT_IDS, compareTiers, higherTier, rideHostingBenefit, tierForProductId } from '../src/billing.ts';

describe('subscription plans', () => {
  it('maps store product IDs to tiers and nothing else', () => {
    assert.equal(tierForProductId(SUBSCRIPTION_PRODUCT_IDS.premium), 'premium');
    assert.equal(tierForProductId(SUBSCRIPTION_PRODUCT_IDS.premium_plus), 'premium_plus');
    assert.equal(tierForProductId('premium_yearly'), null);
    assert.deepEqual(SUBSCRIPTION_FALLBACK_PRICES, { premium: '£4.99', premium_plus: '£9.99' });
  });

  it('grants annual product tiers only for Apple and never accepts an unknown Apple product', () => {
    assert.equal(tierForProductId(APPLE_ANNUAL_PRODUCT_IDS.premium, 'apple'), 'premium');
    assert.equal(tierForProductId(APPLE_ANNUAL_PRODUCT_IDS.premium_plus, 'apple'), 'premium_plus');
    assert.equal(tierForProductId(APPLE_ANNUAL_PRODUCT_IDS.premium, 'google'), null);
    assert.equal(tierForProductId('unknown_annual', 'apple'), null);
  });

  it('describes the monthly group ride hosting benefit for every plan', () => {
    assert.equal(rideHostingBenefit('free'), 'Host 2 group rides per month');
    assert.equal(rideHostingBenefit('premium'), 'Host 10 group rides per month');
    assert.equal(rideHostingBenefit('premium_plus'), 'Unlimited group ride hosting');
  });

  it('orders tiers Free < Premium < Premium+', () => {
    assert.equal(higherTier('free', 'premium'), 'premium');
    assert.equal(higherTier('premium_plus', 'premium'), 'premium_plus');
    assert.equal(higherTier('premium', 'premium'), 'premium');
    assert.ok(compareTiers('premium_plus', 'free') > 0);
    assert.ok(compareTiers('free', 'premium') < 0);
    assert.equal(compareTiers('premium', 'premium'), 0);
  });
});
