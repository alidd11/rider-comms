import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DirectionsCache, wrapDirectionsProviderWithCache } from '../src/directionsCache.ts';
import type { DrivingRoute } from '../src/directionsProvider.ts';

const origin = { lat: 51.5, lon: -0.1 };
const destination = { lat: 51.51, lon: -0.11 };
const route: DrivingRoute = {
  coordinates: [origin, destination],
  steps: [{
    instruction: 'Turn left onto A1',
    distanceMeters: 1200,
    durationSeconds: 300,
    start: origin,
    end: destination,
    coordinates: [origin, destination],
  }],
  distanceMeters: 1200,
  durationSeconds: 300,
};

describe('DirectionsCache', () => {
  it('serves a cache hit for the same coordinates rounded to ~11m', () => {
    const cache = new DirectionsCache();
    cache.set(origin, destination, route, 0);
    assert.deepEqual(
      cache.get({ lat: origin.lat + 0.00001, lon: origin.lon - 0.00001 }, destination, 1000),
      route,
    );
  });

  it('misses for a genuinely different destination', () => {
    const cache = new DirectionsCache();
    cache.set(origin, destination, route, 0);
    assert.equal(cache.get(origin, { lat: 52, lon: -0.2 }, 1000), null);
  });

  it('expires entries after the configured TTL', () => {
    const cache = new DirectionsCache(60_000);
    cache.set(origin, destination, route, 0);
    assert.deepEqual(cache.get(origin, destination, 59_999), route);
    assert.equal(cache.get(origin, destination, 60_000), null);
  });

  it('physically purges expired entries without another lookup', async () => {
    const cache = new DirectionsCache(10);
    cache.set(origin, destination, route);
    await new Promise((resolve) => setTimeout(resolve, 30));
    // Observe the retained entry count before making a lookup.
    assert.equal((cache as unknown as { entries: Map<string, unknown> }).entries.size, 0);
  });

  it('evicts the oldest entry once at capacity', () => {
    const cache = new DirectionsCache(60_000, 2);
    cache.set({ lat: 1, lon: 1 }, { lat: 1, lon: 1 }, route, 0);
    cache.set({ lat: 2, lon: 2 }, { lat: 2, lon: 2 }, route, 0);
    cache.set({ lat: 3, lon: 3 }, { lat: 3, lon: 3 }, route, 0);
    assert.equal(cache.get({ lat: 1, lon: 1 }, { lat: 1, lon: 1 }, 0), null);
    assert.deepEqual(cache.get({ lat: 2, lon: 2 }, { lat: 2, lon: 2 }, 0), route);
    assert.deepEqual(cache.get({ lat: 3, lon: 3 }, { lat: 3, lon: 3 }, 0), route);
  });
});

describe('wrapDirectionsProviderWithCache', () => {
  it('only calls the wrapped provider once for a repeated request', async () => {
    let calls = 0;
    const cache = new DirectionsCache();
    const wrapped = wrapDirectionsProviderWithCache(async () => {
      calls += 1;
      return route;
    }, cache);

    assert.deepEqual(await wrapped(origin, destination), route);
    assert.deepEqual(await wrapped(origin, destination), route);
    assert.equal(calls, 1);
  });

  it('keeps routes with different route options apart', async () => {
    const seen: unknown[] = [];
    const cache = new DirectionsCache();
    const wrapped = wrapDirectionsProviderWithCache(async (_o, _d, avoid) => {
      seen.push(avoid);
      return route;
    }, cache);

    await wrapped(origin, destination);
    await wrapped(origin, destination, { highways: true });
    await wrapped(origin, destination, { highways: true });
    assert.deepEqual(seen, [{}, { highways: true }]);
  });

  it('shares one upstream call between identical requests in flight together', async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const wrapped = wrapDirectionsProviderWithCache(async () => {
      calls += 1;
      await gate;
      return route;
    }, new DirectionsCache());
    const first = wrapped(origin, destination);
    const second = wrapped(origin, destination);
    release();
    assert.deepEqual(await Promise.all([first, second]), [route, route]);
    assert.equal(calls, 1);
  });

  it('does not cache a failed provider call', async () => {
    let calls = 0;
    const cache = new DirectionsCache();
    const wrapped = wrapDirectionsProviderWithCache(async () => {
      calls += 1;
      throw new Error('upstream failure');
    }, cache);

    await assert.rejects(wrapped(origin, destination));
    await assert.rejects(wrapped(origin, destination));
    assert.equal(calls, 2);
  });
});

describe('ordered itinerary cache identity', () => {
  const firstStop = { lat: 51.501234, lon: -0.104321 };
  const secondStop = { lat: 51.503456, lon: -0.106789 };
  const nearStop = { lat: firstStop.lat + 0.000001, lon: firstStop.lon };

  it('keeps direct, one-stop, ordered stops, and nearby but distinct explicit stops separate', () => {
    const cache = new DirectionsCache();
    const stopped = { ...route, distanceMeters: 1500 };
    cache.set(origin, destination, route, 0);
    cache.set(origin, destination, stopped, 0, { waypoints: [firstStop, secondStop] });
    assert.deepEqual(cache.get(origin, destination, 1), route);
    assert.deepEqual(cache.get(origin, destination, 1, { waypoints: [firstStop, secondStop] }), stopped);
    assert.equal(cache.get(origin, destination, 1, { waypoints: [secondStop, firstStop] }), null);
    assert.equal(cache.get(origin, destination, 1, { waypoints: [nearStop, secondStop] }), null);
    assert.equal(cache.get(origin, destination, 1, { via: firstStop }), null);
    assert.equal(cache.get(origin, destination, 1, { waypoints: [firstStop] }), null);
    cache.set(origin, destination, stopped, 2, { via: firstStop });
    assert.deepEqual(cache.get(origin, destination, 3, { waypoints: [firstStop] }), stopped);
    assert.equal(cache.get(origin, destination, 3, { waypoints: [firstStop], tolls: true }), null);
    assert.equal(cache.get(origin, destination, 3, { waypoints: [firstStop], ferries: true }), null);
  });

  it('coalesces identical ordered itineraries while isolating in-flight direct and reversed requests', async () => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let calls = 0;
    const wrapped = wrapDirectionsProviderWithCache(async (_origin, _destination, avoid) => {
      calls += 1;
      const distanceMeters = avoid?.waypoints?.[0]?.lat === firstStop.lat ? 1500
        : avoid?.waypoints?.[0]?.lat === secondStop.lat ? 2000 : 1200;
      await gate;
      return { ...route, distanceMeters };
    }, new DirectionsCache());
    const direct = wrapped(origin, destination);
    const ordered = wrapped(origin, destination, { waypoints: [firstStop, secondStop] });
    const duplicate = wrapped(origin, destination, { waypoints: [firstStop, secondStop] });
    const reversed = wrapped(origin, destination, { waypoints: [secondStop, firstStop] });
    assert.equal(calls, 3);
    release();
    const results = await Promise.all([direct, ordered, duplicate, reversed]);
    assert.deepEqual(results.map(result => result.distanceMeters), [1200, 1500, 1500, 2000]);
    assert.equal((await wrapped(origin, destination, { waypoints: [secondStop, firstStop] })).distanceMeters, 2000);
    assert.equal(calls, 3);
  });
});
