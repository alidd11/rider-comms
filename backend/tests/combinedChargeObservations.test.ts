import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCombinedChargeObservations, type ObservedZoneDriving } from '../src/combinedChargeObservations.ts';
import type { ChargingRule } from '../src/chargingRules.ts';
import type { RouteChargeWindowPassage } from '../src/routeChargeWindowSummary.ts';
const rule: ChargingRule = {
  schemeId: 'london_ulez', unit: 'daily', sourceUrl: 'https://example.org/synthetic',
  checkedAt: '2026-11-20T00:00:00Z', effectiveFrom: '2026-11-01', effectiveThrough: '2026-12-31',
  exceptionsReviewedThrough: '2026-12-31', vehicleClasses: ['motorcycle'],
  weeklyWindows: Array.from({ length: 7 }, (_, dayOfWeek) => ({ dayOfWeek, startMinute: 0, endMinute: 1440 })),
  exceptions: [], waivingStatuses: ['exempt'],
};
const interval: ObservedZoneDriving = { eventId: 'inside', schemeId: 'london_ulez',
  startedAt: '2026-11-23T23:50:00Z', endedAt: '2026-11-24T00:10:00Z', evidence: 'continuous_driving_within_zone', rule };
const passage: RouteChargeWindowPassage = { eventId: 'entry', schemeId: 'london_ulez',
  earliestPassageAt: '2026-11-23T23:49:00Z', predictedPassageAt: '2026-11-23T23:49:30Z',
  latestPassageAt: '2026-11-23T23:50:00Z', roadEvidence: 'confirmed_crossing', rule };
test('counts zone occupancy across midnight without duplicating entry day', () => {
  const result = summarizeCombinedChargeObservations('motorcycle', [passage], [interval]);
  assert.equal(result.possibleDailyChargeDays, 2);
  assert.equal(result.unknownObservationCount, 0);
  assert.equal(result.routeCoverageComplete, false);
  assert.equal(result.productionApproved, false);
});
test('supports interval-only journeys beginning inside a zone', () => {
  assert.equal(summarizeCombinedChargeObservations('motorcycle', [], [interval]).possibleDailyChargeDays, 2);
});
test('keeps crossing tolls separate from daily zones', () => {
  const crossing: RouteChargeWindowPassage = { ...passage, eventId: 'tunnel', schemeId: 'blackwall_silvertown',
    rule: { ...rule, schemeId: 'blackwall_silvertown', unit: 'per_crossing' } };
  const result = summarizeCombinedChargeObservations('motorcycle', [crossing], [interval]);
  assert.equal(result.possibleDailyChargeDays, 2);
  assert.equal(result.possibleCrossingCharges, 1);
});
test('does not erase uncertainty from malformed or mismatched interval evidence', () => {
  for (const bad of [{ ...interval, evidence: 'unknown' as const }, { ...interval, zoneId: 'wrong_zone' },
    { ...interval, rule: { ...rule, schemeId: 'oxford_zez' as const } }, { ...interval, endedAt: 'invalid' }]) {
    const result = summarizeCombinedChargeObservations('motorcycle', [passage], [bad]);
    assert.equal(result.possibleDailyChargeDays, 1);
    assert.equal(result.unknownObservationCount, 1);
    assert.equal(result.needsVerification, true);
  }
});
test('rejects duplicate IDs across both observation types and excessive inputs', () => {
  assert.equal(summarizeCombinedChargeObservations('motorcycle', [passage], [{ ...interval, eventId: passage.eventId }]).reason, 'duplicate_event');
  assert.equal(summarizeCombinedChargeObservations('motorcycle', [], []).reason, 'no_evidence');
  assert.equal(summarizeCombinedChargeObservations('motorcycle', [], Array(257).fill(interval)).reason, 'invalid_observations');
});
test('keeps authority-specific CAZ dates distinct', () => {
  const a: ObservedZoneDriving = { ...interval, schemeId: 'uk_caz', zoneId: 'bradford_caz',
    rule: { ...rule, schemeId: 'uk_caz', zoneId: 'bradford_caz' } };
  const b: ObservedZoneDriving = { ...a, eventId: 'other', zoneId: 'birmingham_caz',
    rule: { ...a.rule, zoneId: 'birmingham_caz' } };
  assert.equal(summarizeCombinedChargeObservations('motorcycle', [], [a,b]).possibleDailyChargeDays, 4);
});
