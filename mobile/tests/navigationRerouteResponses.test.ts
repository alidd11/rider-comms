import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Exercise the actual callback/Promise handlers with deterministic provider
// completions. No Google calls, React rendering, GPS, or clock delays.
const web = readFileSync(new URL('../../docs/app/17-navigation.js', import.meta.url), 'utf8');
const native = readFileSync(new URL('../src/screens/useInAppNavigation.ts', import.meta.url), 'utf8');
function slice(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `expected production section ${start}`);
  return source.slice(from, to);
}

const oldTarget = { lat: 51, lng: -0.1, label: 'A' };
const newTarget = { lat: 52, lng: -0.2, label: 'B' };
const origin = { lat: 50, lng: -0.3 };
const petrol = { lat: 50.5, lng: -0.4, name: 'Petrol' };

function webHarness() {
  type Reply = (result: object | null, status: string) => void;
  const replies: Reply[] = [];
  const applied: Array<[object, object, string]> = [];
  const notices: string[] = [];
  const finish = slice(web, '  function finishNavigation(arrived)', '    navFollowing = true;');
  const start = slice(web, '  function applyRoute(', '    stopNavigationCameraAnimation();');
  const handlers = runInNewContext(`
    let navDestination = oldTarget, navRerouting = false, navMuted = true, navStop = null;
    const navCurrentPosition = origin, navRemainingSeconds = 300;
    ${slice(web, '  let navRouteUpdate =', '  // --- Route preview:')}
    ${slice(web, '  async function rerouteFromCurrentPosition(', '  const STOP_KINDS')}
    ${slice(web, '  function addNavStop(', '  /** Only advance the next planned checkpoint')}
    function getDirectionsService() { return { route: (_r, reply) => replies.push(reply) }; }
    function navigationRouteRequest(_here, destination) { return destination; }
    function navHere() { return origin; }
    function applyRoute(result, destination, label) { applied.push([result, destination, label]); }
    function setNavStatusNotice(notice) { notices.push(notice); }
    function routeTrip(route) { return route; }
    function routeLegSeconds(route) { return route.seconds; }
    const navigationGuidance = {
      fasterRouteSavingSeconds: (previous, next) => previous - next,
      fasterRouteAnnouncement: () => 'Faster route.',
    };
    ({
      reroute: () => rerouteFromCurrentPosition(origin),
      traffic: checkForFasterRoute,
      addStop: addNavStop,
      // Run the actual invalidation from End or starting a new trip.
      end: () => { ${finish.match(/navDestination = null;\s+\+\+navRouteUpdate;/)?.[0] ?? 'throw Error("Missing End invalidation")'} navRerouting = false; },
      replace: () => { ${start.match(/if \(!preserveMute\) \{\s+\+\+navRouteUpdate;\s+navRerouting = false;\s+\}/)?.[0] ?? 'throw Error("Missing Start invalidation")'} navDestination = newTarget; },
      busy: () => navRerouting,
    })
  `, { oldTarget, newTarget, origin, applied, notices, replies, preserveMute: false });
  return { ...handlers, applied, notices, replies };
}

function nativeHarness() {
  type Pending = { resolve: (result: object) => void; reject: (error: Error) => void };
  const replies: Pending[] = [];
  const applied: Array<[object, object, object, boolean]> = [];
  const notices: string[] = [];
  const finish = slice(native, '  const finishInAppNavigation =', '    navGpsTracker.current.reset();');
  const start = slice(native, '  const applyInAppRoute =', '      navigationCameraHeading.current = null;');
  const source = `
    const React = { useRef: (current) => ({ current }), useCallback: (callback) => callback };
    ${slice(native, '  const navRerouting =', '  // A stop on the way')}
    function routeStops() { return [null, []]; }
    function getRouteThroughStops() { return new Promise((resolve, reject) => replies.push({ resolve, reject })); }
    function setNavigationNotice(notice) { notices.push(notice); }
    function applyInAppRoute(...args) { applied.push(args); }
    ${slice(native, '  const requestInAppReroute =', '  // Like Waze:')}
    ({
      reroute: (target) => requestInAppReroute(origin, target, () => setNavigationNotice('Reroute failed')),
      end: () => { ${finish.match(/\+\+navRouteUpdate\.current;\s+navRerouting\.current = false;/)?.[0] ?? 'throw Error("Missing End invalidation")'} },
      replace: () => { ${start.match(/\+\+navRouteUpdate\.current;\s+navRerouting\.current = false;/)?.[0] ?? 'throw Error("Missing Start invalidation")'} },
      busy: () => navRerouting.current,
    })
  `;
  const handlers = runInNewContext(stripTypeScriptTypes(source), { origin, applied, notices, replies });
  return { ...handlers, applied, notices, replies };
}

test('PWA ignores reroute success after End and failure after replacement', async () => {
  const ended = webHarness();
  await ended.reroute();
  ended.end();
  assert.doesNotThrow(() => ended.replies[0]({ name: 'old' }, 'OK'));
  assert.equal(ended.applied.length, 0);

  const replaced = webHarness();
  await replaced.reroute();
  replaced.replace();
  replaced.replies[0](null, 'ZERO_RESULTS');
  assert.deepEqual(replaced.notices, ['Rerouting…']);
  assert.equal(replaced.applied.length, 0);
});

test('PWA ignores the superseded result without releasing the latest request', async () => {
  const h = webHarness();
  await h.reroute();
  h.addStop(petrol);
  h.replies[0]({ name: 'old' }, 'OK');
  assert.equal(h.busy(), true);
  assert.equal(h.applied.length, 0);
  h.replies[1]({ name: 'latest' }, 'OK');
  assert.equal(h.busy(), false);
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0][2], 'A');
});

test('PWA ignores an older same-trip traffic result even when it returns last', () => {
  const h = webHarness();
  h.traffic();
  h.traffic();
  h.replies[1]({ routes: [{ seconds: 50 }] }, 'OK');
  h.replies[0]({ routes: [{ seconds: 40 }] }, 'OK');
  assert.equal(h.applied.length, 1);
  assert.equal(h.applied[0][2], 'A');
});

test('native ignores late success after End and late failure after replacement', async () => {
  const ended = nativeHarness();
  const endPending = ended.reroute(oldTarget);
  ended.end();
  ended.replies[0].resolve({ name: 'old' });
  await endPending;
  assert.equal(ended.applied.length, 0);

  const replaced = nativeHarness();
  const replacementPending = replaced.reroute(oldTarget);
  replaced.replace();
  replaced.replies[0].reject(Error('late'));
  await replacementPending;
  assert.equal(replaced.notices.length, 0);
});

test('native ignores older same-trip response and applies the current one', async () => {
  const h = nativeHarness();
  const old = h.reroute(oldTarget);
  const current = h.reroute(oldTarget);
  h.replies[0].resolve({ name: 'old' });
  await old;
  assert.equal(h.busy(), true);
  assert.equal(h.applied.length, 0);
  const result = { name: 'current' };
  h.replies[1].resolve(result);
  await current;
  assert.equal(h.busy(), false);
  assert.equal(h.applied[0][0], result);
  assert.equal(h.applied[0][2], oldTarget);
});

