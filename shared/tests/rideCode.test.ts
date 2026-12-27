import { describe, it } from 'node:test';
import { expect } from './testUtils.ts';
import {
  codeEntropyBits,
  createRideCodeRecord,
  generateRideCode,
  isRideCodeExpired,
  normalizeRegroupLabel,
  regroupAnnouncement,
  isRideBatteryLow,
  parseRideHistory,
  accountRideSummary,
  mergeAccountRideHistory,
  rideHistoryLine,
  RIDE_HISTORY_MAX,
  rideHistoryStorageKey,
  withRideHistoryEntry,
  rideBatteryAnnouncements,
  rideDropAnnouncements,
  rideMemberLastSeenAgo,
  rideSummary,
} from '../src/rideCode.ts';

describe('generateRideCode', () => {
  it('generates a code of the requested length', () => {
    expect(generateRideCode(6)).toHaveLength(6);
    expect(generateRideCode(8)).toHaveLength(8);
  });

  it('never includes ambiguous characters (0/O, 1/I/L)', () => {
    const codes = Array.from({ length: 500 }, () => generateRideCode(6));
    const combined = codes.join('');
    for (const ambiguous of ['0', 'O', '1', 'I', 'L']) {
      expect(combined).not.toContain(ambiguous);
    }
  });

  it('generates distinct codes across many calls (sanity check, not a proof)', () => {
    const codes = new Set(Array.from({ length: 1000 }, () => generateRideCode(6)));
    // With ~30 bits of entropy, collisions in 1000 draws should be extremely rare.
    expect(codes.size).toBeGreaterThan(990);
  });
});

describe('codeEntropyBits', () => {
  it('reports at least 25 bits for the default 6-character code (brute-force resistance sanity check)', () => {
    expect(codeEntropyBits(6)).toBeGreaterThan(25);
  });

  it('increases with code length', () => {
    expect(codeEntropyBits(8)).toBeGreaterThan(codeEntropyBits(6));
  });
});

describe('ride code expiration', () => {
  it('is not expired immediately after creation', () => {
    const record = createRideCodeRecord('ride-1');
    expect(isRideCodeExpired(record)).toBe(false);
  });

  it('is expired once the TTL has passed', () => {
    const record = createRideCodeRecord('ride-1', 1000); // 1 second TTL
    expect(isRideCodeExpired(record, record.createdAt + 1001)).toBe(true);
  });

  it('is not expired one millisecond before the TTL', () => {
    const record = createRideCodeRecord('ride-1', 1000);
    expect(isRideCodeExpired(record, record.createdAt + 999)).toBe(false);
  });
});

describe('regroup labels', () => {
  it('are one trimmed line of at most 80 characters, or empty', () => {
    expect(normalizeRegroupLabel('  Esso,\n  A1 ')).toBe('Esso, A1');
    expect(normalizeRegroupLabel('x'.repeat(100))).toHaveLength(80);
    expect(normalizeRegroupLabel(undefined)).toBe('');
    expect(normalizeRegroupLabel(42)).toBe('');
  });
});

describe('ride member last seen', () => {
  it('is null while updates arrive, then says how long ago in seconds or minutes', () => {
    const now = 1_000_000;
    expect(rideMemberLastSeenAgo(now - 5_000, now)).toBe(null);
    expect(rideMemberLastSeenAgo(now - 20_000, now)).toBe(null);
    expect(rideMemberLastSeenAgo(now - 45_000, now)).toBe('40 s ago');
    expect(rideMemberLastSeenAgo(now - 60_000, now)).toBe('1 min ago');
    expect(rideMemberLastSeenAgo(now - 9.5 * 60_000, now)).toBe('9 min ago');
    expect(rideMemberLastSeenAgo(Number.NaN, now)).toBe(null);
  });
});

describe('regroup announcement', () => {
  const esso = { lat: 51.6, lon: -0.2, label: 'Esso, A1', setAt: 1 };
  it('speaks a new or moved point to members only', () => {
    expect(regroupAnnouncement(null, esso, false)).toBe('Regroup at Esso, A1.');
    expect(regroupAnnouncement(esso, { ...esso, setAt: 2, label: '' }, false)).toBe('Regroup point set. It’s on your map.');
    expect(regroupAnnouncement(null, esso, true)).toBe(null);
  });
  it('stays quiet for an unchanged, cleared or already-known point', () => {
    expect(regroupAnnouncement(esso, esso, false)).toBe(null);
    expect(regroupAnnouncement(esso, null, false)).toBe(null);
    expect(regroupAnnouncement(undefined, esso, false)).toBe(null);
  });
});

describe('dropped rider announcements', () => {
  const now = 1_000_000;
  const names = { sam: 'Sam', jo: 'Jo' };
  it('announces a rider seen live once their position stops for two minutes, then once when it returns', () => {
    let step = rideDropAnnouncements({}, [{ riderId: 'sam', updatedAt: now }], names, now);
    expect(step.announcements).toEqual([]);
    expect(step.state).toEqual({ sam: 'fresh' });
    // Quiet while merely late.
    step = rideDropAnnouncements(step.state, [{ riderId: 'sam', updatedAt: now }], names, now + 60_000);
    expect(step.announcements).toEqual([]);
    step = rideDropAnnouncements(step.state, [{ riderId: 'sam', updatedAt: now }], names, now + 120_000);
    expect(step.announcements).toEqual(['Sam’s position hasn’t updated for 2 minutes.']);
    // Said once per drop.
    step = rideDropAnnouncements(step.state, [{ riderId: 'sam', updatedAt: now }], names, now + 180_000);
    expect(step.announcements).toEqual([]);
    step = rideDropAnnouncements(step.state, [{ riderId: 'sam', updatedAt: now + 200_000 }], names, now + 205_000);
    expect(step.announcements).toEqual(['Sam’s position is updating again.']);
    expect(step.state).toEqual({ sam: 'fresh' });
  });
  it('stays quiet for a rider never seen live, one who stopped sharing, or a bad timestamp', () => {
    const stale = rideDropAnnouncements({}, [{ riderId: 'jo', updatedAt: now - 300_000 }], names, now);
    expect(stale.announcements).toEqual([]);
    expect(stale.state).toEqual({});
    const left = rideDropAnnouncements({ jo: 'fresh' }, [], names, now);
    expect(left.announcements).toEqual([]);
    expect(left.state).toEqual({});
    const odd = rideDropAnnouncements({ jo: 'fresh' }, [{ riderId: 'jo', updatedAt: Number.NaN }], names, now);
    expect(odd.announcements).toEqual([]);
    expect(odd.state).toEqual({ jo: 'fresh' });
  });
  it('names an unknown rider plainly', () => {
    const step = rideDropAnnouncements({ x: 'fresh' }, [{ riderId: 'x', updatedAt: now - 130_000 }], {}, now);
    expect(step.announcements).toEqual(['A rider’s position hasn’t updated for 2 minutes.']);
  });
});

describe('ride summary', () => {
  it('reads the length, the group and the distance', () => {
    expect(rideSummary(102 * 60_000, 4, 61_472, 'mi')).toBe('1 h 42 min · 4 riders · 38.2 mi');
    expect(rideSummary(120 * 60_000, 2, 12_345, 'km')).toBe('2 h · 2 riders · 12.3 km');
    expect(rideSummary(25 * 60_000, 1, null, 'mi')).toBe('25 min · Just you');
  });
  it('leaves out a distance too small to mean anything and copes with odd input', () => {
    expect(rideSummary(20_000, 3, 50, 'mi')).toBe('Under a minute · 3 riders');
    expect(rideSummary(Number.NaN, 2, Number.NaN, 'km')).toBe('Under a minute · 2 riders');
  });
});

describe('low battery announcements', () => {
  it('reports battery low at 15% or under, only when not charging', () => {
    expect(isRideBatteryLow(0.15, false)).toBe(true);
    expect(isRideBatteryLow(0.05, false)).toBe(true);
    expect(isRideBatteryLow(0.16, false)).toBe(false);
    expect(isRideBatteryLow(0.05, true)).toBe(false);
    // Unknown levels (-1 on simulators, missing on some browsers).
    expect(isRideBatteryLow(-1, false)).toBe(false);
    expect(isRideBatteryLow(null, false)).toBe(false);
    expect(isRideBatteryLow(undefined, false)).toBe(false);
  });
  it('says it once per rider, and again if they run low after charging', () => {
    const names = { sam: 'Sam' };
    let step = rideBatteryAnnouncements({}, [{ riderId: 'sam' }, { riderId: 'x', batteryLow: true }], names);
    expect(step.announcements).toEqual(['A rider’s phone battery is low.']);
    step = rideBatteryAnnouncements(step.state, [{ riderId: 'sam', batteryLow: true }, { riderId: 'x', batteryLow: true }], names);
    expect(step.announcements).toEqual(['Sam’s phone battery is low.']);
    step = rideBatteryAnnouncements(step.state, [{ riderId: 'sam', batteryLow: true }], names);
    expect(step.announcements).toEqual([]);
    step = rideBatteryAnnouncements(step.state, [{ riderId: 'sam' }], names);
    expect(step.state).toEqual({});
    step = rideBatteryAnnouncements(step.state, [{ riderId: 'sam', batteryLow: true }], names);
    expect(step.announcements).toEqual(['Sam’s phone battery is low.']);
  });
});

describe('recent rides', () => {
  const ride = (endedAt: number, durationMs = 3_600_000) => ({ endedAt, durationMs, riders: 3, distanceMeters: 40_000 });
  it('keeps the newest rides first, at most ten, and skips rides under a minute', () => {
    let history = withRideHistoryEntry([], ride(1));
    history = withRideHistoryEntry(history, ride(2, 59_000));
    expect(history).toEqual([ride(1)]);
    for (let i = 2; i <= 12; i += 1) history = withRideHistoryEntry(history, ride(i));
    expect(history).toHaveLength(RIDE_HISTORY_MAX);
    expect(history[0]!.endedAt).toBe(12);
    expect(history.at(-1)!.endedAt).toBe(3);
  });
  it('reads saved rides back, dropping anything malformed', () => {
    expect(parseRideHistory(null)).toEqual([]);
    expect(parseRideHistory('nope')).toEqual([]);
    expect(parseRideHistory('{}')).toEqual([]);
    const saved = JSON.stringify([
      ride(1),
      { ...ride(5), distanceMeters: null, extra: 'x' },
      null,
      { ...ride(2), riders: 0 },
      { ...ride(3), durationMs: -1 },
      { ...ride(4), distanceMeters: 'far' },
      { riders: 2 },
    ]);
    expect(parseRideHistory(saved)).toEqual([{ ...ride(5), distanceMeters: null }, ride(1)]);
    expect(rideHistoryStorageKey('me')).toBe('riderComms.rideHistory.me');
  });
});

describe('recent ride rows', () => {
  it('say when, in local days, then the ride summary', () => {
    const now = new Date(2026, 10, 14, 18, 0).getTime();
    const entry = (endedAt: number) => ({ endedAt, durationMs: 6_120_000, riders: 4, distanceMeters: 61_476 });
    expect(rideHistoryLine(entry(new Date(2026, 10, 14, 0, 5).getTime()), 'mi', now)).toBe('Today · 1 h 42 min · 4 riders · 38.2 mi');
    expect(rideHistoryLine(entry(new Date(2026, 10, 13, 23, 55).getTime()), 'km', now)).toBe('Yesterday · 1 h 42 min · 4 riders · 61.5 km');
    expect(rideHistoryLine(entry(new Date(2026, 10, 7, 12).getTime()), 'mi', now)).toBe('Sat 7 Nov · 1 h 42 min · 4 riders · 38.2 mi');
  });
});


describe('guided ride recaps', () => {
  it('keeps the guided kind but no extra data, and does not duplicate a retry', () => {
    const endedAt = new Date(2026, 10, 14, 18, 0).getTime();
    const ride = { endedAt, durationMs: 120_000, riders: 1, distanceMeters: 1609.344, kind: 'guided' as const };
    const earlier = { ...ride, endedAt: endedAt - 1000, kind: 'guided_nearby' as const };
    const entry = parseRideHistory(JSON.stringify([{ ...ride, peers: ['x'], trace: [1] }, earlier]));
    expect(entry).toEqual([ride, earlier]);
    expect(withRideHistoryEntry(entry, earlier)).toEqual([ride, earlier]);
    expect(rideHistoryLine(ride, 'mi', endedAt)).toBe('Today · 2 min · Guided ride · 1.0 mi');
    expect(rideHistoryLine(earlier, 'mi', endedAt)).toBe('Today · 2 min · Guided ride with Nearby Voice · 1.0 mi');
  });
});

describe('private account ride summary contract', () => {
  const ride = { endedAt: 100_000, durationMs: 60_000, riders: 1, distanceMeters: null };
  it('accepts only canonical summary fields and preserves the ride type', () => {
    expect(accountRideSummary(ride)).toEqual(ride);
    expect(accountRideSummary({ ...ride, kind: 'guided' })).toEqual({ ...ride, kind: 'guided' });
    expect(accountRideSummary({ ...ride, kind: 'guided_nearby', distanceMeters: 0 })).toEqual({ ...ride, kind: 'guided_nearby', distanceMeters: 0 });
    expect(accountRideSummary({ ...ride, riders: 20, durationMs: 30 * 86_400_000, distanceMeters: 100_000_000 })).toEqual({ ...ride, riders: 20, durationMs: 30 * 86_400_000, distanceMeters: 100_000_000 });
  });
  it('rejects malformed or excessive data rather than accepting private extras', () => {
    for (const value of [
      null, [], 1, {}, { ...ride, route: [] }, { ...ride, peerId: 'other' },
      { ...ride, endedAt: 0 }, { ...ride, endedAt: 1.5 }, { ...ride, endedAt: '100000' },
      { ...ride, durationMs: 59_999 }, { ...ride, durationMs: 30 * 86_400_000 + 1 },
      { ...ride, durationMs: Infinity }, { ...ride, durationMs: '60000' },
      { ...ride, riders: 0 }, { ...ride, riders: 21 }, { ...ride, riders: 1.5 },
      { ...ride, riders: '1' }, { ...ride, distanceMeters: -1 },
      { ...ride, distanceMeters: Infinity }, { ...ride, distanceMeters: '0' },
      { ...ride, distanceMeters: 100_000_001 }, { ...ride, kind: 'unknown' },
    ]) expect(accountRideSummary(value)).toBe(null);
  });
  it('reconciles duplicates and older batches without losing the latest ten or ride type', () => {
    const now = ride.endedAt;
    const older = Array.from({ length: 10 }, (_, i) => ({ ...ride, endedAt: now + i }));
    const latest = Array.from({ length: 10 }, (_, i) => ({ ...ride, endedAt: now + 5 + i }));
    const expected = latest.slice().reverse();
    expect(mergeAccountRideHistory(older, latest, older)).toEqual(expected);
    expect(mergeAccountRideHistory(latest, older)).toEqual(expected);
    expect(mergeAccountRideHistory([{ ...ride, durationMs: 0 }], latest)).toEqual(expected);
    expect(mergeAccountRideHistory()).toEqual([]);
    const guided = { ...ride, kind: 'guided' as const };
    const nearby = { ...ride, kind: 'guided_nearby' as const };
    expect(mergeAccountRideHistory([guided, nearby, guided])).toEqual(mergeAccountRideHistory([nearby, guided]));
    expect(mergeAccountRideHistory([guided, nearby])).toHaveLength(2);
  });
});
