import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { publicChatEntitlement, validPublicChatRadius } from '../src/publicChatEntitlement.ts';
import type { ZoneTier } from '@rider-comms/shared';

describe('public chat membership policy', () => {
  it('keeps the existing range for each tier by default', () => {
    for (const [tier, max] of [['free', 1], ['premium', 6], ['premium_plus', 20]] as const) {
      assert.deepEqual(publicChatEntitlement(tier, null, false), {
        radiusMiles: max, maxRadiusMiles: max, adjustableRadius: tier !== 'free', membershipBadge: null,
      });
      assert.equal(publicChatEntitlement(tier, undefined, false).radiusMiles, max);
    }
  });
  it('validates only whole-mile paid preferences in range or a reset', () => {
    for (const tier of ['free', 'premium', 'premium_plus'] as const) assert.equal(validPublicChatRadius(tier, null), true);
    assert.equal(validPublicChatRadius('free', 1), false);
    assert.equal(validPublicChatRadius('premium', 1), true);
    assert.equal(validPublicChatRadius('premium', 6), true);
    assert.equal(validPublicChatRadius('premium_plus', 20), true);
    for (const value of [undefined, '3', NaN, Infinity, -1, 0, 2.5, 7]) assert.equal(validPublicChatRadius('premium', value), false);
    assert.equal(validPublicChatRadius('premium_plus', 21), false);
  });
  it('reapplies the current tier maximum after a downgrade', () => {
    assert.equal(publicChatEntitlement('premium_plus', 12, false).radiusMiles, 12);
    assert.equal(publicChatEntitlement('premium', 12, false).radiusMiles, 6);
    assert.equal(publicChatEntitlement('free', 12, false).radiusMiles, 1);
    assert.equal(publicChatEntitlement('premium', 0, false).radiusMiles, 1);
    assert.equal(publicChatEntitlement('premium', 2, false).radiusMiles, 2);
  });
  it('does not widen the radius for malformed persisted preferences', () => {
    for (const value of ['5', NaN, Infinity, 3.5, {}, []]) assert.equal(publicChatEntitlement('premium_plus', value, false).radiusMiles, 1);
  });
  it('derives an optional badge from the verified tier, never a client-supplied badge', () => {
    assert.equal(publicChatEntitlement('free', null, true).membershipBadge, null);
    assert.equal(publicChatEntitlement('premium', null, true).membershipBadge, 'premium');
    assert.equal(publicChatEntitlement('premium_plus', null, true).membershipBadge, 'premium_plus');
    assert.equal(publicChatEntitlement('premium', null, 'premium_plus').membershipBadge, null);
  });
  it('rejects an unknown entitlement instead of granting paid features', () => {
    assert.throws(() => publicChatEntitlement('unknown' as ZoneTier, null, true), RangeError);
    assert.throws(() => validPublicChatRadius('unknown' as ZoneTier, null), RangeError);
  });
});
