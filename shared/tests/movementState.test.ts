import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MovementStateTracker, type LocationFix } from '../src/movementState.ts';

const start = 1_700_000_000_000;
function sample(second: number, changes: Partial<LocationFix> = {}): LocationFix {
  return { lat: 51.5, lon: -0.12, accuracyMeters: 8, speedMps: 0.1,
    timestampMs: start + second * 1000, ...changes };
}
function stopped(): MovementStateTracker {
  const tracker = new MovementStateTracker();
  for (let second = 0; second < 6; second++) assert.equal(tracker.addFix(sample(second)), 'unknown');
  assert.equal(tracker.addFix(sample(6)), 'stationary');
  return tracker;
}
describe('Nearby Voice stop evidence', () => {
  it('reports the current state as evidence changes', () => {
    const tracker = new MovementStateTracker();
    assert.equal(tracker.currentState, 'unknown');
    const stationary = stopped();
    assert.equal(stationary.currentState, 'stationary');
    stationary.addFix(sample(7, { speedMps: 2 }));
    assert.equal(stationary.currentState, 'moving');
    stationary.markUnavailable();
    assert.equal(stationary.currentState, 'unknown');
  });
  it('requires sustained near-zero speed and immediately revokes reporting when rolling at 6.7 mph', () => {
    const tracker = stopped();
    assert.equal(tracker.stateAt(start + 6000), 'stationary');
    assert.equal(tracker.addFix(sample(7, { speedMps: 3 })), 'moving');
    for (let second = 8; second <= 14; second++) {
      assert.equal(tracker.addFix(sample(second, { speedMps: 3 })), 'moving');
    }
    for (let second = 15; second <= 20; second++) assert.equal(tracker.addFix(sample(second)), 'unknown');
    assert.equal(tracker.addFix(sample(21)), 'stationary');
  });
  it('rejects walking speed even when the reported positions repeat', () => {
    const tracker = stopped();
    assert.equal(tracker.addFix(sample(7, { speedMps: 0.8 })), 'moving');
    assert.equal(tracker.addFix(sample(5)), 'moving');
    assert.equal(tracker.addFix(sample(7)), 'moving');
  });
  it('does not infer a stop from missing speed, low accuracy or invalid fixes', () => {
    for (const changes of [{ speedMps: undefined }, { accuracyMeters: 50 }, { lat: Number.NaN }]) {
      const tracker = stopped();
      for (let second = 7; second < 20; second++) {
        assert.equal(tracker.addFix(sample(second, changes)), 'unknown');
      }
    }
  });
  it('does not join separated stops across a gap or allow stale, future or cleared evidence', () => {
    assert.equal(stopped().stateAt(start + 10001), 'unknown');
    assert.equal(stopped().stateAt(start + 5999), 'unknown');
    assert.equal(stopped().stateAt(Number.NaN), 'unknown');
    assert.equal(stopped().markUnavailable(), 'unknown');
    assert.equal(stopped().addFix(sample(12)), 'unknown');
    assert.equal(new MovementStateTracker().stateAt(start), 'unknown');
  });
  it('does not report stopped if distance clearly exceeds the reported accuracy', () => {
    assert.equal(stopped().addFix(sample(7, { lat: 51.501 })), 'moving');
    const tracker = new MovementStateTracker();
    for (let second = 0; second < 6; second++) {
      assert.equal(tracker.addFix(sample(second, { lat: 51.5 + second * 0.000025 })), 'unknown');
    }
    assert.equal(tracker.addFix(sample(6, { lat: 51.50015 })), 'moving');
  });
});
