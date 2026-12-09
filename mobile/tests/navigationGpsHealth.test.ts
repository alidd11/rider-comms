import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  NAV_GPS_PERMISSION_NOTICE,
  NAV_GPS_STALE_AFTER_MS,
  NAV_GPS_STALE_NOTICE,
  NAV_GPS_UNAVAILABLE_NOTICE,
  NAV_GPS_WEAK_NOTICE,
  NavigationGpsTracker,
  hasStoppedNavigationFix,
  isNavigationGpsNotice,
  navigationGpsNotice,
} from '../src/navigationGpsHealth.ts';

describe('navigation GPS health', () => {
  it('stays healthy until the fix becomes stale, then recovers on the next fix', () => {
    const tracker = new NavigationGpsTracker();
    tracker.begin(1_000);

    assert.equal(tracker.stateAt(1_000 + NAV_GPS_STALE_AFTER_MS), 'healthy');
    assert.equal(tracker.stateAt(1_001 + NAV_GPS_STALE_AFTER_MS), 'stale');
    assert.equal(navigationGpsNotice(tracker.stateAt()), NAV_GPS_STALE_NOTICE);

    assert.equal(tracker.recordFix(20_000), true);
    const recoveredHealth = tracker.stateAt(20_001);
    assert.equal(recoveredHealth, 'healthy');
    assert.equal(navigationGpsNotice(recoveredHealth), null);
  });

  it('distinguishes unavailable GPS from revoked location permission', () => {
    const tracker = new NavigationGpsTracker();
    tracker.begin(1_000);

    assert.equal(tracker.markUnavailable(false), 'unavailable');
    assert.equal(navigationGpsNotice(tracker.stateAt()), NAV_GPS_UNAVAILABLE_NOTICE);
    assert.equal(tracker.recordFix(2_000), true);

    assert.equal(tracker.markUnavailable(true), 'permission-denied');
    assert.equal(navigationGpsNotice(tracker.stateAt()), NAV_GPS_PERMISSION_NOTICE);
  });

  it('keeps weak fixes distinct until they go stale or an accurate fix returns', () => {
    const tracker = new NavigationGpsTracker();
    tracker.begin(1_000);
    assert.equal(tracker.markWeakSignal(2_000), 'weak');
    assert.equal(navigationGpsNotice(tracker.stateAt(3_000)), NAV_GPS_WEAK_NOTICE);
    assert.equal(tracker.stateAt(2_000 + NAV_GPS_STALE_AFTER_MS + 1), 'stale');
    assert.equal(tracker.markWeakSignal(20_000), 'weak');
    assert.equal(tracker.recordFix(21_000), true);
    assert.equal(tracker.stateAt(21_001), 'healthy');
  });

  it('recognises only GPS notices so unrelated navigation messages are preserved', () => {
    assert.equal(isNavigationGpsNotice(NAV_GPS_WEAK_NOTICE), true);
    assert.equal(isNavigationGpsNotice(NAV_GPS_STALE_NOTICE), true);
    assert.equal(isNavigationGpsNotice(NAV_GPS_UNAVAILABLE_NOTICE), true);
    assert.equal(isNavigationGpsNotice(NAV_GPS_PERMISSION_NOTICE), true);
    assert.equal(isNavigationGpsNotice('Couldn’t reroute. Continue with caution.'), false);
    assert.equal(isNavigationGpsNotice(null), false);
  });
});

describe('NavigationGpsTracker.reset', () => {
  it('returns to healthy after GPS was lost', () => {
    const tracker = new NavigationGpsTracker();
    tracker.begin(0);
    tracker.markUnavailable(true);
    assert.equal(tracker.stateAt(1_000), 'permission-denied');
    tracker.reset();
    assert.equal(tracker.recordFix(2_000), false);
    assert.equal(tracker.stateAt(2_000), 'healthy');
  });
});


it('Nearby join requires a valid stopped navigation fix even when Ride Safe is not locked', () => {
  for (const speed of [null, Number.NaN, Number.POSITIVE_INFINITY, -1, 0.51, 12]) {
    assert.equal(hasStoppedNavigationFix(speed, null), false);
  }
  for (const health of ['weak', 'stale', 'unavailable', 'permission-denied'] as const) {
    assert.equal(hasStoppedNavigationFix(0, navigationGpsNotice(health)), false);
  }
  assert.equal(hasStoppedNavigationFix(0, null), true);
  assert.equal(hasStoppedNavigationFix(0.5, 'Rerouting…'), true);
});
