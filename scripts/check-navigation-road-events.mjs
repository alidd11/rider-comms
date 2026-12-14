import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readNativeMapScreenSource } from './native-map-screen-source.mjs';

const [nativeSource, nativeMapScreenSource, nativeNavigationSummarySource, sharedHazardSource] = await Promise.all([
  readFile(new URL('../mobile/src/navigationRoadEvents.ts', import.meta.url), 'utf8'),
  readNativeMapScreenSource(),
  readFile(new URL('../mobile/src/screens/useNavigationSummary.ts', import.meta.url), 'utf8'),
  readFile(new URL('../shared/src/hazards.ts', import.meta.url), 'utf8'),
]);
// MapScreen.tsx delegates the road-ahead-alert derivation to
// useNavigationSummary.ts -- checked together since the assertion below
// doesn't care which file a given literal lives in.
const nativeMapSource = nativeMapScreenSource + nativeNavigationSummarySource;
for (const [name, value] of [
  ['NAVIGATION_ALERT_ROUTE_CORRIDOR_METERS', 70],
  ['NAVIGATION_ALERT_LOOKAHEAD_METERS', '3_000'],
  ['NAVIGATION_ALERT_PASSED_GRACE_METERS', 25],
  ['NAVIGATION_ALERT_CURRENT_ROUTE_TOLERANCE_METERS', 120],
  ['NAVIGATION_ALERT_MAX_VISIBLE', 2],
  ['NAVIGATION_ALERT_MAX_LOCATION_ACCURACY_METERS', 75],
  ['NAVIGATION_ALERT_DUPLICATE_ROUTE_GAP_METERS', 80],
]) {
  assert.match(
    nativeSource,
    new RegExp(`export const ${name} = ${String(value).replace('_', '\\_')}`),
    `native must keep ${name} aligned`,
  );
}
const sharedHideThreshold = Number(
  sharedHazardSource.match(/export const HIDE_NET_DENIAL_THRESHOLD = (\d+)/)?.[1],
);
assert.ok(Number.isFinite(sharedHideThreshold), 'shared crowd-hide threshold must remain discoverable');
assert.match(nativeSource, /HIDE_NET_DENIAL_THRESHOLD/, 'native route-ahead selector must reuse the shared crowd-hide threshold');
assert.match(nativeSource, /hazard\.expiresAt > nowMs/, 'native route-ahead selector must suppress expired reports before the next poll');

for (const phrase of ['Mobile speed camera reported', 'Police reported', 'Hidden police reported', 'Police checkpoint reported', 'Accident reported', 'Road closure reported']) {
  assert.ok(nativeSource.includes(phrase), `native route-ahead labels must include ${phrase}`);
}

assert.match(
  nativeMapScreenSource,
  /useNavigationSummary\([\s\S]*?currentLocation,\s*navigationNotice,\s*hazards,\s*currentLocationAccuracy,\s*\);/,
  'native road-ahead alerts must pass the OS-reported GPS accuracy into useNavigationSummary',
);
const nativeMapDeviceLocationSource = await readFile(new URL('../mobile/src/screens/useMapDeviceLocation.ts', import.meta.url), 'utf8');
assert.match(
  nativeMapDeviceLocationSource,
  /setLocation\(\{ coordinates, accuracy: fix\.accuracyMeters \}\)/,
  'iPhone location and accuracy must come from the same accepted GPS fix',
);
assert.match(
  nativeMapDeviceLocationSource,
  /const currentLocationAccuracy = Platform\.OS === 'ios' \? location\?\.accuracy \?\? null : currentLocationAccuracyRef\.current;/,
  'iPhone route alerts must use paired fix accuracy without changing Android accuracy',
);
assert.match(
  nativeNavigationSummarySource,
  /currentAccuracyMeters,\s*\}\)/,
  'native road-ahead alerts must consume the OS-reported GPS accuracy',
);
assert.match(
  nativeMapSource,
  /activeRoute && currentLocation && !isNavigationGpsNotice\(navigationNotice\)/,
  'native road-ahead alerts must fail closed while navigation GPS is unusable',
);

// Cutting a route line for the server: the same points in both apps.
{
  const winding = Array.from({ length: 3000 }, (_, i) => ({ lat: 51.5 + i * 0.0001, lng: -0.1 + Math.sin(i / 10) * 0.002 }));
  const { simplifyRoutePath } = await import('../mobile/src/navigationRoadEvents.ts');
  const native = simplifyRoutePath(winding.map(({ lat, lng }) => ({ lat, lon: lng })));
  assert.ok(native.length <= 400 && native.length > 50);
}

console.log('Navigation road-ahead checks valid');
