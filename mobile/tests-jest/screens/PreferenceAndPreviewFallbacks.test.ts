import { riderVehicleLabel, riderVehicleRouteEligibility, type RiderVehicle } from '../../src/riderPreferences';
import { parseTollExemptions, TollExemptionsStorageGuard } from '../../src/tollExemptionPreference';
import { roadPreviewDiffersFromReviewedDistance } from '../../src/routes/routePreview';
import { parseRideInviteLink } from '../../src/ride/rideInvite';
import { placeWebsite } from '../../src/search/placeContact';

test('iOS vehicle categories map to reviewed legacy categories without inventing an unknown label', () => {
  expect(riderVehicleRouteEligibility('motorcycle')).toBe('motorcycle_small');
  expect(riderVehicleRouteEligibility('motorhome')).toBe('van');
  expect(riderVehicleLabel('unknown-vehicle' as RiderVehicle, 'ios')).toBe('');
});

test('malformed toll preferences fall back safely and queued writes stay ordered after a failure', async () => {
  expect(parseTollExemptions('{invalid')).toEqual([]);
  const guard = new TollExemptionsStorageGuard();
  const observed: string[] = [];
  guard.enqueue(async () => { observed.push('failed write'); throw new Error('fixture storage error'); });
  guard.enqueue(async () => { observed.push('reset'); });
  await guard.idle();
  expect(observed).toEqual(['failed write', 'reset']);
});

test('invalid reviewed route distance never supplies a distance comparison', () => {
  expect(roadPreviewDiffersFromReviewedDistance(0, 2000)).toBe(false);
  expect(roadPreviewDiffersFromReviewedDistance(10, Number.NaN)).toBe(false);
});

test('malformed native URL and invalid provider website return no usable link', () => {
  expect(parseRideInviteLink('this is not a URL')).toBeNull();
  expect(placeWebsite('https://example.test:99999')).toBeUndefined();
});
