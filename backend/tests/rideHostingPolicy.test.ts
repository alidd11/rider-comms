import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hostingAllowance, hostingMonth, type HostingTier } from '../src/rideHostingPolicy.ts';

describe('group ride hosting allowance policy', () => {
  it('allows two free rides, including pending reservations', () => {
    assert.deepEqual(hostingAllowance('free', 0, 0), { limit: 2, used: 0, reserved: 0, remaining: 2, canHost: true });
    assert.equal(hostingAllowance('free', 1, 0).remaining, 1);
    assert.equal(hostingAllowance('free', 1, 1).canHost, false);
    assert.equal(hostingAllowance('free', 2, 0).canHost, false);
    assert.equal(hostingAllowance('free', 0, 2).canHost, false);
    assert.equal(hostingAllowance('free', 5, 0).remaining, 0);
  });
  it('releases a cancelled unstarted reservation without refunding used rides', () => {
    assert.equal(hostingAllowance('free', 1, 1).canHost, false);
    assert.equal(hostingAllowance('free', 1, 0).canHost, true);
    assert.equal(hostingAllowance('free', 2, 0).canHost, false);
  });
  it('permits paid hosting without a subscription quota and retains usage for downgrades', () => {
    for (const tier of ['premium', 'premium_plus'] as const) {
      assert.deepEqual(hostingAllowance(tier, 20, 3), { limit: null, used: 20, reserved: 3, remaining: null, canHost: true });
    }
    assert.equal(hostingAllowance('free', 20, 3).canHost, false);
  });
  it('supports an authorised configured allowance', () => {
    assert.equal(hostingAllowance('free', 1, 1, 4).remaining, 2);
    assert.equal(hostingAllowance('free', 0, 0, 0).canHost, false);
  });
  it('resets at UK calendar month boundaries, including summer and year rollover', () => {
    for (const [iso, expected] of [
      ['2026-11-30T23:59:59Z', '2026-11'], ['2026-12-01T00:00:00Z', '2026-12'],
      ['2026-06-30T22:59:59Z', '2026-06'], ['2026-06-30T23:00:00Z', '2026-07'],
      ['2026-12-31T23:59:59Z', '2026-12'], ['2027-01-01T00:00:00Z', '2027-01'],
    ]) assert.equal(hostingMonth(Date.parse(iso)), expected);
  });
  it('rejects invalid inputs rather than returning an unlimited allowance', () => {
    for (const n of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => hostingAllowance('free', n, 0), RangeError);
      assert.throws(() => hostingAllowance('free', 0, n), RangeError);
      assert.throws(() => hostingAllowance('free', 0, 0, n), RangeError);
    }
    assert.throws(() => hostingAllowance('free', Number.MAX_SAFE_INTEGER, 1), RangeError);
    assert.throws(() => hostingAllowance('unknown' as HostingTier, 0, 0), RangeError);
    assert.throws(() => hostingMonth(NaN), RangeError);
    assert.throws(() => hostingMonth(1e20), RangeError);
  });
});
