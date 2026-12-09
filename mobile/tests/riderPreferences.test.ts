import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURATED_ROUTES, ROUTE_CATEGORIES, routeMatchesCategory, routeMatchesVehicle } from '../src/routes/curatedRoutes.ts';
import {
  DEFAULT_RIDER_VEHICLE,
  IOS_RIDER_VEHICLE_GROUPS,
  RIDER_VEHICLE_GROUPS,
  RIDER_VEHICLE_OPTIONS,
  parseRiderVehicle,
  riderVehicleIdentity,
  riderVehicleLabel,
  riderVehicleRouteEligibility,
  riderVehicleSummary,
  parseSpokenDirections,
  riderVehicleStorageKey,
  spokenDirectionsStorageKey,
} from '../src/riderPreferences.ts';

test('spoken directions default on and only an explicit false turns them off', () => {
  assert.equal(parseSpokenDirections(null), true);
  assert.equal(parseSpokenDirections('true'), true);
  assert.equal(parseSpokenDirections('false'), false);
  assert.equal(spokenDirectionsStorageKey('r1'), '@rider-comms/settings/spoken-directions/r1');
});

test('vehicle type falls back to a motorcycle for anything unknown', () => {
  assert.equal(DEFAULT_RIDER_VEHICLE, 'motorcycle_large');
  assert.equal(parseRiderVehicle('scooter'), 'scooter');
  assert.equal(parseRiderVehicle('car'), 'car');
  assert.equal(parseRiderVehicle('van'), 'van');
  assert.equal(parseRiderVehicle('bicycle'), 'motorcycle_large');
  assert.equal(parseRiderVehicle(null), 'motorcycle_large');
  assert.deepEqual(RIDER_VEHICLE_OPTIONS.map(([vehicle]) => vehicle), ['motorcycle_large', 'motorcycle_small', 'scooter', 'car', 'van']);
  assert.deepEqual(RIDER_VEHICLE_GROUPS, ['Motorcycles', 'Cars and vans']);
  assert.ok(RIDER_VEHICLE_OPTIONS.every(([, , group]) => RIDER_VEHICLE_GROUPS.includes(group)));
  assert.equal(riderVehicleLabel('car'), 'Car');
  assert.equal(riderVehicleLabel('motorcycle_large', 'ios'), 'Motorcycle');
  assert.equal(riderVehicleLabel('motorcycle_small', 'ios'), 'Motorcycle');
  assert.equal(riderVehicleLabel('motorcycle_small', 'android'), 'Small motorcycle (up to 125cc)');
  assert.equal(parseRiderVehicle('motorcycle_small'), 'motorcycle_small');
  assert.equal(riderVehicleLabel('nope' as never), '');
  assert.equal(riderVehicleStorageKey('r1'), '@rider-comms/settings/vehicle/r1');
});

test('routes suit only the vehicles they were reviewed for', () => {
  const count = (vehicle: (typeof RIDER_VEHICLE_OPTIONS)[number][0]) => CURATED_ROUTES.filter((route) => routeMatchesVehicle(route, vehicle)).length;
  assert.equal(count('motorcycle_large'), CURATED_ROUTES.length);
  assert.equal(count('car'), CURATED_ROUTES.length);
  assert.ok(count('scooter') > 0);
  assert.ok(count('scooter') < CURATED_ROUTES.length);
  assert.deepEqual(CURATED_ROUTES.filter((route) => routeMatchesVehicle(route, 'van')).map((route) => route.id), ['a7-selkirk-hawick']);
});

test('iOS accepts the seven saved identities without changing Android labels', () => {
  const options = IOS_RIDER_VEHICLE_GROUPS.flatMap(({ options }) => [...options]);
  assert.deepEqual(options.map(([id]) => id), ['car', 'van', 'motorhome', 'motorcycle', 'scooter', 'moped', 'pedal_bike']);
  for (const [id, label] of options) {
    assert.equal(parseRiderVehicle(id, 'ios'), id);
    assert.equal(riderVehicleSummary(id, 'ios'), label);
  }
  assert.equal(parseRiderVehicle('pedal_bike', 'android'), 'motorcycle_large');
  assert.equal(parseRiderVehicle('motorhome', 'android'), 'motorcycle_large');
  assert.equal(parseRiderVehicle(null, 'ios'), 'motorcycle_large');
  assert.ok(RIDER_VEHICLE_OPTIONS.every(([vehicle]) => riderVehicleSummary(vehicle, 'android') === riderVehicleLabel(vehicle, 'android')));
  assert.equal(riderVehicleSummary('nope' as never, 'ios'), '');
});

test('saved identity and reviewed route eligibility are deliberately separate', () => {
  assert.equal(riderVehicleIdentity('motorcycle_small', 'ios'), 'motorcycle');
  assert.equal(riderVehicleIdentity('motorcycle_large', 'ios'), 'motorcycle');
  assert.equal(riderVehicleIdentity('motorcycle_small', 'android'), 'motorcycle_small');
  assert.equal(parseRiderVehicle('motorcycle_small', 'ios'), 'motorcycle_small');
  assert.equal(riderVehicleRouteEligibility('motorcycle_small'), 'motorcycle_small');
  assert.equal(riderVehicleRouteEligibility('motorcycle_large'), 'motorcycle_large');
  assert.equal(riderVehicleRouteEligibility('motorcycle'), 'motorcycle_small');
  assert.equal(riderVehicleRouteEligibility('moped'), null);
  assert.equal(riderVehicleRouteEligibility('scooter'), 'scooter');
  assert.equal(riderVehicleRouteEligibility('motorhome'), 'van');
  assert.equal(riderVehicleRouteEligibility('pedal_bike'), null);
});

test('route types come from each route\'s road type and difficulty', () => {
  assert.deepEqual(ROUTE_CATEGORIES.map(({ value }) => value), ['all', 'coastal', 'mountain', 'countryside', 'relaxed', 'challenging', 'near']);
  const ids = (category: (typeof ROUTE_CATEGORIES)[number]['value']) => CURATED_ROUTES.filter((route) => routeMatchesCategory(route, category)).map((route) => route.id);
  assert.equal(ids('all').length, CURATED_ROUTES.length);
  assert.equal(ids('near').length, CURATED_ROUTES.length);
  assert.ok(ids('coastal').includes('causeway-coast'));
  assert.ok(!ids('coastal').includes('a82-glencoe'));
  assert.ok(ids('mountain').includes('a82-glencoe'));
  assert.ok(ids('countryside').includes('glyndwrs-way'));
  assert.ok(ids('countryside').includes('surrey-hills-circuit'));
  // Relaxed and Challenging split the catalogue between them.
  assert.equal(ids('relaxed').length + ids('challenging').length, CURATED_ROUTES.length);
  assert.ok(ids('challenging').includes('snowroads'));
  // Every type has something in it.
  for (const { value } of ROUTE_CATEGORIES) assert.ok(ids(value).length > 0, value);
});
