import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { ApiError } from '../src/api/client.ts';

// Exercise the actual callback/Promise handlers with deterministic provider
// completions. No Google calls, React rendering, GPS, or clock delays.
const native = readFileSync(new URL('../src/screens/useInAppNavigation.ts', import.meta.url), 'utf8');
function slice(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.ok(from >= 0 && to > from, `expected production section ${start}`);
  return source.slice(from, to);
}

const oldTarget = { lat: 51, lng: -0.1, label: 'A' };
const origin = { lat: 50, lng: -0.3 };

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
    const navigationStopsRef = { current: [] };
    const curatedStopsRef = { current: [] };
    function routeStops() { return [null, []]; }
    function getRouteThroughStops() { return new Promise((resolve, reject) => replies.push({ resolve, reject })); }
    function setNavigationNotice(notice) { notices.push(notice); }
    function applyInAppRoute(...args) { applied.push(args); }
    ${slice(native, 'function routeErrorMessage(', '/** The ways there, shown before Start')}
    ${slice(native, '  const requestInAppReroute =', '  // Every few minutes,')}
    ({
      reroute: (target) => requestInAppReroute(origin, target, (message) => setNavigationNotice(message ?? 'Reroute failed')),
      end: () => { ${finish.match(/\+\+navRouteUpdate\.current;\s+navRerouting\.current = false;/)?.[0] ?? 'throw Error("Missing End invalidation")'} },
      replace: () => { ${start.match(/\+\+navRouteUpdate\.current;\s+navRerouting\.current = false;/)?.[0] ?? 'throw Error("Missing Start invalidation")'} },
      busy: () => navRerouting.current,
      advanceManualStop: () => { navigationStopsRef.current = []; },
    })
  `;
  const handlers = runInNewContext(stripTypeScriptTypes(source), { origin, applied, notices, replies, Error, ApiError });
  return { ...handlers, applied, notices, replies };
}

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

test('native reports a current reroute failure and releases the progress lock', async () => {
  const h = nativeHarness();
  const pending = h.reroute(oldTarget);
  h.replies[0].reject(new Error('no route'));
  await pending;
  assert.deepEqual(h.notices, ['Reroute failed']);
  assert.equal(h.busy(), false);
  assert.equal(h.applied.length, 0);
});

test('native ignores a reroute calculated before a manual stop was reached', async () => {
  const h = nativeHarness();
  const pending = h.reroute(oldTarget);
  h.advanceManualStop();
  h.replies[0].resolve({ name: 'through the passed stop' });
  await pending;
  assert.equal(h.applied.length, 0);
  assert.equal(h.busy(), false);
});

test('a strict reroute failure says no motorway route was substituted', async () => {
  const h = nativeHarness();
  const pending = h.reroute(oldTarget);
  h.replies[0].reject(new ApiError(422, { error: 'apple_no_motorway_free_route' }));
  await pending;
  assert.match(h.notices[0]!, /No motorway route was substituted/);
  assert.equal(h.applied.length, 0);
  assert.equal(h.busy(), false);
});
