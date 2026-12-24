import test from 'node:test';
import assert from 'node:assert/strict';
import { mapFeaturePlace } from '../src/search/mapPlaceSelection.ts';

test('map-feature tap selects the exact named coordinate and address', () => {
  assert.deepEqual(mapFeaturePlace({
    name: '  Riverside Cafe  ', address: '  10 River Road  ', phone: ' +44 20 0000 0011 ',
    coordinate: { latitude: 51.5, longitude: -0.1 },
  }), { id: 'map-feature:51.5,-0.1', name: 'Riverside Cafe', address: '10 River Road', phone: '+44 20 0000 0011',
    lat: 51.5, lon: -0.1, distanceMeters: 0 });
});

test('unavailable details never replace the real coordinate or invent an address', () => {
  const e = { name: 'Riverside Cafe', coordinate: { latitude: 51.5, longitude: -0.1 } };
  assert.equal(mapFeaturePlace(e)?.address, 'Address unavailable');
  assert.equal(mapFeaturePlace({ ...e, address: '   ' })?.address, 'Address unavailable');
});

test('bad or blank native tap events do not open a card', () => {
  for (const e of [null, 1, {}, { name: ' ', coordinate: {} }, { name: 'X' },
    { name: 'X', coordinate: 1 }, { name: 'X', coordinate: { latitude: '0', longitude: 0 } },
    { name: 'X', coordinate: { latitude: 0, longitude: '0' } },
    ...[[NaN, 0], [0, Infinity], [91, 0], [0, 181]].map(([latitude, longitude]) => ({
      name: 'X', coordinate: { latitude, longitude },
    }))]) assert.equal(mapFeaturePlace(e), null);
});

test('map-feature taps only retain usable provider contact details', () => {
  const e = { name: 'Riverside Cafe', coordinate: { latitude: 51.5, longitude: -0.1 } };
  assert.equal(mapFeaturePlace({ ...e, website: ' https://cafe.example/menu?a=1 ' })?.website, 'https://cafe.example/menu?a=1');
  for (const website of [null, 'x'.repeat(2049), 'sms:123', 'https://user@cafe.example', 'https://.example', 'https://cafe.example\\fake', 'https://cafe.example:99999']) {
    const place = mapFeaturePlace({ ...e, website, phone: '+44 20 0000 0011,123' });
    assert.equal(place?.website, undefined);
    assert.equal(place?.phone, undefined);
  }
  assert.equal(mapFeaturePlace({ ...e, phone: '()' })?.phone, undefined);
});
