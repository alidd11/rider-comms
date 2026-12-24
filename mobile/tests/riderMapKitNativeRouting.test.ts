import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

async function nativeModule(): Promise<string> {
  return readFile(new URL('../modules/rider-mapkit/ios/RiderMapKitModule.swift', import.meta.url), 'utf8');
}

// Static coverage of the Swift bridge contract. Provider behaviour and Swift
// compilation still need the native build and a signed-iPhone route check.
test('native routing filters motorway legs before limiting returned alternatives', async () => {
  const source = await nativeModule();
  assert.match(source, /request\.requestsAlternateRoutes = alternatives \|\| avoidHighways/);
  assert.match(source, /request\.highwayPreference = avoidHighways \? \.avoid : \.any/);
  assert.match(source, /guard #available\(iOS 16\.0, \*\) else \{ throw RouteLegFailure\.motorwayVerificationUnavailable \}/);
  assert.match(source, /routes = response\.routes\.filter \{ !\$0\.hasHighways \}\s+guard !routes\.isEmpty else \{ throw RouteLegFailure\.noMotorwayFreeRoute \}[\s\S]*return routes\.prefix\(3\)/);
  assert.match(source, /result\["hasHighways"\] = route\.hasHighways/);
});

test('native routing requests pedal-cycle directions explicitly and returns typed absence', async () => {
  const source = await nativeModule();
  assert.match(source, /guard let transportMode = RouteTransportMode\(rawValue: mode\) else \{ throw MapInputError\.invalid \}/);
  assert.match(source, /request\.transportType = mode == \.cycle \? \.cycling : \.automobile/);
  assert.match(source, /let avoidHighways = mode == \.drive && highways/);
  assert.match(source, /let avoidTolls = mode == \.drive && tolls/);
  assert.match(source, /response\.routes\.filter \{ \$0\.transportType == \.cycling \}/);
  assert.equal(source.match(/MKDirections\(request: request\)\.calculate\(\)/g)?.length, 1, 'no untyped driving rerun');
  assert.match(source, /catch let error as RouteLegFailure \{\s+return \["status": error\.rawValue\]\s+\}/);
  assert.match(source, /error\.code == MKError\.Code\.directionsNotFound\.rawValue \{\s+throw avoidHighways \? RouteLegFailure\.noMotorwayFreeRoute : RouteLegFailure\.noRoute/);
});
