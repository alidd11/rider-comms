import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildManualRideRecapPreview, buildRideRecapPreview } from '../src/rideRecapPreview.ts';

test('defaults to ride time only, with no timestamps, peer IDs, route or map', () => {
  const selected = {
    durationMs: 3_900_000, distanceMeters: 4830, riders: 2,
    endedAt: 1_700_000_000_000, locations: [[51.5, -0.1]], peerIds: ['private-rider'],
    labels: { origin: 'Private address', destination: 'Private garage' },
  };
  assert.deepEqual(buildRideRecapPreview(selected), {
    title: 'Ride recap',
    notice: 'Preview only. No map. Nothing is shared.',
    rows: [{ label: 'Ride time', value: '1 h 5 min' }],
  });
  const optedIn = buildRideRecapPreview(selected, { includeRiderCount: true, includeDistance: true });
  assert.deepEqual(optedIn?.rows, [
    { label: 'Ride time', value: '1 h 5 min' },
    { label: 'Distance', value: '3.0 mi' },
    { label: 'Riders', value: '2' },
  ]);
  assert.doesNotMatch(JSON.stringify(optedIn), /1_?700_?000_?000_?000|51\.5|private-rider|Private address|Private garage/);
});

test('only includes each optional stat when explicitly selected', () => {
  const summary = { durationMs: 3_600_000, distanceMeters: 1665, riders: 5 };
  assert.deepEqual(buildRideRecapPreview(summary, { includeDistance: true, distanceUnit: 'km' })?.rows, [
    { label: 'Ride time', value: '1 h' }, { label: 'Distance', value: '1.7 km' },
  ]);
  assert.deepEqual(buildRideRecapPreview(summary, { includeRiderCount: true })?.rows, [
    { label: 'Ride time', value: '1 h' }, { label: 'Riders', value: '5' },
  ]);
});

test('retains a measured zero, distinguishes short distances, and omits unavailable stats', () => {
  const ride = { durationMs: 60_000, distanceMeters: 0, riders: 1 };
  const choices = { includeDistance: true, includeRiderCount: true };
  assert.equal(buildRideRecapPreview(ride, choices)?.rows[1].value, '0 mi');
  assert.equal(buildRideRecapPreview({ ...ride, distanceMeters: 100 }, choices)?.rows[1].value, '<0.1 mi');
  for (const distance of [null, Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(buildRideRecapPreview({ ...ride, distanceMeters: distance, riders: 1.5 }, choices)?.rows,
      [{ label: 'Ride time', value: '1 min' }]);
  }
});

test('rejects invalid durations and rides below the history minimum', () => {
  for (const durationMs of [59_999, -1, Number.NaN, Number.POSITIVE_INFINITY, 32 * 86_400_000]) {
    assert.equal(buildRideRecapPreview({ durationMs, distanceMeters: 9, riders: 3 }), null);
  }
});


test('manual preview includes only the numbers entered, preserving zero and comma decimals', () => {
  for (const input of [
    { minutes: '25', distanceMiles: '0', riders: '1' },
    { minutes: '25', distanceMiles: '1,5', riders: '' },
    { minutes: '25', distanceMiles: '', riders: '' },
  ]) {
    const result = buildManualRideRecapPreview(input);
    assert.equal(result.ok, true);
    if (result.ok) assert.deepEqual(result.preview.rows, [
      { label: 'Ride time', value: '25 min' },
      ...(input.distanceMiles ? [{ label: 'Distance', value: input.distanceMiles === '0' ? '0 mi' : '1.5 mi' }] : []),
      ...(input.riders ? [{ label: 'Riders', value: '1' }] : []),
    ]);
  }
});
test('manual inputs reject missing, negative, fractional count and nondecimal values with the right field', () => {
  const base = { minutes: '60', distanceMiles: '', riders: '' };
  for (const [field, value] of [
    ['minutes', ''], ['minutes', '1.5'], ['minutes', '44641'],
    ['distanceMiles', '-2'], ['distanceMiles', '2e5'], ['distanceMiles', '51.500'],
    ['riders', '0'], ['riders', '2.5'],
  ] as const) {
    const result = buildManualRideRecapPreview({ ...base, [field]: value });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.field, field);
  }
});
