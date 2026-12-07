import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenGraphChargeGates, type GraphChargeGate, type TraversedChargeEdge, type GraphChargeCatalogue } from '../src/graphChargeGates.ts';
// All graph IDs, source data and traversals are synthetic, never operator evidence.
const identity={schemaVersion:1 as const,routeId:'route-a',revision:2,graphBuildSha256:'a'.repeat(64),
  profileRevision:'uk-research-1',vehicleClass:'motorcycle' as const};
const gate:GraphChargeGate={gateId:'tunnel',schemeId:'blackwall_silvertown',directedEdgeId:'edge-1',direction:'forward',
  sourceUrl:'https://example.org/synthetic',checkedAt:'2026-11-20T00:00:00Z',effectiveFrom:'2026-11-01',effectiveThrough:'2026-12-31'};
const edge:TraversedChargeEdge={occurrenceId:'first',directedEdgeId:'edge-1',direction:'forward',traversal:'full',
  earliestPassageAt:'2026-11-28T12:00:00Z',predictedPassageAt:'2026-11-28T12:01:00Z',latestPassageAt:'2026-11-28T12:02:00Z'};
const catalogue:GraphChargeCatalogue={graphBuildSha256:identity.graphBuildSha256,gates:[gate]};
const run=(edges:TraversedChargeEdge[]=[edge],cat:GraphChargeCatalogue=catalogue)=>
  screenGraphChargeGates(identity,{...identity,edges},cat);
test('identifies graph-bound directional candidates without granting verified road evidence',()=>{
  const out=run();
  assert.equal(out.status,'screened');
  assert.equal(out.candidates.length,1);
  assert.equal(out.candidates[0]?.roadEvidence,'unknown');
  assert.equal(out.routeCoverageComplete,false);
  assert.equal(out.productionApproved,false);
  assert.deepEqual(out.routeIdentity,identity);
  assert.notEqual(out.routeIdentity,identity);
});
test('reverse, partial and unknown traversal remain unknown',()=>{
  for(const change of [{direction:'reverse' as const},{traversal:'partial' as const},{traversal:'unknown' as const},{directedEdgeId:'other'}]){
    const out=run([{...edge,...change}]);
    assert.equal(out.candidates.length,0);
    assert.equal(out.unknownEdgeCount,1);
  }
});
test('repeated edge occurrences remain distinct, duplicate occurrence IDs rejected',()=>{
  const out=run([edge,{...edge,occurrenceId:'second'}]);
  assert.deepEqual(out.candidates.map(c=>c.occurrenceId),['first','second']);
  assert.equal(run([edge,edge]).reason,'invalid_traversal');
});
test('rejects stale route revision and mismatched graph catalogue',()=>{
  assert.equal(screenGraphChargeGates(identity,{...identity,revision:1,edges:[edge]},catalogue).reason,'stale_route');
  assert.equal(run([edge],{...catalogue,graphBuildSha256:'b'.repeat(64)}).reason,'graph_mismatch');
});
test('stale or out-of-validity evidence does not produce a candidate',()=>{
  for(const change of [{checkedAt:'2026-09-01T00:00:00Z'},{checkedAt:'2026-11-28T12:01:00Z'},{effectiveThrough:'2026-11-27'}]){
    const out=run([edge],{...catalogue,gates:[{...gate,...change}]});
    assert.equal(out.unknownEdgeCount,1);assert.equal(out.candidates.length,0);
  }
});
test('rejects duplicate scheme-edge mappings, daily schemes, invalid source and malformed windows',()=>{
  for(const gates of [[gate,{...gate,gateId:'other'}],[{...gate,schemeId:'london_ulez' as const}],
    [{...gate,sourceUrl:'http://example.org'}],[{...gate,effectiveFrom:'2026-02-30'}]])
    assert.equal(run([edge],{...catalogue,gates}).reason,'invalid_catalogue');
  assert.equal(run([{...edge,latestPassageAt:'2026-11-28T15:00:00Z'}]).reason,'invalid_traversal');
  assert.equal(run([{...edge,earliestPassageAt:'invalid'}]).reason,'invalid_traversal');
  assert.equal(run([{...edge,predictedPassageAt:'2026-11-28T12:03:00Z'}]).reason,'invalid_traversal');
});

test('rejects changed vehicle, costing profile and unsupported identity before screening',()=>{
  for(const change of [{vehicleClass:'car' as const},{profileRevision:'uk-research-2'}]){
    const out=screenGraphChargeGates(identity,{...identity,...change,edges:[edge]},catalogue);
    assert.equal(out.reason,'vehicle_or_profile_mismatch');
    assert.equal(out.routeIdentity,undefined);
    assert.deepEqual(out.candidates,[]);
  }
  for(const change of [{schemaVersion:2},{profileRevision:''},{vehicleClass:'scooter'},{revision:-1}]){
    const invalid={...identity,...change} as typeof identity;
    assert.equal(screenGraphChargeGates(invalid,{...identity,edges:[edge]},catalogue).reason,'invalid_route');
    assert.equal(screenGraphChargeGates(identity,{...invalid,edges:[edge]},catalogue).reason,'invalid_route');
  }
});
