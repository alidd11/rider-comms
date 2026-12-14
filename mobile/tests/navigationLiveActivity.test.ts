import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIVE_ACTIVITY_MIN_UPDATE_MS,
  NavigationLiveActivity,
  liveActivityImageForManeuver,
  hasStructuredNavigationManeuver,
  navigationLiveActivityContent,
  rideLiveActivityContent,
  type LiveActivityApi,
  type NavigationLiveActivityContent,
} from '../src/navigationLiveActivity.ts';

const input = { maneuver: 'turn-left', instruction: 'Turn left onto Salterton Rd', distanceLabel: '420 ft', arrivalLabel: '21:27', progress: 0.4237 };

function fakeApi(startId: string | null = 'activity-1') {
  const calls: Array<[string, NavigationLiveActivityContent]> = [];
  const api: LiveActivityApi = {
    startActivity: (state) => { calls.push(['start', state]); return startId ?? undefined; },
    updateActivity: (_id, state) => { calls.push(['update', state]); },
    stopActivity: (_id, state) => { calls.push(['stop', state]); },
  };
  return { api, calls };
}

describe('navigation Live Activity', () => {
  it('selects the bundled arrows only for recognized maneuvers', () => {
    assert.equal(liveActivityImageForManeuver('turn-left'), 'nav_left');
    assert.equal(liveActivityImageForManeuver('turn-sharp-right'), 'nav_right');
    assert.equal(liveActivityImageForManeuver('turn-slight-left'), 'nav_slight_left');
    assert.equal(liveActivityImageForManeuver('fork-right'), 'nav_slight_right');
    assert.equal(liveActivityImageForManeuver('ramp-left'), 'nav_slight_left');
    assert.equal(liveActivityImageForManeuver('roundabout-left'), 'nav_roundabout');
    assert.equal(liveActivityImageForManeuver('uturn-right'), 'nav_uturn');
    assert.equal(liveActivityImageForManeuver('straight'), 'nav_straight');
    assert.equal(liveActivityImageForManeuver(''), undefined);
    assert.equal(liveActivityImageForManeuver('unknown-left'), undefined);
    assert.equal(liveActivityImageForManeuver('arrive'), 'nav_arrive');
  });

  it('does not publish stale ETA, arrow or progress after losing GPS', () => {
    assert.deepEqual(navigationLiveActivityContent({ ...input, gpsUnavailable: true }), {
      title: 'GPS unavailable', subtitle: 'Open Rider Comms to check navigation',
    });
    for (const maneuver of ['turn-left', 'merge', 'ferry', 'ferry-train']) {
      assert.equal(hasStructuredNavigationManeuver(maneuver), true);
    }
    assert.equal(hasStructuredNavigationManeuver('unknown-left'), false);
    assert.equal(hasStructuredNavigationManeuver(undefined), false);
  });

  it('builds the lock-screen content', () => {
    assert.deepEqual(navigationLiveActivityContent(input), {
      title: '420 ft · Turn left onto Salterton Rd',
      subtitle: 'Arrive 21:27',
      progressBar: { progress: 0.42 },
      imageName: 'nav_left',
      dynamicIslandImageName: 'nav_left',
    });
    assert.equal(navigationLiveActivityContent({ ...input, progress: Number.NaN }).progressBar?.progress, 0);
    assert.equal(navigationLiveActivityContent({ ...input, progress: 3 }).progressBar?.progress, 1);
  });

  it('keeps the provider instruction and distance without a guessed arrow for text-only steps', () => {
    for (const maneuver of [undefined, 'unknown-left']) {
      const content = navigationLiveActivityContent({ ...input, maneuver });
      assert.equal(content.title, '420 ft · Turn left onto Salterton Rd');
      assert.deepEqual(content.progressBar, { progress: 0.42 });
      assert.equal(content.dynamicIslandImageName, undefined);
      assert.equal(content.imageName, undefined);
    }
  });

  it('clears the previous arrow immediately when the next step only has text', () => {
    const { api, calls } = fakeApi();
    const activity = new NavigationLiveActivity(api);
    activity.update(navigationLiveActivityContent(input));
    activity.update(navigationLiveActivityContent({ ...input, maneuver: undefined, instruction: 'At the lights, keep left' }));
    assert.deepEqual(calls.map(([kind]) => kind), ['start', 'update']);
    assert.equal(calls[1]![1].dynamicIslandImageName, undefined);
    assert.equal(calls[1]![1].title, '420 ft · At the lights, keep left');
  });

  it('starts once, skips identical updates and stops with a final state', () => {
    const { api, calls } = fakeApi();
    let now = 0;
    const activity = new NavigationLiveActivity(api, { now: () => now });
    now = 0;
    const first = navigationLiveActivityContent(input);
    activity.update(first);
    activity.update(first);
    now = LIVE_ACTIVITY_MIN_UPDATE_MS;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '300 ft' }));
    assert.equal(activity.active, true);
    activity.stop('You’ve arrived');
    assert.deepEqual(calls.map(([kind]) => kind), ['start', 'update', 'stop']);
    assert.equal(calls[2]![1].title, 'You’ve arrived');
    assert.equal(activity.active, false);
    activity.stop();
    assert.equal(calls.length, 3);
  });

  it('does nothing without the module and survives native errors', () => {
    new NavigationLiveActivity(null).update(navigationLiveActivityContent(input));
    const refused = fakeApi(null);
    const activity = new NavigationLiveActivity(refused.api);
    activity.update(navigationLiveActivityContent(input));
    assert.equal(activity.active, false);
    const throwing = new NavigationLiveActivity({
      startActivity: () => { throw new Error('Live Activities are off'); },
      updateActivity: () => {},
      stopActivity: () => {},
    });
    assert.doesNotThrow(() => throwing.update(navigationLiveActivityContent(input)));
    assert.equal(throwing.active, false);
  });

  it('refreshes the distance at most every few seconds but a new turn immediately', () => {
    const { api, calls } = fakeApi();
    let now = 0;
    const timers: Array<{ at: number; run: () => void }> = [];
    const activity = new NavigationLiveActivity(api, {
      now: () => now,
      setTimer: (run, ms) => { timers.push({ at: now + ms, run }); return timers.length as unknown as ReturnType<typeof setTimeout>; },
      clearTimer: () => { timers.length = 0; },
    });
    activity.update(navigationLiveActivityContent(input));
    now = 1000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '400 ft' }));
    now = 2000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '380 ft' }));
    assert.equal(calls.length, 1, 'distance-only changes wait');
    assert.equal(timers.length, 1);

    now = timers[0]!.at;
    timers.shift()!.run();
    assert.equal(calls.length, 2);
    assert.equal(calls[1]![1].title, '380 ft · Turn left onto Salterton Rd', 'the newest distance is sent');

    now += 500;
    activity.update(navigationLiveActivityContent({ ...input, maneuver: 'turn-right', instruction: 'Turn right', distanceLabel: '0.5 mi' }));
    assert.equal(calls.length, 3, 'a new turn updates straight away');
    assert.equal(calls[2]![1].imageName, 'nav_right');
  });

  function throttledActivity() {
    const { api, calls } = fakeApi();
    const clock = { now: 0 };
    const timers: Array<{ at: number; run: () => void }> = [];
    const activity = new NavigationLiveActivity(api, {
      now: () => clock.now,
      setTimer: (run, ms) => { timers.push({ at: clock.now + ms, run }); return timers.length as unknown as ReturnType<typeof setTimeout>; },
      clearTimer: () => { timers.length = 0; },
    });
    return { activity, calls, clock, timers };
  }

  it('shows the next step at once even when it has the same arrow', () => {
    const { activity, calls, clock } = throttledActivity();
    activity.update(navigationLiveActivityContent(input));
    clock.now = 1000;
    activity.update(navigationLiveActivityContent({ ...input, instruction: 'Turn left onto Windsor Rd', distanceLabel: '0.3 mi' }));
    assert.equal(calls.length, 2);
    assert.equal(calls[1]![1].title, '0.3 mi · Turn left onto Windsor Rd');
  });

  it('counts down every change when the turn is close', () => {
    const { activity, calls, clock } = throttledActivity();
    activity.update(navigationLiveActivityContent(input));
    clock.now = 1000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '200 ft' }), { urgent: true });
    clock.now = 2000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '100 ft' }), { urgent: true });
    assert.equal(calls.length, 3);
  });

  it('closes with the newest state, including a throttled one', () => {
    const { activity, calls, clock } = throttledActivity();
    activity.update(navigationLiveActivityContent(input));
    clock.now = 1000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '300 ft' }));
    activity.stop();
    assert.equal(calls.at(-1)![0], 'stop');
    assert.equal(calls.at(-1)![1].title, '300 ft · Turn left onto Salterton Rd');
  });

  it('doesn’t retry a refused start on every fix', () => {
    let starts = 0;
    let now = 0;
    const activity = new NavigationLiveActivity({
      startActivity: () => { starts += 1; throw new Error('Live Activities are off'); },
      updateActivity: () => {},
      stopActivity: () => {},
    }, { now: () => now });
    activity.update(navigationLiveActivityContent(input));
    now = 2000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '300 ft' }));
    assert.equal(starts, 1);
    now = 61_000;
    activity.update(navigationLiveActivityContent({ ...input, distanceLabel: '200 ft' }));
    assert.equal(starts, 2);
  });
});

describe('navigation Live Activity dismissed by the rider', () => {
  it('ignores a failure to stop an activity the rider already dismissed', () => {
    const { api, calls } = fakeApi();
    const activity = new NavigationLiveActivity({ ...api, stopActivity: () => { throw new Error('already dismissed'); } });
    activity.update(navigationLiveActivityContent(input));
    assert.doesNotThrow(() => activity.stop());
    assert.equal(calls[0]?.[0], 'start');
  });
});

describe('rideLiveActivityContent', () => {
  it('shows how many are riding and the regroup point when present', () => {
    assert.deepEqual(rideLiveActivityContent({ riderCount: 4, regroupLabel: ' Esso, A1 ' }), {
      title: 'Group ride · 4 riders',
      subtitle: 'Regroup at Esso, A1',
      imageName: 'ride_group',
      dynamicIslandImageName: 'ride_group',
    });
    assert.equal(rideLiveActivityContent({ riderCount: 1 }).title, 'Group ride · 1 rider');
    assert.equal(rideLiveActivityContent({ riderCount: 0, regroupLabel: '' }).subtitle, 'Riding together');
    assert.equal(rideLiveActivityContent({ riderCount: 3 }).subtitle, 'Riding together');
  });

  it('never sends an invite code to the lock screen, even if supplied by an old caller', () => {
    const legacyInput = { riderCount: 3, code: 'ABC123' };
    assert.doesNotMatch(JSON.stringify(rideLiveActivityContent(legacyInput)), /ABC123|Ride code/);
  });
});
