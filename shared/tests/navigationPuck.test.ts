import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  routeTrafficLines,
  buildNavigationPathIndex,
  matchFixToPath,
  navigationFixAgeSeconds,
  navigationPuckConeDegrees,
  navigationPuckTravelHeading,
  navigationManeuverArrow,
  navigationTripSeconds,
  recordNavigationTripFix,
  startNavigationTrip,
  navigationPathPointAt,
  predictNavigationPuck,
  type PuckCoordinate,
} from '../src/navigationPuck.ts';

const M_PER_DEG_LAT = 111_195;
const ORIGIN = { lat: 51.5, lon: -0.12 };
const mPerDegLon = M_PER_DEG_LAT * Math.cos(ORIGIN.lat * Math.PI / 180);
/** Local metres (east, north) to a coordinate near ORIGIN. */
const at = (east: number, north: number): PuckCoordinate => ({
  lat: ORIGIN.lat + north / M_PER_DEG_LAT,
  lon: ORIGIN.lon + east / mPerDegLon,
});
const toLocal = (point: PuckCoordinate) => ({
  east: (point.lon - ORIGIN.lon) * mPerDegLon,
  north: (point.lat - ORIGIN.lat) * M_PER_DEG_LAT,
});
const metres = (a: PuckCoordinate, b: PuckCoordinate) => {
  const pa = toLocal(a);
  const pb = toLocal(b);
  return Math.hypot(pa.east - pb.east, pa.north - pb.north);
};

// 500 m north, a right turn, 500 m east, a left turn, 500 m north.
const ROUTE = [at(0, 0), at(0, 500), at(500, 500), at(500, 1000)];
const index = buildNavigationPathIndex(ROUTE);

test('path index measures the route', () => {
  assert.ok(Math.abs(index.totalMeters - 1500) < 1);
  const corner = navigationPathPointAt(index, 500)!;
  assert.ok(metres(corner, at(0, 500)) < 0.5);
  const along = navigationPathPointAt(index, 750)!;
  assert.ok(metres(along, at(250, 500)) < 0.5);
  assert.ok(Math.abs(along.bearingDegrees! - 90) < 0.5);
});

test('a fix beside the road snaps onto it', () => {
  const match = matchFixToPath(index, { ...at(9, 200), accuracyMeters: 10, headingDegrees: 2, speedMps: 12 });
  assert.equal(match.snapped, true);
  assert.ok(metres(match, at(0, 200)) < 0.5);
  assert.ok(Math.abs(match.distanceAlongMeters - 200) < 0.5);
  assert.ok(Math.abs(match.offsetMeters - 9) < 0.5);
});

test('a fix far from the route, or riding the wrong way, is drawn where GPS says', () => {
  const far = matchFixToPath(index, { ...at(60, 200), accuracyMeters: 8, speedMps: 12 });
  assert.equal(far.snapped, false);
  assert.ok(metres(far, at(60, 200)) < 0.01);
  const wrongWay = matchFixToPath(index, { ...at(5, 200), accuracyMeters: 8, headingDegrees: 180, speedMps: 12 });
  assert.equal(wrongWay.snapped, false);
  // Slow enough that GPS heading is noise: still snaps.
  const slow = matchFixToPath(index, { ...at(5, 200), accuracyMeters: 8, headingDegrees: 180, speedMps: 1 });
  assert.equal(slow.snapped, true);
});

test('the previous match keeps the puck on the right leg of a hairpin', () => {
  // Two parallel legs 15 m apart: up the west side, back down the east side.
  const hairpin = buildNavigationPathIndex([at(0, 0), at(0, 300), at(15, 300), at(15, 0)]);
  // Without history the closest leg wins (the east leg, 6 m away).
  const fix = { ...at(9, 100), accuracyMeters: 10, speedMps: 2 };
  assert.ok(matchFixToPath(hairpin, fix).distanceAlongMeters > 300);
  // Having just been 90 m up the west leg, it stays on the west leg.
  const continued = matchFixToPath(hairpin, fix, 90);
  assert.ok(continued.distanceAlongMeters < 120);
});

test('after a long GPS gap the puck catches up instead of sticking', () => {
  // Last matched at 100 m; the next fix (after a tunnel) is 1.2 km on.
  const match = matchFixToPath(index, { ...at(500, 800), accuracyMeters: 8, headingDegrees: 0, speedMps: 15 }, 100);
  assert.equal(match.snapped, true);
  assert.ok(Math.abs(match.distanceAlongMeters - 1300) < 1);
});

test('prediction carries the puck along the route, round corners', () => {
  const match = matchFixToPath(index, { ...at(0, 480), accuracyMeters: 5, headingDegrees: 0, speedMps: 20 });
  const ahead = predictNavigationPuck(index, match, 20, 1.5);
  // 30 m on from 480 m: round the corner, 10 m along the eastbound leg.
  assert.ok(metres(ahead, at(10, 500)) < 0.5);
  assert.ok(Math.abs(ahead.bearingDegrees! - 90) < 0.5);
});

test('prediction is capped and unsnapped fixes follow the GPS heading', () => {
  const match = matchFixToPath(index, { ...at(0, 100), accuracyMeters: 5, speedMps: 40 });
  const capped = predictNavigationPuck(index, match, 40, 10);
  assert.ok(Math.abs(toLocal(capped).north - 160) < 0.5);
  const offRoute = matchFixToPath(index, { ...at(100, 100), accuracyMeters: 5, headingDegrees: 90, speedMps: 10 });
  const predicted = predictNavigationPuck(index, offRoute, 10, 1);
  assert.ok(metres(predicted, at(110, 100)) < 0.5);
  assert.equal(navigationFixAgeSeconds(1_000, 1_800), 0.8);
  assert.equal(navigationFixAgeSeconds(1_000, 60_000), 2.5);
  assert.equal(navigationFixAgeSeconds(5_000, 1_000), 0);
  assert.equal(navigationFixAgeSeconds(undefined, 1_000), 0);
});

test('replayed ride: the puck sits much closer to the rider than raw GPS', () => {
  // A rider at 13.4 m/s (30 mph) with a GPS fix each second that is 1 s old
  // on arrival and up to 12 m off to the side. Deterministic noise.
  const speed = 13.4;
  let seed = 7;
  const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
  let rawError = 0;
  let puckError = 0;
  let samples = 0;
  let previousAlong: number | null = null;
  for (let second = 2; second < 100; second += 1) {
    const truthNow = navigationPathPointAt(index, speed * second)!;
    const fixTruth = navigationPathPointAt(index, speed * (second - 1))!;
    const bearing = fixTruth.bearingDegrees! * Math.PI / 180;
    const sideways = noise() * 12;
    const local = toLocal(fixTruth);
    const raw = at(local.east + Math.cos(bearing) * sideways, local.north - Math.sin(bearing) * sideways);
    const match = matchFixToPath(index, {
      ...raw,
      accuracyMeters: 10,
      headingDegrees: fixTruth.bearingDegrees! + noise() * 15,
      speedMps: speed,
    }, previousAlong);
    previousAlong = match.distanceAlongMeters;
    const puck = predictNavigationPuck(index, match, speed, 1);
    rawError += metres(raw, truthNow);
    puckError += metres(puck, truthNow);
    samples += 1;
  }
  rawError /= samples;
  puckError /= samples;
  assert.ok(rawError > 12, `raw GPS error ${rawError.toFixed(1)} m`);
  assert.ok(puckError < 2, `puck error ${puckError.toFixed(1)} m`);
  if (process.env.PUCK_REPORT) console.log(`raw ${rawError.toFixed(1)} m, puck ${puckError.toFixed(1)} m`);
});

test('off-route needs a confident fix away from both the current and next step', async () => {
  const { navigationRouteStatus, NAV_OFF_ROUTE_RADIUS_M } = await import('../src/navigationPuck.ts');
  assert.equal(navigationRouteStatus(20, 200, 8), 'on');
  assert.equal(navigationRouteStatus(NAV_OFF_ROUTE_RADIUS_M + 1, null, 8), 'off');
  // Already turned at the junction: far from this step, on the next one.
  assert.equal(navigationRouteStatus(90, 12, 8), 'on');
  // A tunnel or urban-canyon fix can't decide either way.
  assert.equal(navigationRouteStatus(140, 140, 85), 'unknown');
  // No accuracy reported: judge on distance alone.
  assert.equal(navigationRouteStatus(140, Number.NaN, undefined), 'off');
});

test('the cone points the way the rider travels relative to the rotated map', () => {
  // Heading-up follow: the map turns with the rider, so the cone points up.
  assert.equal(navigationPuckConeDegrees(87, 87), 0);
  assert.equal(navigationPuckConeDegrees(90, 0), 90);
  assert.equal(navigationPuckConeDegrees(10, 350), 20);
  assert.equal(navigationPuckConeDegrees(350, 10), 340);
  // Rounded to 5 degrees, and 358 wraps to straight up.
  assert.equal(navigationPuckConeDegrees(92, 0), 90);
  assert.equal(navigationPuckConeDegrees(358, 0), 0);
  // An unknown map rotation counts as north-up.
  assert.equal(navigationPuckConeDegrees(45, null), 45);
  // No trustworthy direction hides the cone (iOS reports -1 when stopped).
  assert.equal(navigationPuckConeDegrees(-1, 0), null);
  assert.equal(navigationPuckConeDegrees(null, 0), null);
  assert.equal(navigationPuckConeDegrees(Number.NaN, 0), null);
});

test('the trip adds up distance from confident fixes and ignores drift', () => {
  let trip = startNavigationTrip(1_000);
  trip = recordNavigationTripFix(trip, { ...at(0, 0), accuracyMeters: 8 });
  assert.equal(trip.distanceMeters, 0);
  trip = recordNavigationTripFix(trip, { ...at(0, 100), accuracyMeters: 8 });
  assert.ok(Math.abs(trip.distanceMeters - 100) < 0.5);
  // Drift while stopped, an uncertain fix and a broken one add nothing.
  trip = recordNavigationTripFix(trip, { ...at(2, 101), accuracyMeters: 8 });
  trip = recordNavigationTripFix(trip, { ...at(0, 900), accuracyMeters: 120 });
  trip = recordNavigationTripFix(trip, { lat: Number.NaN, lon: 0 });
  assert.ok(Math.abs(trip.distanceMeters - 100) < 0.5);
  trip = recordNavigationTripFix(trip, { ...at(100, 100), accuracyMeters: null });
  assert.ok(Math.abs(trip.distanceMeters - 200) < 0.5);
  assert.equal(navigationTripSeconds(trip, 61_400), 60);
  assert.equal(navigationTripSeconds(trip, 0), 0);
});

test('the cone hides when stopped or crawling, and follows the route when moving on it', () => {
  // Stopped in a car park: no trustworthy direction, whatever GPS reports.
  assert.equal(navigationPuckTravelHeading(true, 225, 40, 0), null);
  assert.equal(navigationPuckTravelHeading(false, null, 40, 1.5), null);
  assert.equal(navigationPuckTravelHeading(true, 225, 40, null), null);
  // Moving: the route's direction on it, the GPS course off it.
  assert.equal(navigationPuckTravelHeading(true, 225, 40, 8), 225);
  assert.equal(navigationPuckTravelHeading(false, null, 40, 8), 40);
  assert.equal(navigationPuckTravelHeading(false, null, -1, 8), null);
});

test('the turn arrow runs 35 m into the turn and 25 m out of it, ending in a head', () => {
  // North for 200 m, then a right turn heading east.
  const arrow = navigationManeuverArrow([at(0, 0), at(0, 200)], [at(0, 200), at(150, 200)])!;
  const local = arrow.path.map(toLocal);
  assert.ok(Math.abs(local[0]!.north - 165) < 0.5 && Math.abs(local[0]!.east) < 0.5);
  const tip = toLocal(arrow.tip);
  assert.ok(Math.abs(tip.east - 25) < 0.5 && Math.abs(tip.north - 200) < 0.5);
  // The head: two barbs behind the tip, either side of the eastbound shaft.
  const [left, , right] = local.slice(-3);
  assert.ok(left!.east < 25 && right!.east < 25);
  assert.ok(Math.min(left!.north, right!.north) < 200 && Math.max(left!.north, right!.north) > 200);
  // The turn point itself is on the shaft.
  assert.ok(local.some((p) => Math.abs(p.north - 200) < 0.5 && Math.abs(p.east) < 0.5));
});

test('no turn arrow without a next step or with broken geometry', () => {
  assert.equal(navigationManeuverArrow([at(0, 0), at(0, 200)], null), null);
  assert.equal(navigationManeuverArrow([at(0, 0)], [at(0, 0), at(10, 0)]), null);
  // A short final step still draws what there is.
  const short = navigationManeuverArrow([at(0, 0), at(0, 10)], [at(0, 10), at(0, 10.2), at(5, 10)])!;
  assert.ok(short.path.length >= 5);
});

test('the route ahead starts where the rider is and drops what is behind', async () => {
  const { navigationPathAhead } = await import('../src/navigationPuck.ts');
  const north = (metres: number): PuckCoordinate => ({ lat: ORIGIN.lat + metres / M_PER_DEG_LAT, lon: ORIGIN.lon });
  const east = (metres: number): PuckCoordinate => ({ lat: north(500).lat, lon: ORIGIN.lon + metres / mPerDegLon });
  const index = buildNavigationPathIndex([north(0), north(500), east(500)]);
  const ahead = navigationPathAhead(index, 250);
  assert.equal(ahead.length, 3);
  assert.ok(Math.abs(ahead[0]!.lat - north(250).lat) < 1e-6);
  assert.deepEqual(ahead.slice(1), [north(500), east(500)]);
  // Exactly at a corner the corner isn't repeated.
  assert.equal(navigationPathAhead(index, index.cumulative[1]!).length, 2);
  // Unknown progress draws the whole route; the end draws nothing.
  assert.equal(navigationPathAhead(index, null).length, 3);
  assert.deepEqual(navigationPathAhead(index, index.totalMeters + 50), []);
  assert.deepEqual(navigationPathAhead(buildNavigationPathIndex([north(0)]), 0), []);
});

test('rerouting waits less at speed, never under four seconds', async () => {
  const { navigationOffRouteGraceMs, NAV_OFF_ROUTE_GRACE_MAX_MS, NAV_OFF_ROUTE_GRACE_MIN_MS } = await import('../src/navigationPuck.ts');
  assert.equal(navigationOffRouteGraceMs(null), NAV_OFF_ROUTE_GRACE_MAX_MS);
  assert.equal(navigationOffRouteGraceMs(0), NAV_OFF_ROUTE_GRACE_MAX_MS);
  assert.equal(navigationOffRouteGraceMs(4), NAV_OFF_ROUTE_GRACE_MAX_MS);
  assert.equal(navigationOffRouteGraceMs(15), 5_000);
  assert.equal(navigationOffRouteGraceMs(31), NAV_OFF_ROUTE_GRACE_MIN_MS);
});

const east = (metres: number) => ({ lat: 51.5, lon: -0.12 + metres / (111_195 * Math.cos(51.5 * Math.PI / 180)) });
const trafficLine = [east(0), east(100), east(200), east(300), east(400)];

test('traffic on the route line: draws the slow and jammed stretches, from where the rider is on', () => {
  const stretches = [{ startIndex: 0, endIndex: 2, speed: 'slow' as const }, { startIndex: 3, endIndex: 4, speed: 'jam' as const }];
  const all = routeTrafficLines(trafficLine, stretches);
  assert.deepEqual(all.map((stretch) => [stretch.speed, stretch.coordinates.length]), [['slow', 3], ['jam', 2]]);
  // 150 m along: the slow stretch now starts at the rider, half way to the third point.
  const ahead = routeTrafficLines(trafficLine, stretches, 150);
  assert.equal(ahead.length, 2);
  assert.equal(ahead[0]!.coordinates.length, 2);
  assert.ok(Math.abs(ahead[0]!.coordinates[0]!.lon - east(150).lon) < 1e-5);
  // Past it: only the jam is left.
  assert.deepEqual(routeTrafficLines(trafficLine, stretches, 250).map((stretch) => stretch.speed), ['jam']);
  assert.deepEqual(routeTrafficLines(trafficLine, stretches, 400), []);
});

test('traffic on the route line: ignores missing traffic, bad stretches and a line too short to draw', () => {
  assert.deepEqual(routeTrafficLines(trafficLine, undefined), []);
  assert.deepEqual(routeTrafficLines(trafficLine, []), []);
  assert.deepEqual(routeTrafficLines([east(0)], [{ startIndex: 0, endIndex: 1, speed: 'slow' }]), []);
  assert.deepEqual(routeTrafficLines(trafficLine, [{ startIndex: 2, endIndex: 2, speed: 'slow' }, { startIndex: 3, endIndex: 1, speed: 'jam' }]), []);
  // Indexes past the end are held to the line; a non-number start counts from the beginning.
  assert.equal(routeTrafficLines(trafficLine, [{ startIndex: 2, endIndex: 99, speed: 'jam' }])[0]!.coordinates.length, 3);
  assert.equal(routeTrafficLines(trafficLine, [{ startIndex: 0, endIndex: 1, speed: 'slow' }], Number.NaN)[0]!.coordinates.length, 2);
  // Repeated points (no length between them) still start cleanly.
  const doubled = [east(0), east(0), east(100)];
  assert.equal(routeTrafficLines(doubled, [{ startIndex: 0, endIndex: 2, speed: 'slow' }], 0)[0]!.coordinates.length, 3);
});

test('an unsnapped GPS fix stays put when stationary or when its heading is unknown', () => {
  const point = at(100, 200);
  const match = matchFixToPath(index, { ...point, accuracyMeters: 8, speedMps: 12 });
  assert.equal(match.snapped, false);
  assert.deepEqual(predictNavigationPuck(index, { ...match, bearingDegrees: 90 }, 0, 2),
    { ...point, bearingDegrees: 90 });
  assert.deepEqual(predictNavigationPuck(index, { ...match, bearingDegrees: null }, 12, 2),
    { ...point, bearingDegrees: null });
});
