import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenGraphDailyZones, type GraphDailyZoneEdge } from '../src/graphDailyZones.ts';
import type { GraphChargeTraversal } from '../src/graphChargeGates.ts';
const identity={schemaVersion:1 as const,routeId:'route-a',revision:2,graphBuildSha256:'a'.repeat(64),
  profileRevision:'research-1',vehicleClass:'motorcycle' as const};
const edge={occurrenceId:'one',directedEdgeId:'edge-a',direction:'forward' as const,traversal:'full' as const,
  earliestPassageAt:'2026-11-28T23:59:00Z',predictedPassageAt:'2026-11-29T00:00:00Z',latestPassageAt:'2026-11-29T00:01:00Z'};
const traversal:GraphChargeTraversal={...identity,edges:[edge]};
const row:GraphDailyZoneEdge={mappingId:'zone-a',schemeId:'london_ulez',directedEdgeId:'edge-a',direction:'forward',
  relation:'inside',sourceUrl:'https://example.org/synthetic',checkedAt:'2026-11-20T00:00:00Z',
  effectiveFrom:'2026-11-01',effectiveThrough:'2026-12-01'};
const run=(mappings:GraphDailyZoneEdge[]=[row],route:GraphChargeTraversal=traversal)=>
  screenGraphDailyZones(identity,route,{graphBuildSha256:identity.graphBuildSha256,mappings});
test('daily candidates remain unknown road evidence and never establish occupancy',()=>{
  const out=run();
  assert.equal(out.status,'screened');
  assert.equal(out.candidates.length,1);
  assert.equal(out.candidates[0]?.roadEvidence,'unknown');
  assert.equal(out.routeCoverageComplete,false);
  assert.equal(out.productionApproved,false);
  assert.equal(out.requiresRoadReview,true);
});
test('partial, boundary, unmatched, stale and midnight validity changes stay uncertain',()=>{
  for(const out of [run([{...row,relation:'boundary'}]),run([{...row,checkedAt:'2026-09-01T00:00:00Z'}]),
    run([{...row,effectiveThrough:'2026-11-28'}]),run([{...row,direction:'reverse'}]),
    run([row],{...traversal,edges:[{...edge,traversal:'partial'}]})]){
    assert.equal(out.candidates.length,0);
    assert.equal(out.unmatchedOrUncertainEdgeCount,1);
    assert.equal(out.routeCoverageComplete,false);
  }
});
test('outside mapping is not a charge-free conclusion; repeated occurrences remain distinct',()=>{
  const out=run([{...row,relation:'outside'}]);
  assert.equal(out.candidates.length,0);
  assert.equal(out.routeCoverageComplete,false);
  assert.deepEqual(run([row],{...traversal,edges:[edge,{...edge,occurrenceId:'two'}]}).candidates.map(c=>c.occurrenceId),['one','two']);
});
test('rejects conflicting mappings, per-crossing schemes, missing CAZ identity and stale routes',()=>{
  for(const mappings of [[row,{...row,mappingId:'conflict',relation:'outside' as const}],
    [{...row,schemeId:'dart_charge' as const}],[{...row,schemeId:'uk_caz' as const}]])
    assert.equal(run(mappings).reason,'invalid_catalogue');
  assert.equal(run([row],{...traversal,revision:3}).reason,'stale_route');
  assert.equal(run([row],{...traversal,vehicleClass:'car'}).reason,'vehicle_or_profile_mismatch');
  assert.equal(run([row],{...traversal,edges:[edge,edge]}).reason,'invalid_traversal');
});
