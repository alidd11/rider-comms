import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RiderCommsClient } from '../src/api/client.ts';
import { createMapKitPlaces } from '../src/api/mapkitPlaces.ts';
import type { MapKitPlaceBridge } from '../src/api/mapkitPlaces.ts';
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

test('a late search cannot replace the active suggestion set', async () => {
  const bridge = fakeNative();
  let late: (places: typeof sample[]) => void = () => {};
  bridge.search = (query) => query === 'old' ? new Promise((resolve) => { late = resolve; }) : Promise.resolve([sample]);
  const api = createMapKitPlaces(bridge);
  const stale = api.suggestPlaces('old', a, 'old');
  const fresh = await api.suggestPlaces('fresh', a, 'new');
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
