import { deepEqual, equal } from 'node:assert/strict';
import test from 'node:test';
import { makeNavigationPuckGlide } from '../src/navigationPuckGlide.ts';

const path = {
  points: [{ lat: 1, lon: 1 }, { lat: 2, lon: 1 }, { lat: 2, lon: 1.5 }, { lat: 3, lon: 1.5 }],
  cumulative: [0, 80, 120, 200],
  totalMeters: 200,
};

test('the puck takes each leg of the route corner at distance-proportional speed', () => {
  const glide = makeNavigationPuckGlide(path, 70, 110)!;
  deepEqual(glide(0), { lat: 1.875, lon: 1 });
  deepEqual(glide(0.25), { lat: 2, lon: 1 });
  deepEqual(glide(0.5), { lat: 2, lon: 1.125 });
  deepEqual(glide(1), { lat: 2, lon: 1.375 });
});

test('sampling caps at the route end and declines unusable or stationary paths', () => {
  const glide = makeNavigationPuckGlide(path, 180, 270)!;
  deepEqual(glide(0.5), { lat: 2.875, lon: 1.5 });
  deepEqual(glide(1), path.points.at(-1));
  equal(makeNavigationPuckGlide(path, 200, 270), undefined);
  equal(makeNavigationPuckGlide({ points: [], cumulative: [], totalMeters: 0 }, 0, 10), undefined);
});
