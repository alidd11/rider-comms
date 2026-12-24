import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effectiveNearbyRange, isNearbyRangePreset, nearbyRangeOptions } from '../src/nearbyRange.ts';
import { computeZonePairsFor } from '../src/zoneMatcher.ts';

test('each plan can choose shorter distances or its own maximum', () => {
  assert.deepEqual(nearbyRangeOptions('free'), [0.5, 1]);
  assert.deepEqual(nearbyRangeOptions('premium'), [0.5, 1, 3, 6]);
  assert.deepEqual(nearbyRangeOptions('premium_plus'), [0.5, 1, 3, 6, 10, 20]);
});

test('old clients keep their current maximum; a rider’s explicit choice does not increase with an upgrade', () => {
  assert.equal(effectiveNearbyRange('free', undefined), 1);
  assert.equal(effectiveNearbyRange('premium', undefined), 6);
  assert.equal(effectiveNearbyRange('premium_plus', undefined), 20);
  assert.equal(effectiveNearbyRange('premium_plus', 0.5), 0.5);
  assert.equal(effectiveNearbyRange('premium_plus', 6), 6);
});

test('a stale wider choice is clamped on a downgrade', () => {
  assert.equal(effectiveNearbyRange('free', 20), 1);
  assert.equal(effectiveNearbyRange('premium', 10), 6);
});

test('only known numeric presets are accepted as choices', () => {
  for (const invalid of [undefined, null, '3', -1, 0, 2, NaN, Infinity, {}, 999]) {
    assert.equal(isNearbyRangePreset(invalid), false);
    assert.equal(effectiveNearbyRange('free', invalid), 1);
  }
  for (const valid of [0.5, 1, 3, 6, 10, 20]) assert.equal(isNearbyRangePreset(valid), true);
});

test('a chosen range cuts off existing pairs in both directions without a legacy exit margin', () => {
  const rider = { id: 'a', location: { lat: 0, lon: 0 }, radiusMiles: 3, updatedAt: 0 };
  // ~0.54 miles: above the chosen 0.5-mile cap but inside the old 15% exit margin.
  const peer = { id: 'b', location: { lat: 0.0078, lon: 0 }, radiusMiles: 0.5, updatedAt: 0 };
  assert.equal(computeZonePairsFor(rider, [peer], new Set(['b'])).length, 1);
  const explicit = { ...peer, radiusIsExplicit: true };
  assert.deepEqual(computeZonePairsFor(rider, [explicit], new Set(['b'])), []);
  assert.deepEqual(computeZonePairsFor(explicit, [rider], new Set(['a'])), []);
});
