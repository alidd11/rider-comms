import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { RiderCommsClient } from '../src/api/client.ts';
import { appleInstructionManeuver, createMapKitPlaces } from '../src/api/mapkitPlaces.ts';
import type { MapKitPlaceBridge } from '../src/api/mapkitPlaces.ts';
import { IOS_PETROL_SEARCH_RADIUS_METERS, placeDetails, searchNearbyPlaces } from '../src/api/places.ts';
import { navigationOptionsForPlatform, navigationProviderForPlatform } from '../src/navigationPreference.ts';

const a = { lat: 51.5, lon: -0.1 };
const b = { lat: 51.5, lon: -0.08 };
const stop = { lat: 51.5, lon: -0.09 };
const sample = { ...stop, name: 'London Petrol', address: 'London' };
function fakeNative(): MapKitPlaceBridge {
  return {
    async savedPlace() { return sample; },
    async search() { return [sample]; },
    async drivingLeg([lat, lon], [endLat, endLon]) {
      return [{
        name: 'Test road', coordinates: [{ lat, lon }, { lat: endLat, lon: endLon }],
        distance: 1000, expectedTravelTime: 120,
        steps: [{ instruction: 'Continue', distanceMeters: 1000, start: a, end: b, coordinates: [a, b] }],
      }];
    },
  };
}

test('iOS map, search and route methods never call the server proxies', async () => {
  const fetcher: typeof fetch = async () => { throw new Error('Google proxy regression'); };
  const api = new RiderCommsClient('https://example.net', fetcher, undefined, undefined, createMapKitPlaces(fakeNative()));
  const { suggestions: [suggestion] } = await api.suggestPlaces('London', a, 'current');
  assert.equal(suggestion?.name, sample.name);
  await assert.rejects(api.placeDetails(suggestion!.id, 'wrong'), /place_not_available/);
  assert.equal((await api.placeDetails(suggestion!.id, 'current')).place.lon, sample.lon);
  await assert.rejects(api.placeDetails(suggestion!.id, 'current'), /place_not_available/);
  assert.equal((await api.searchNearbyPlaces(['gas_station'], a)).places[0]?.name, sample.name);
  assert.equal((await api.searchPlaces('London', a)).places.length, 1);
  assert.equal((await api.searchAlongRoute('petrol', [a, b])).places.length, 1);
  assert.equal((await api.getDrivingRoute(a, b, undefined, stop)).durationSeconds, 240);
  await assert.rejects(api.getDrivingRoute(a, b, { tolls: false, highways: false, ferries: true }), /apple_ferry_avoidance_unavailable/);
});

test('missing native bridge fails closed; Android retains Google requests and choices', async () => {
  const urls: string[] = [];
  const fetcher: typeof fetch = async (url) => {
    urls.push(String(url));
    return new Response('{}', { headers: { 'content-type': 'application/json' } });
  };
  const ios = new RiderCommsClient('https://example.net', fetcher, undefined, undefined, createMapKitPlaces(null));
  await assert.rejects(ios.searchPlaces('London', a), /apple_maps_unavailable/);
  await assert.rejects(ios.getDrivingRoute(a, b), /apple_maps_unavailable/);
  assert.deepEqual(urls, []);
  const android = new RiderCommsClient('https://example.net', fetcher);
  await android.searchPlaces('London', a);
  await android.getDrivingRoute(a, b);
  assert.deepEqual(urls, ['https://example.net/places/search', 'https://example.net/directions']);
  assert.equal(navigationProviderForPlatform('google_maps', 'android'), 'google_maps');
  assert.equal(navigationProviderForPlatform('google_maps', 'ios'), 'in_app');
  assert.deepEqual(navigationOptionsForPlatform('ios').map(({ id }) => id), ['in_app', 'apple_maps']);
});

test('iOS typed search without a location sends no coordinates and never uses the server proxy', async () => {
  const calls: Parameters<MapKitPlaceBridge['search']>[] = [];
  const native = fakeNative();
  native.search = async (...args) => { calls.push(args); return [sample]; };
  const fetcher: typeof fetch = async () => { throw new Error('Unexpected server request'); };
  const ios = new RiderCommsClient('https://example.net', fetcher, undefined, undefined, createMapKitPlaces(native));
  const { suggestions } = await ios.suggestPlaces('London', null, 'no-gps');
  assert.deepEqual(calls, [['London', [], null, null, 15_000]]);
  assert.equal((await ios.placeDetails(suggestions[0]!.id, 'no-gps')).place.name, sample.name);
  const android = new RiderCommsClient('https://example.net', fetcher);
  assert.deepEqual(await android.suggestPlaces('London', null, 'no-gps'), { suggestions: [] });
});

test('a late search cannot replace the active suggestion set', async () => {
  const bridge = fakeNative();
  let late: (places: typeof sample[]) => void = () => {};
  bridge.search = (query) => query === 'old' ? new Promise((resolve) => { late = resolve; }) : Promise.resolve([sample]);
  const api = createMapKitPlaces(bridge);
  const stale = api.suggestPlaces('old', a, 'old');
  const fresh = await api.suggestPlaces('London', a, 'new');
  late([{ ...sample, name: 'Not current' }]);
  assert.deepEqual(await stale, { suggestions: [] });
  const result = await api.placeDetails(fresh.suggestions[0]!.id, 'new');
  assert.equal(result.place.name, sample.name);
});

test('Apple shortcuts persist only the Apple reference, not the result or coordinates', async () => {
  const { encodeSavedPlaceRecords, readSavedPlaceRecords, updateSavedPlaceRecords } = await import('../src/search/savedPlaces.ts');
  const legacyHome = { ...sample, id: 'legacy-home', distanceMeters: 0 };
  const apple = { ...sample, id: 'apple:temporary', appleIdentifier: 'official-item-identifier', distanceMeters: 0 };
  const initial = readSavedPlaceRecords(JSON.stringify({ home: legacyHome }));
  const updated = updateSavedPlaceRecords(initial, 'work', apple);
  assert.deepEqual(JSON.parse(encodeSavedPlaceRecords(updated)), {
    home: legacyHome,
    work: { applePlaceId: 'official-item-identifier' },
  });
  assert.deepEqual(readSavedPlaceRecords(encodeSavedPlaceRecords(updated)), updated);
  const unavailable = updateSavedPlaceRecords(initial, 'home', { ...apple, appleIdentifier: undefined });
  assert.deepEqual(unavailable, initial);
  assert.deepEqual(updateSavedPlaceRecords(updated, 'work', null), initial);
  assert.deepEqual(readSavedPlaceRecords(JSON.stringify({ home: apple })), readSavedPlaceRecords(null));
});

test('Apple maneuvers only assign an arrow for explicit directions and preserve the instruction', async () => {
  assert.equal(appleInstructionManeuver('Turn left onto Example Road'), 'turn-left');
  assert.equal(appleInstructionManeuver(' TURN RIGHT. '), 'turn-right');
  assert.equal(appleInstructionManeuver('Continue straight on Example Road'), 'straight');
  for (const text of ['Head toward West Lane', 'Turn right or left', 'At the roundabout, take the second exit', 'Destination on your left', 'Tournez à gauche']) {
    assert.equal(appleInstructionManeuver(text), undefined);
  }
  const bridge = fakeNative();
  const leg = (await bridge.drivingLeg([a.lat, a.lon], [b.lat, b.lon], false, false, false))[0]!;
  const instruction = 'Turn right onto Example Road';
  bridge.drivingLeg = async () => [{ ...leg, steps: [{ ...leg.steps[0]!, instruction }] }];
  const route = await createMapKitPlaces(bridge).getDrivingRoute(a, b);
  assert.equal(route.steps[0]?.maneuver, 'turn-right');
  assert.equal(route.steps[0]?.instruction, instruction);
});

test('a matching UK postcode without an Apple ID saves only the rider’s typed query', async () => {
  const { encodeSavedPlaceRecords, normalizeSavedPostcode, readSavedPlaceRecords, updateSavedPlaceRecords } = await import('../src/search/savedPlaces.ts');
  const place = { ...sample, name: 'SW1A 1AA', id: 'apple:transient', distanceMeters: 0 };
  const initial = readSavedPlaceRecords(null);
  assert.equal(normalizeSavedPostcode(' gir0aa '), 'GIR 0AA');
  assert.equal(normalizeSavedPostcode('London'), null);
  assert.strictEqual(updateSavedPlaceRecords(initial, 'home', place, 'EC1A 1BB'), initial);
  const saved = updateSavedPlaceRecords(initial, 'home', place, '  sw1a1aa  ');
  const storage = encodeSavedPlaceRecords(saved);
  assert.deepEqual(JSON.parse(storage), { home: { postcodeQuery: 'SW1A 1AA' } });
  assert.deepEqual(readSavedPlaceRecords(storage), saved);
  assert.deepEqual(updateSavedPlaceRecords(saved, 'home', null), initial);
  assert.deepEqual(readSavedPlaceRecords(JSON.stringify({ home: { postcodeQuery: 'London' } })), initial);
  assert.deepEqual(JSON.parse(encodeSavedPlaceRecords(updateSavedPlaceRecords(saved, 'home', { ...place, appleIdentifier: 'official-id' }))), { home: { applePlaceId: 'official-id' } });
});

const longRoute = [a, { ...b, lon: 0.12 }];

test('iOS keeps usable along-route results without retrying a partial failure', async () => {
  const native = fakeNative();
  let calls = 0;
  native.searchRouteProbe = async () => {
    calls += 1;
    return calls === 1 ? { status: 'retryable' } : { status: 'ok', places: [sample] };
  };
  const { places } = await createMapKitPlaces(native).searchAlongRoute('petrol', longRoute);
  assert.deepEqual(places.map(({ name }) => name), [sample.name]);
  assert.equal(calls, 3, 'do not retry once there are results; deduplicate shared results');
});

test('iOS retries at most one temporary lookup when there are no usable stops', async () => {
  const native = fakeNative();
  let calls = 0;
  native.searchRouteProbe = async () => ++calls <= 3
    ? { status: 'retryable' }
    : { status: 'ok', places: [sample] };
  const provider = createMapKitPlaces(native);
  assert.equal((await provider.searchAlongRoute('petrol', longRoute)).places[0]?.name, sample.name);
  assert.equal(calls, 4);
  calls = 0;
  native.searchRouteProbe = async () => {
    calls += 1;
    return { status: 'retryable' };
  };
  await assert.rejects(provider.searchAlongRoute('petrol', longRoute), /apple_route_stop_search_unavailable/);
  assert.equal(calls, 4);
});

test('iOS does not retry offline or throttled lookups, and preserves genuine empty results', async () => {
  const native = fakeNative();
  const provider = createMapKitPlaces(native);
  let calls = 0;
  native.searchRouteProbe = async () => {
    calls += 1;
    throw new Error('offline or throttled');
  };
  await assert.rejects(provider.searchAlongRoute('petrol', longRoute), /apple_route_stop_search_unavailable/);
  assert.equal(calls, 3);
  assert.deepEqual(await provider.searchAlongRoute('petrol', [a]), { places: [] });
  native.searchRouteProbe = async () => ({ status: 'ok', places: [{ ...sample, lat: 55 }] });
  assert.deepEqual(await provider.searchAlongRoute('petrol', longRoute), { places: [] });
  await assert.rejects(createMapKitPlaces(null).searchAlongRoute('petrol', longRoute), /apple_maps_unavailable/);
});


test('iPhone Petrol keeps a wider bounded range, rejects obvious EV-only results and preserves genuine mixed forecourts', async () => {
  const calls: { categories: string[]; radius: number }[] = [];
  const petrol = { ...sample, lat: a.lat + .06 };
  const mixed = { ...sample, name: 'Petrol and EV Charging' };
  const charger = { ...sample, name: 'Electric Vehicle Charging Point' };
  const tooFar = { ...sample, name: 'Distant petrol', lat: a.lat + .11 };
  const provider = createMapKitPlaces({
    ...fakeNative(),
    async search(_query, categories, _lat, _lon, radius) {
      calls.push({ categories, radius });
      return [charger, petrol, tooFar, mixed];
    },
  });
  const nearby = await searchNearbyPlaces({ includedTypes: ['gas_station'], radiusMeters: IOS_PETROL_SEARCH_RADIUS_METERS }, a, provider);
  assert.deepEqual(nearby.places.map(({ name }) => name), [mixed.name, petrol.name]);
  assert.deepEqual(calls.shift(), { categories: ['MKPOICategoryGasStation'], radius: 10_000 });

  const ev = await provider.searchNearbyPlaces(['electric_vehicle_charging_station'], a);
  assert.ok(ev.places.some(({ name }) => name === charger.name));
  assert.deepEqual(calls.shift(), { categories: ['MKPOICategoryEVCharger'], radius: 5_000 });

  const routePlaces = await provider.searchAlongRoute('petrol station', [a, b]);
  assert.deepEqual(routePlaces.places.map(({ name }) => name), [mixed.name]);
  assert.deepEqual(calls.shift(), { categories: ['MKPOICategoryGasStation'], radius: 4_000 });
});

test('the iPhone bridge verifies the returned petrol category before applying its result limit', async () => {
  const bridge = await readFile(new URL('../modules/rider-mapkit/ios/RiderMapKitModule.swift', import.meta.url), 'utf8');
  assert.match(bridge, /response\.mapItems\.filter \{ \$0\.pointOfInterestCategory == \.gasStation \}[\s\S]*?places\.prefix\(20\)/);
});

test('strict motorway filtering rejects marked and unverified alternatives and every leg must qualify', async () => {
  const native = fakeNative();
  const [leg] = await native.drivingLeg([a.lat, a.lon], [b.lat, b.lon], true, false, true);
  const direct = { ...leg!, name: 'Non-motorway', hasHighways: false };
  const unsafe = { ...leg!, name: 'Motorway', hasHighways: true };
  const calls: unknown[][] = [];
  native.routeLeg = async (...args) => {
    calls.push(args);
    return { status: 'ok', legs: args[0][1] === stop.lon ? [unsafe] : [unsafe, direct, leg!] };
  };
  const api = createMapKitPlaces(native);
  const avoids = { highways: true, tolls: false };
  const result = await api.getDrivingRoute(a, b, avoids);
  assert.equal(result.summary, 'Non-motorway');
  assert.deepEqual(result.alternatives, []);
  await assert.rejects(api.getDrivingRoute(a, b, avoids, stop), /apple_no_motorway_free_route/);
  assert.deepEqual(calls.map((call) => call.slice(2)), [[true, false, true, 'drive'], [true, false, false, 'drive'], [true, false, false, 'drive']]);
  native.routeLeg = async () => ({ status: 'ok', legs: [leg!] });
  await assert.rejects(api.getDrivingRoute(a, b, avoids), /apple_motorway_verification_unavailable/);
  native.routeLeg = async () => ({ status: 'motorwayVerificationUnavailable' });
  await assert.rejects(api.getDrivingRoute(a, b, avoids), /apple_motorway_verification_unavailable/);
  native.routeLeg = async () => ({ status: 'noMotorwayFreeRoute' });
  await assert.rejects(api.getDrivingRoute(a, b, avoids), /apple_no_motorway_free_route/);
  await assert.rejects(createMapKitPlaces(fakeNative()).getDrivingRoute(a, b, avoids), /apple_motorway_verification_unavailable/);
});

test('pedal bike uses cycling on every leg and never uses a driving or backend fallback', async () => {
  const native = fakeNative();
  const drivingLeg = native.drivingLeg;
  native.drivingLeg = async () => { throw new Error('Must not drive'); };
  const calls: Parameters<NonNullable<MapKitPlaceBridge['routeLeg']>>[] = [];
  native.routeLeg = async (...args) => {
    calls.push(args);
    return { status: 'ok', legs: await drivingLeg(args[0], args[1], false, false, false) };
  };
  const fetcher: typeof fetch = async () => { throw new Error('Must not use a different provider'); };
  const api = new RiderCommsClient('https://example.net', fetcher, undefined, undefined, createMapKitPlaces(native));
  assert.equal((await api.getCyclingRoute(a, b, stop)).durationSeconds, 240);
  assert.deepEqual(calls.map((call) => call.slice(2)), [[false, false, false, 'cycle'], [false, false, false, 'cycle']]);
  native.routeLeg = async () => ({ status: 'noRoute' });
  await assert.rejects(api.getCyclingRoute(a, b), /apple_no_cycling_route/);
  await assert.rejects(createMapKitPlaces(fakeNative()).getCyclingRoute(a, b), /apple_cycling_unavailable/);
  await assert.rejects(new RiderCommsClient('https://example.net', fetcher).getCyclingRoute(a, b), /apple_cycling_unavailable/);
});

test('iOS business contact details travel through the existing native search result without a second lookup', async () => {
  const native = fakeNative();
  let calls = 0;
  native.search = async () => {
    calls++;
    return [{ ...sample, phone: '+44 20 0000 0011', website: 'https://riverside.example/' }];
  };
  const api = createMapKitPlaces(native);
  const token = 'business-card';
  const { suggestions: [suggestion] } = await api.suggestPlaces('London', a, token);
  const result = await placeDetails(suggestion!.id, token, a, api);
  assert.equal(result.status, 'ok');
  if (result.status !== 'ok') return;
  assert.equal(result.place.phone, '+44 20 0000 0011');
  assert.equal(result.place.website, 'https://riverside.example/');
  assert.equal(calls, 1);
});

test('native iOS repair discovery uses its local text fallback, not the Google proxy', async () => {
  const bridge = fakeNative();
  const calls: Parameters<MapKitPlaceBridge['search']>[] = [];
  bridge.search = async (...args) => { calls.push(args); return [{ ...sample, name: 'Fixture vehicle repair' }]; };
  const client = new RiderCommsClient('https://example.test',
    async () => { throw new Error('Unexpected server request'); }, undefined, undefined, createMapKitPlaces(bridge));
  assert.equal((await client.searchNearbyPlaces(['car_repair'], a)).places[0]?.name, 'Fixture vehicle repair');
  assert.deepEqual(calls, [['vehicle repair', [], a.lat, a.lon, 5_000]]);
});

test('typed Apple results retain partials, typos and named remote addresses but drop unrelated returns', async () => {
  const bridge = fakeNative();
  bridge.search = async () => [
    { name: 'Flugplatz Worms', address: 'Worms, Germany', lat: 49.61, lon: 8.37 },
    { name: 'British Museum', address: 'Great Russell Street, London WC1B 3DG', lat: 51.519, lon: -0.127 },
    { name: 'Café de Paris', address: '5 Rue de Paris, France', lat: 48.85, lon: 2.35 },
  ];
  const api = createMapKitPlaces(bridge);
  for (const query of ['Zqvzq', 'Zqvzq xqx']) {
    assert.deepEqual((await api.suggestPlaces(query, a, 'typed')).suggestions, []);
  }
  for (const query of ['British Muse', 'Britsh Museum', 'WC1B3DG', 'Great Russell Street']) {
    assert.deepEqual((await api.suggestPlaces(query, a, 'typed')).suggestions.map(({ name }) => name), ['British Museum']);
  }
  const fallback = await api.suggestPlaces('alternate place name', a, 'alias');
  assert.deepEqual(fallback.suggestions, []);
  assert.equal((await api.placeDetails(fallback.unconfirmed![0]!.id, 'alias')).place.name, 'Flugplatz Worms');
  for (const query of ['Flugplatz Worms', 'Cafe de Paris', '5 Rue de Paris']) {
    assert.equal((await api.suggestPlaces(query, a, 'typed')).suggestions.length, 1);
  }
});
