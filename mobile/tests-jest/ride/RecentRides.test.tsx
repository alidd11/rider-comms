import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
beforeEach(() => {
  jest.requireMock('expo-secure-store').__resetPrivateCacheFixture();
});
import * as React from 'react';
import { act, render, renderHook, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { rideHistoryStorageKey } from '@rider-comms/shared';
import { RecentRides } from '../../src/ride/RecentRides';
import { recordRideHistory, saveGuidedRideHistory, useRideHistory, useRideHistorySync, forgetRideHistory } from '../../src/ride/rideHistory';

let mockRiderId: string | null = 'me';
let mockUnit = 'mi';
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: mockRiderId }) }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ unitSystem: mockUnit }) }));

const HOUR = 3_600_000;
const originalAppState = AppState.currentState;

afterEach(() => {
  jest.useRealTimers();
  AppState.currentState = originalAppState;
});

beforeEach(async () => {
  // Midday, so "an hour ago" is still today whenever the suite runs (it
  // failed in CI just after midnight). Only the clock is faked.
  jest.useFakeTimers({
    now: new Date(2026, 10, 14, 12, 0),
    doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'nextTick', 'queueMicrotask'],
  });
  await AsyncStorage.clear();
  AppState.currentState = 'active';
  mockRiderId = 'me';
  riderPrivateCache.activate('me');
  mockUnit = 'mi';
});

test('shows nothing until a ride has finished, then the newest first', async () => {
  const view = await render(<RecentRides />);
  expect(view.queryByTestId('recent-rides')).toBeNull();

  await act(async () => {
    await recordRideHistory('me', { endedAt: Date.now() - HOUR, durationMs: HOUR, riders: 3, distanceMeters: 40_000 });
    await recordRideHistory('me', { endedAt: Date.now(), durationMs: 2 * HOUR, riders: 1, distanceMeters: null });
    // Another rider's ride on this phone isn't shown.
    await recordRideHistory('someone-else', { endedAt: Date.now(), durationMs: HOUR, riders: 2, distanceMeters: null });
  });
  expect(view.getByText('Recent rides')).toBeTruthy();
  const rows = view.getAllByTestId('recent-ride-row');
  expect(rows).toHaveLength(2);
  expect(within(rows[0]!).getByText('2 h')).toBeTruthy();
  expect(within(rows[0]!).getByText('Just you')).toBeTruthy();
  expect(within(rows[0]!).getByText('Distance not recorded')).toBeTruthy();
  expect(within(rows[1]!).getByText('1 h')).toBeTruthy();
  expect(within(rows[1]!).getByText('3 riders')).toBeTruthy();
  expect(within(rows[1]!).getByText('24.9 mi')).toBeTruthy();
});

test('reads saved rides in the rider\'s units, and none when signed out', async () => {
  await AsyncStorage.setItem(rideHistoryStorageKey('me'), JSON.stringify([
    { endedAt: Date.now(), durationMs: HOUR, riders: 2, distanceMeters: 40_000 },
  ]));
  mockUnit = 'km';
  const view = await render(<RecentRides />);
  expect(await view.findByText('40.0 km')).toBeTruthy();
  expect(view.getByText('2 riders')).toBeTruthy();
  expect(view.getByText('1 h')).toBeTruthy();

  mockRiderId = null;
  await view.rerender(<RecentRides />);
  expect(view.queryByTestId('recent-rides')).toBeNull();
});

test('a storage failure leaves the list empty and recording quiet', async () => {
  jest.spyOn(AsyncStorage, 'getItem')
    .mockRejectedValueOnce(new Error('disk')) // initial read
    .mockRejectedValueOnce(new Error('disk')); // recording read
  const view = await render(<RecentRides />);
  await act(async () => {
    await recordRideHistory('me', { endedAt: Date.now(), durationMs: HOUR, riders: 2, distanceMeters: null });
  });
  expect(view.queryByTestId('recent-rides')).toBeNull();
  jest.restoreAllMocks();
});


test('never exposes old-account history on the first render after a rider switch', async () => {
  const first = { endedAt: Date.now(), durationMs: HOUR, riders: 2, distanceMeters: null };
  const second = { ...first, riders: 4 };
  await AsyncStorage.setItem(rideHistoryStorageKey('first'), JSON.stringify([first]));
  await AsyncStorage.setItem(rideHistoryStorageKey('second'), JSON.stringify([second]));
  riderPrivateCache.activate('first');
  const rendered: number[][] = [];
  const view = await renderHook(({ riderId }: { riderId: string }) => {
    const history = useRideHistory(riderId);
    if (riderId === 'second') rendered.push(history.map(ride => ride.riders));
    return history;
  }, { initialProps: { riderId: 'first' } });
  await waitFor(() => expect(view.result.current).toEqual([first]));
  riderPrivateCache.activate('second');
  await view.rerender({ riderId: 'second' });
  expect(rendered[0]).toEqual([]);
  await waitFor(() => expect(view.result.current).toEqual([second]));
});

test('a slow initial read cannot replace a newer completed ride', async () => {
  let finishRead!: (value: string | null) => void;
  const delayed = new Promise<string | null>(resolve => { finishRead = resolve; });
  const read = jest.mocked(AsyncStorage.getItem).mockImplementationOnce(() => delayed);
  const view = await renderHook(() => useRideHistory('me'));
  const ride = { endedAt: Date.now(), durationMs: HOUR, riders: 3, distanceMeters: null };
  await waitFor(() => expect(read).toHaveBeenCalledWith(rideHistoryStorageKey('me')));
  await act(async () => { const recording = recordRideHistory('me', ride); finishRead(null); await recording; });
  await waitFor(() => expect(view.result.current).toEqual([ride]));
  expect(view.result.current).toEqual([ride]);
});


test('saving a guided ride is opt-in, cached locally and excludes route labels, points and peer identities', async () => {
  const arrival = { endedAt: Date.now(), seconds: 600, recordedDistance: 5000,
    label: 'home', route: [{ lat: 51.5, lon: 0 }], peers: ['another-rider'] };
  const view = await render(<RecentRides />);
  expect(view.queryByTestId('recent-rides')).toBeNull();
  await act(async () => {
    expect(await saveGuidedRideHistory('me', arrival, true)).toBe(true);
    expect(await saveGuidedRideHistory('me', arrival, true)).toBe(true); // a retry cannot double count
  });
  expect(view.getByText('Guided ride with Nearby Voice')).toBeTruthy();
  expect(view.getByText('10 min')).toBeTruthy();
  expect(view.getByText('3.1 mi')).toBeTruthy();
  expect(await AsyncStorage.getItem(rideHistoryStorageKey('me'))).toMatch(/^vault:1:/);
  const saved = await riderPrivateCache.read(riderPrivateCache.lease('me'), rideHistoryStorageKey('me'));
  expect(JSON.parse(saved!)).toEqual([{ endedAt: arrival.endedAt, durationMs: 600_000, distanceMeters: 5000, riders: 1, kind: 'guided_nearby' }]);
  expect(await AsyncStorage.getItem(rideHistoryStorageKey('someone-else'))).toBeNull();
});

test('declines invalid or accidental short recaps and does not turn a missing distance into zero', async () => {
  expect(await saveGuidedRideHistory('me', { endedAt: Date.now(), seconds: 20, recordedDistance: 200 }, false)).toBe(false);
  expect(await saveGuidedRideHistory('me', { endedAt: NaN, seconds: 200, recordedDistance: 200 }, false)).toBe(false);
  expect(await AsyncStorage.getItem(rideHistoryStorageKey('me'))).toBeNull();
  expect(await saveGuidedRideHistory('me', { endedAt: Date.now(), seconds: 600, recordedDistance: null }, false)).toBe(true);
  expect(JSON.parse((await riderPrivateCache.read(riderPrivateCache.lease('me'),rideHistoryStorageKey('me')))!)?.[0]?.distanceMeters).toBeNull();
});

test('two devices reconcile cached summaries without leaking another account or replacing a newer local save', async () => {
  const own = { endedAt: Date.now() - 1000, durationMs: HOUR, riders: 2, distanceMeters: null };
  const remote = { ...own, endedAt: Date.now() - 2000, riders: 1 };
  const newest = { ...own, endedAt: Date.now(), riders: 3 };
  await AsyncStorage.setItem(rideHistoryStorageKey('sync-one'), JSON.stringify([own]));
  await AsyncStorage.setItem(rideHistoryStorageKey('sync-other'), JSON.stringify([{ ...own, riders: 4 }]));
  let release!: (value: unknown) => void;
  const delayed = new Promise(resolve => { release = resolve; });
  const client = { syncRecentRides: jest.fn().mockReturnValueOnce(delayed).mockResolvedValue({ entries: [newest, own, remote] }) };
  riderPrivateCache.activate('sync-one');
  const view = await renderHook(() => {
    useRideHistorySync('sync-one', client);
    return useRideHistory('sync-one');
  });
  await waitFor(() => expect(client.syncRecentRides).toHaveBeenCalledWith([own], expect.anything()));
  await act(async () => { await recordRideHistory('sync-one', newest); });
  await act(async () => { release({ entries: [own, remote] }); });
  await waitFor(() => expect(view.result.current).toEqual([newest, own, remote]));
  expect(JSON.parse((await AsyncStorage.getItem(rideHistoryStorageKey('sync-other')))!)).toEqual([{ ...own, riders: 4 }]);
  await view.unmount();
});

test('a cancelled account sync cannot write history after logout or account deletion', async () => {
  const own = { endedAt: Date.now(), durationMs: HOUR, riders: 2, distanceMeters: null };
  let release!: (value: unknown) => void;
  const delayed = new Promise(resolve => { release = resolve; });
  const client = { syncRecentRides: jest.fn().mockReturnValue(delayed) };
  riderPrivateCache.activate('delete-sync');
  const view = await renderHook(() => useRideHistorySync('delete-sync', client));
  await waitFor(() => expect(client.syncRecentRides).toHaveBeenCalledTimes(1));
  await act(async () => { await forgetRideHistory('delete-sync'); });
  await act(async () => { release({ entries: [own] }); });
  expect(await AsyncStorage.getItem(rideHistoryStorageKey('delete-sync'))).toBeNull();
  expect(await recordRideHistory('delete-sync', own)).toBe(false);
  await view.unmount();
});

test('backgrounding aborts a pending sync, ignores its late result and foreground resumes encrypted history sync', async () => {
  const rider = 'me', lease = riderPrivateCache.lease(rider), key = rideHistoryStorageKey(rider);
  const initial = { endedAt: Date.now() - 4000, durationMs: HOUR, riders: 1, distanceMeters: 111 };
  const stale = { ...initial, endedAt: Date.now() - 2000, distanceMeters: 222 };
  const fresh = { ...initial, endedAt: Date.now(), distanceMeters: 333 };
  await riderPrivateCache.write(lease, key, JSON.stringify([initial]));
  let changed!: Parameters<typeof AppState.addEventListener>[1];
  const remove = jest.fn();
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    changed = handler;
    return { remove };
  });
  let release!: (value: unknown) => void;
  const delayed = new Promise(resolve => { release = resolve; });
  const client = { syncRecentRides: jest.fn().mockReturnValueOnce(delayed).mockResolvedValue({ entries: [fresh] }) };
  try {
    const view = await renderHook(() => {
      useRideHistorySync(rider, client);
      return useRideHistory(rider);
    });
    await waitFor(() => expect(client.syncRecentRides).toHaveBeenCalledTimes(1));
    const signal = client.syncRecentRides.mock.calls[0]![1] as AbortSignal;
    await act(async () => { changed('background'); release({ entries: [stale] }); });
    expect(signal.aborted).toBe(true);
    expect(await riderPrivateCache.read(lease, key)).toBe(JSON.stringify([initial]));
    await act(async () => { changed('active'); });
    await waitFor(() => expect(view.result.current).toEqual([fresh, initial]));
    expect(client.syncRecentRides).toHaveBeenCalledTimes(2);
    expect(await AsyncStorage.getItem(key)).toMatch(/^vault:1:/);
    await view.unmount();
    expect(remove).toHaveBeenCalled();
  } finally { listener.mockRestore(); }
});

test('offline cache immediately suppresses exact duplicates but retains same-day distinct rides', async () => {
  const first = { endedAt: Date.now() - HOUR, durationMs: 240_000, riders: 2, distanceMeters: null };
  const second = { ...first, endedAt: Date.now() - 2 * HOUR };
  await AsyncStorage.setItem(rideHistoryStorageKey('me'), JSON.stringify([first, { ...first }, second]));
  const view = await renderHook(() => useRideHistory('me'));
  await waitFor(() => expect(view.result.current).toEqual([first, second]));
  // Reading a legacy cache should not destructively edit the saved data.
  expect(JSON.parse((await riderPrivateCache.read(riderPrivateCache.lease('me'), rideHistoryStorageKey('me')))!)?.length).toBe(3);
});

test('same-day distinct rides have visible finish times while exact duplicates appear once', async () => {
  const first = { endedAt: Date.now() - HOUR, durationMs: 240_000, riders: 2, distanceMeters: null };
  const second = { ...first, endedAt: Date.now() - 2 * HOUR };
  await AsyncStorage.setItem(rideHistoryStorageKey('me'), JSON.stringify([first, { ...first }, second]));
  const view = await render(<RecentRides />);
  await waitFor(() => expect(view.getAllByTestId('recent-ride-row')).toHaveLength(2));
  const times = view.getAllByTestId('recent-ride-finish-time').map(row => row.props.children);
  expect(times).toEqual([first, second].map(ride => new Date(ride.endedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })));
  expect(times[0]).not.toBe(times[1]);
  expect(view.getByText('Latest 10')).toBeTruthy();
});
