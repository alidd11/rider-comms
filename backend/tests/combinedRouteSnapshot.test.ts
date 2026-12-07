import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewCombinedRouteSnapshot } from '../src/combinedRouteSnapshot.ts';
import type { ChargingRule } from '../src/chargingRules.ts';

const identity = { schemaVersion: 1, routeId: 'route-a', revision: 2, graphBuildSha256: 'a'.repeat(64),
  profileRevision: 'uk-research-1', vehicleClass: 'motorcycle' };
const rule: ChargingRule = { schemeId: 'london_ulez', unit: 'daily', sourceUrl: 'https://example.org/synthetic',
  checkedAt: '2026-11-20T00:00:00Z', effectiveFrom: '2026-11-01', effectiveThrough: '2026-12-31',
  exceptionsReviewedThrough: '2026-12-31', vehicleClasses: ['motorcycle'],
  weeklyWindows: Array.from({length:7}, (_,dayOfWeek)=>({dayOfWeek,startMinute:0,endMinute:1440})),
  exceptions: [], waivingStatuses: ['exempt'] };
const crossing = { ...identity, occurrenceId: 'entry', directedEdgeId: 'edge-1', direction: 'forward',
  passage: { eventId: 'entry', schemeId: 'london_ulez', rule, roadEvidence: 'confirmed_crossing',
    earliestPassageAt:'2026-11-23T23:48:00Z', predictedPassageAt:'2026-11-23T23:49:00Z', latestPassageAt:'2026-11-23T23:50:00Z' }};
const interval = { ...identity, occurrenceId: 'inside', directedEdgeIds: ['edge-1','edge-2'],
  interval: { eventId: 'inside', schemeId: 'london_ulez', rule, evidence:'continuous_driving_within_zone',
    startedAt:'2026-11-23T23:50:00Z', endedAt:'2026-11-24T00:10:00Z' }};
const snapshot = { ...identity, observations: [crossing], zoneIntervals: [interval] };
test('coherent crossing and in-zone observations deduplicate across midnight', () => {
  const out = reviewCombinedRouteSnapshot(identity,snapshot);
  assert.equal(out.status,'internally_consistent');
  assert.equal(out.summary?.possibleDailyChargeDays,2);
  assert.equal(out.routeCoverageComplete,false);
  assert.equal(out.productionApproved,false);
  assert.equal(reviewCombinedRouteSnapshot(identity,{...snapshot,observations:[]}).summary?.possibleDailyChargeDays,2);
});
test('rejects stale route and graph for either observation kind', () => {
  assert.equal(reviewCombinedRouteSnapshot({...identity,revision:3},snapshot).reason,'crossing_snapshot_rejected');
  for (const change of [{routeId:'other'}, {revision:1}])
    assert.equal(reviewCombinedRouteSnapshot(identity,{...snapshot,zoneIntervals:[{...interval,...change}]}).reason,'stale_interval_route');
  assert.equal(reviewCombinedRouteSnapshot(identity,{...snapshot,zoneIntervals:[{...interval,graphBuildSha256:'b'.repeat(64)}]}).reason,'interval_graph_mismatch');
});
test('rejects invalid interval metadata and duplicate crossing IDs', () => {
  for (const bad of [null,{...interval,directedEdgeIds:[]},{...interval,directedEdgeIds:['bad id']},
    {...interval,occurrenceId:'other'},{...interval,interval:{...interval.interval,endedAt:'invalid'}}])
    assert.equal(reviewCombinedRouteSnapshot(identity,{...snapshot,zoneIntervals:[bad]}).reason,'invalid_interval');
  assert.equal(reviewCombinedRouteSnapshot(identity,{...snapshot,zoneIntervals:[{...interval,occurrenceId:'entry',interval:{...interval.interval,eventId:'entry'}}]}).reason,'combined_projection_rejected');
  assert.equal(reviewCombinedRouteSnapshot(identity,{...snapshot,zoneIntervals:null}).reason,'invalid_interval_list');
});
test('withholds all operator waivers even when a passage supplies a binding', () => {
  const bound = {...crossing, passage:{...crossing.passage,activeVehicleBindingId:'a'.repeat(32),
    entitlement:{schemeId:'london_ulez',vehicleClass:'motorcycle',status:'exempt',source:'operator_verified',
      vehicleBindingId:'a'.repeat(32),checkedAt:'2026-11-23T00:00:00Z',validThrough:'2026-11-24'}}};
  const out = reviewCombinedRouteSnapshot(identity,{...snapshot,observations:[bound],zoneIntervals:[]});
  assert.equal(out.summary?.possibleDailyChargeDays,1);
  assert.equal(out.productionApproved,false);
});
