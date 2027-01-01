import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
beforeEach(() => { jest.requireMock('expo-secure-store').__resetPrivateCacheFixture(); });
import * as React from 'react';
import { Alert, AppState, Platform, type AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { parseRideHistory, rideHistoryStorageKey } from '@rider-comms/shared';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import type { RiderCommsClient, RideResponse } from '../../src/api/client';
import { RideProvider, useRide } from '../../src/ride/RideContext';

const RIDER_ID = 'me';

const mockRequestForegroundPermissionsAsync = jest.fn();
const mockGetForegroundPermissionsAsync = jest.fn();
const mockGetCurrentPositionAsync = jest.fn();

const mockPowerState = jest.fn(async (): Promise<{ batteryLevel: number; batteryState: number }> => ({ batteryLevel: 0.8, batteryState: 1 }));
jest.mock('expo-battery', () => ({
  BatteryState: { UNKNOWN: 0, UNPLUGGED: 1, CHARGING: 2, FULL: 3 },
  getPowerStateAsync: () => mockPowerState(),
}));

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: (...args: unknown[]) => mockRequestForegroundPermissionsAsync(...args),
  getForegroundPermissionsAsync: (...args: unknown[]) => mockGetForegroundPermissionsAsync(...args),
  getCurrentPositionAsync: (...args: unknown[]) => mockGetCurrentPositionAsync(...args),
  Accuracy: { Balanced: 3 },
}));

let mockAuthValue: { riderId: string; client: Partial<RiderCommsClient> } | null = null;

jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => mockAuthValue,
}));

let mockUnitSystem: 'mi' | 'km' = 'mi';
jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({ unitSystem: mockUnitSystem }),
}));

function setAuthClient(client: Partial<RiderCommsClient>): void {
  mockAuthValue = { riderId: RIDER_ID, client };
}

function fakeRide(overrides: Partial<RideResponse> = {}): RideResponse {
  return {
    rideId: 'ride-1',
    createdBy: RIDER_ID,
    createdAt: 0,
    memberIds: [RIDER_ID],
    shareRideLocation: false,
    code: 'ABC123',
    ...overrides,
  };
}

async function renderRide(client: Partial<RiderCommsClient>) {
  setAuthClient(client);
  return renderHook(() => useRide(), {
    wrapper: ({ children }) => <RideProvider>{children}</RideProvider>,
  });
}

beforeEach(async () => {
  await AsyncStorage.clear();
  riderPrivateCache.activate(RIDER_ID);
  jest.useFakeTimers();
  mockUnitSystem = 'mi';
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  AppState.currentState = 'active';
  mockRequestForegroundPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  mockGetForegroundPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  mockGetCurrentPositionAsync.mockReset().mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.1 } });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('restores an active ride from the server on mount', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ memberIds: [RIDER_ID, 'friend'] }) })),
  };
  const { result } = await renderRide(client);

  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  expect(result.current.roster).toEqual([RIDER_ID, 'friend']);
  expect(result.current.activeRide?.isHost).toBe(true);
});

test('restores to no active ride when the server reports none', async () => {
  const client = { getCurrentRide: jest.fn(async () => ({ ride: null })) };
  const { result } = await renderRide(client);

  await waitFor(() => expect(client.getCurrentRide).toHaveBeenCalled());
  expect(result.current.activeRide).toBeNull();
  expect(result.current.roster).toEqual([]);
});

test('retries the restore after a transient failure', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => { throw new Error('network down'); }),
  };
  await renderRide(client);

  await waitFor(() => expect(client.getCurrentRide).toHaveBeenCalledTimes(1));

  await act(async () => {
    jest.advanceTimersByTime(10_000);
  });
  await waitFor(() => expect(client.getCurrentRide).toHaveBeenCalledTimes(2));
});

test('startRide sets local state immediately as host, with roster of just the rider', async () => {
  const client = { getCurrentRide: jest.fn(async () => ({ ride: null })) };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide).toBeNull());

  await act(async () => {
    await result.current.startRide({ rideId: 'new-ride', isHost: true, code: 'XYZ789' });
  });

  expect(result.current.activeRide).toEqual({ rideId: 'new-ride', isHost: true, code: 'XYZ789', shareRideLocation: false });
  expect(result.current.roster).toEqual([RIDER_ID]);
});

test('startRide requests location sharing when asked to', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: null })),
    setRideLocationSharing: jest.fn(async () => ({ enabled: true })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide).toBeNull());

  await act(async () => {
    await result.current.startRide({ rideId: 'new-ride', isHost: true }, true);
  });

  expect(mockRequestForegroundPermissionsAsync).toHaveBeenCalled();
  expect(client.setRideLocationSharing).toHaveBeenCalledWith('new-ride', true);
  expect(result.current.shareRideLocation).toBe(true);
});

test('setRideLocationSharing refuses to enable sharing without location permission', async () => {
  mockRequestForegroundPermissionsAsync.mockResolvedValue({ granted: false });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    setRideLocationSharing: jest.fn(),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));

  let enabled: boolean | undefined;
  await act(async () => {
    enabled = await result.current.setRideLocationSharing(true);
  });

  expect(enabled).toBe(false);
  expect(client.setRideLocationSharing).not.toHaveBeenCalled();
});

test('leaveRide ends the ride as host and clears local state', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    endRide: jest.fn(async () => ({})),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));

  await act(async () => {
    await result.current.leaveRide();
  });

  expect(client.endRide).toHaveBeenCalledWith('ride-1');
  expect(result.current.activeRide).toBeNull();
});

test('leaveRide leaves (rather than ends) the ride as a non-host member', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ createdBy: 'someone-else' }) })),
    leaveRide: jest.fn(async () => ({})),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));

  await act(async () => {
    await result.current.leaveRide();
  });

  expect(client.leaveRide).toHaveBeenCalledWith('ride-1');
  expect(result.current.activeRide).toBeNull();
});

test('leaveRide keeps local state when the server call fails and shares a pending retry', async () => {
  let resolveEnd!: (value: Record<string, never>) => void;
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    endRide: jest.fn<Promise<Record<string, never>>, [string]>()
      .mockRejectedValueOnce(new Error('network down'))
      .mockImplementationOnce(() => new Promise(resolve => { resolveEnd = resolve; })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));

  await act(async () => { expect(await result.current.leaveRide()).toBe(false); });
  expect(result.current.activeRide?.rideId).toBe('ride-1');
  expect(Alert.alert).not.toHaveBeenCalled();

  await act(async () => {
    const first = result.current.leaveRide();
    const second = result.current.leaveRide();
    expect(client.endRide).toHaveBeenCalledTimes(2);
    resolveEnd({});
    expect(await Promise.all([first, second])).toEqual([true, true]);
  });
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(result.current.activeRide).toBeNull();
});

test('a late successful end does not clear or summarise a replacement ride', async () => {
  let resolveEnd!: (value: Record<string, never>) => void;
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    endRide: jest.fn<Promise<Record<string, never>>, [string]>()
      .mockImplementationOnce(() => new Promise(resolve => { resolveEnd = resolve; })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  let ending!: Promise<boolean>;
  await act(async () => { ending = result.current.leaveRide(); });
  await act(async () => { await result.current.startRide({ rideId: 'ride-2', isHost: false }); });
  await act(async () => {
    resolveEnd({});
    expect(await ending).toBe(true);
  });
  expect(result.current.activeRide?.rideId).toBe('ride-2');
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('removeRider is a no-op for a non-host or when removing yourself', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ createdBy: 'someone-else', memberIds: [RIDER_ID, 'friend'] }) })),
    removeRideMember: jest.fn(),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.roster).toEqual([RIDER_ID, 'friend']));

  await act(async () => {
    await result.current.removeRider('friend');
  });

  expect(client.removeRideMember).not.toHaveBeenCalled();
});

test('removeRider drops a member from the roster and their last-known location', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ memberIds: [RIDER_ID, 'friend'] }) })),
    removeRideMember: jest.fn(async () => fakeRide({ memberIds: [RIDER_ID] })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.roster).toEqual([RIDER_ID, 'friend']));

  await act(async () => {
    await result.current.removeRider('friend');
  });

  expect(client.removeRideMember).toHaveBeenCalledWith('ride-1', 'friend');
  expect(result.current.roster).toEqual([RIDER_ID]);
});

test('polls the ride and clears local state when the server says it is gone', async () => {
  let call = 0;
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    getRide: jest.fn(async () => {
      call += 1;
      if (call === 2) throw new ApiError(404, { error: 'not_found' });
      return fakeRide();
    }),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  await waitFor(() => expect(client.getRide).toHaveBeenCalledTimes(1));

  await act(async () => {
    jest.advanceTimersByTime(10_000);
  });

  await waitFor(() => expect(result.current.activeRide).toBeNull());
});

test('ticks a location update to the server while ride location sharing is on', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    updateRideLocation: jest.fn(async () => ({
      locations: [{ riderId: RIDER_ID, lat: 51.5, lon: -0.1, updatedAt: Date.now() }],
    })),
  };
  const { result } = await renderRide(client);

  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledWith('ride-1', 51.5, -0.1, false));
  await waitFor(() => expect(result.current.rideLocations).toHaveLength(1));
});

test.each([
  ['nearly flat and unplugged', { batteryLevel: 0.12, batteryState: 1 }, true],
  ['nearly flat but charging', { batteryLevel: 0.12, batteryState: 2 }, false],
  ['full', { batteryLevel: 1, batteryState: 3 }, false],
  ['unreadable', null, false],
])('tells the group when this phone\'s battery is low: %s', async (_name, power, low) => {
  if (power) mockPowerState.mockResolvedValueOnce(power);
  else mockPowerState.mockRejectedValueOnce(new Error('unavailable'));
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    updateRideLocation: jest.fn(async () => ({ locations: [] })),
  };
  await renderRide(client);
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledWith('ride-1', 51.5, -0.1, low));
});

test('flags group positions as unreachable after repeated network failures, and clears on recovery', async () => {
  let failing = true;
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    getRide: jest.fn(async () => fakeRide({ shareRideLocation: true })),
    updateRideLocation: jest.fn(async () => {
      if (failing) throw new TypeError('Network request failed');
      return { locations: [{ riderId: RIDER_ID, lat: 51.5, lon: -0.1, updatedAt: Date.now() }] };
    }),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(1));
  expect(result.current.rideLocationsUnreachable).toBe(false);

  for (let tick = 2; tick <= 3; tick += 1) {
    await act(async () => { jest.advanceTimersByTime(10_000); });
    await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(tick));
  }
  await waitFor(() => expect(result.current.rideLocationsUnreachable).toBe(true));

  failing = false;
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await waitFor(() => expect(result.current.rideLocationsUnreachable).toBe(false));
  expect(result.current.rideLocations).toHaveLength(1);
});

test('sends one group position at a time when the signal is too slow to keep up', async () => {
  let finish: (value: { locations: never[] }) => void = () => {};
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    getRide: jest.fn(async () => fakeRide({ shareRideLocation: true })),
    updateRideLocation: jest.fn(() => new Promise<{ locations: never[] }>((resolve) => { finish = resolve; })),
  };
  await renderRide(client);
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(1));
  // Two more ticks come round while the first update is still out.
  await act(async () => { jest.advanceTimersByTime(20_000); });
  expect(client.updateRideLocation).toHaveBeenCalledTimes(1);
  await act(async () => { finish({ locations: [] }); });
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(2));
});

test('doesn’t treat a 4xx answer as the backend being unreachable', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    getRide: jest.fn(async () => fakeRide({ shareRideLocation: true })),
    updateRideLocation: jest.fn(async () => { throw new ApiError(403, { error: 'location_sharing_disabled' }); }),
    getRideLocations: jest.fn(async () => ({ locations: [] })),
  };
  const { result } = await renderRide(client);
  for (let tick = 1; tick <= 4; tick += 1) {
    await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(tick));
    await act(async () => { jest.advanceTimersByTime(10_000); });
  }
  expect(result.current.rideLocationsUnreachable).toBe(false);
});

function captureAppState() {
  const listeners: Array<(state: AppStateStatus) => void> = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener);
    return { remove: jest.fn() } as never;
  });
  return (state: AppStateStatus) => {
    AppState.currentState = state;
    listeners.forEach((listener) => listener(state));
  };
}

test('returning to the app retries a failed restore straight away', async () => {
  const emit = captureAppState();
  const client = {
    getCurrentRide: jest.fn()
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValue({ ride: fakeRide() }),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(client.getCurrentRide).toHaveBeenCalledTimes(1));

  await act(async () => { emit('background'); emit('active'); });
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  expect(client.getCurrentRide).toHaveBeenCalledTimes(2);
});

test('refreshes the ride and its locations when the app returns to the foreground', async () => {
  const emit = captureAppState();
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    getRide: jest.fn(async () => fakeRide({ shareRideLocation: true })),
    updateRideLocation: jest.fn(async () => ({ locations: [] })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalled());
  const rideCalls = client.getRide.mock.calls.length;
  const locationCalls = client.updateRideLocation.mock.calls.length;

  await act(async () => { emit('active'); });
  await waitFor(() => expect(client.getRide.mock.calls.length).toBeGreaterThan(rideCalls));
  await waitFor(() => expect(client.updateRideLocation.mock.calls.length).toBeGreaterThan(locationCalls));
});

test('a delayed older roster reply cannot re-enable sharing after a newer reply turned it off', async () => {
  const emit = captureAppState();
  const shared = fakeRide({ shareRideLocation: true, memberIds: [RIDER_ID, 'old-member'] });
  const stopped = fakeRide({ shareRideLocation: false, memberIds: [RIDER_ID] });
  let releaseOlder!: (reply: RideResponse) => void;
  const getRide = jest.fn<Promise<RideResponse>, [string]>()
    .mockImplementationOnce(() => new Promise(resolve => { releaseOlder = resolve; }))
    .mockResolvedValue(stopped);
  const updateRideLocation = jest.fn(async () => ({ locations: [] }));
  const { result } = await renderRide({ getRide, getCurrentRide: async () => ({ ride: shared }), updateRideLocation });
  await waitFor(() => expect(getRide).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(updateRideLocation).toHaveBeenCalled());

  await act(async () => { emit('active'); });
  await waitFor(() => expect(result.current.shareRideLocation).toBe(false));
  expect(result.current.roster).toEqual([RIDER_ID]);
  const locationCalls = updateRideLocation.mock.calls.length;

  await act(async () => { releaseOlder(shared); });
  expect(result.current.shareRideLocation).toBe(false);
  expect(result.current.roster).toEqual([RIDER_ID]);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(updateRideLocation).toHaveBeenCalledTimes(locationCalls);
});

test('setRideLocationSharing reports a server failure', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    setRideLocationSharing: jest.fn(async () => { throw new Error('offline'); }),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  let ok = true;
  await act(async () => { ok = await result.current.setRideLocationSharing(false); });
  expect(ok).toBe(false);
});

test('the host sets and clears the regroup point; members and failures change nothing', async () => {
  const regroup = { lat: 51.6, lon: -0.2, label: 'Esso, A1', setAt: 5 };
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    getRide: jest.fn(async () => fakeRide()),
    setRideRegroup: jest.fn(async () => ({ regroup })),
    clearRideRegroup: jest.fn(async () => ({ regroup: null })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.isHost).toBe(true));

  await act(async () => {
    expect(await result.current.setRegroupPoint({ lat: 51.6, lon: -0.2, label: 'Esso, A1' })).toBe(true);
  });
  expect(client.setRideRegroup).toHaveBeenCalledWith('ride-1', { lat: 51.6, lon: -0.2, label: 'Esso, A1' });
  expect(result.current.activeRide?.regroup).toEqual(regroup);

  client.clearRideRegroup.mockRejectedValueOnce(new ApiError(0, { error: 'network_error' }));
  await act(async () => {
    expect(await result.current.setRegroupPoint(null)).toBe(false);
  });
  expect(result.current.activeRide?.regroup).toEqual(regroup);

  await act(async () => {
    expect(await result.current.setRegroupPoint(null)).toBe(true);
  });
  expect(result.current.activeRide?.regroup).toBeNull();
});

test('a member cannot set the regroup point, and sees the host’s from the server', async () => {
  const regroup = { lat: 51.6, lon: -0.2, label: '', setAt: 5 };
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ createdBy: 'host', regroup }) })),
    getRide: jest.fn(async () => fakeRide({ createdBy: 'host', regroup })),
    setRideRegroup: jest.fn(),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.regroup).toEqual(regroup));
  await act(async () => {
    expect(await result.current.setRegroupPoint({ lat: 1, lon: 2, label: 'x' })).toBe(false);
  });
  expect(client.setRideRegroup).not.toHaveBeenCalled();
});

test('ending a ride shows how long it lasted, how many rode and how far this rider went', async () => {
  mockUnitSystem = 'km';
  const startedAt = Date.now() - 42 * 60_000;
  let fix = 0;
  mockGetCurrentPositionAsync.mockImplementation(async () => {
    fix += 1;
    return { coords: { latitude: 51.5 + fix * 0.01, longitude: -0.1, accuracy: 10 } };
  });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ createdAt: startedAt, shareRideLocation: true, memberIds: [RIDER_ID, 'sam', 'jo'] }) })),
    getRide: jest.fn(async () => fakeRide({ createdAt: startedAt, shareRideLocation: true, memberIds: [RIDER_ID, 'sam', 'jo'] })),
    updateRideLocation: jest.fn(async () => ({ locations: [] })),
    endRide: jest.fn(async () => ({})),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(1));
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(2));

  await act(async () => { await result.current.leaveRide(); });
  expect(Alert.alert).toHaveBeenCalledWith('Ride over', expect.stringMatching(/^4[23] min · 3 riders · 1\.1 km$/));
  // Kept for "Recent rides".
  await waitFor(async () => expect(parseRideHistory(await riderPrivateCache.read(riderPrivateCache.lease(RIDER_ID),rideHistoryStorageKey(RIDER_ID)))).toEqual([
    expect.objectContaining({ riders: 3, distanceMeters: expect.any(Number) }),
  ]));
});

test('a member whose ride ends hears it, without a distance when they never shared', async () => {
  let call = 0;
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ createdBy: 'host', memberIds: [RIDER_ID, 'host'] }) })),
    getRide: jest.fn(async () => {
      call += 1;
      if (call === 2) throw new ApiError(404, { error: 'not_found' });
      return fakeRide({ createdBy: 'host', memberIds: [RIDER_ID, 'host'] });
    }),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  await waitFor(() => expect(client.getRide).toHaveBeenCalledTimes(1));
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await waitFor(() => expect(result.current.activeRide).toBeNull());
  expect(Alert.alert).toHaveBeenCalledWith('Your ride has ended', expect.stringMatching(/ · 2 riders$/));
});

test.each([403, 404])('keeps group membership through a network failure and records one recap on confirmed end (%i)', async (status) => {
  const key = rideHistoryStorageKey(RIDER_ID);
  await AsyncStorage.removeItem(key);
  const memberIds = [RIDER_ID, 'host'];
  const ride = fakeRide({ createdBy: 'host', memberIds, createdAt: Date.now() - 10 * 60_000 });
  let confirmEnd!: (reason: Error) => void;
  let releaseDelayedRoster!: (value: RideResponse) => void;
  const getRide = jest.fn<Promise<RideResponse>, [string]>()
    .mockRejectedValueOnce(new Error('connection dropped'))
    .mockResolvedValueOnce(ride)
    .mockImplementationOnce(() => new Promise(resolve => { releaseDelayedRoster = resolve; }))
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { confirmEnd = reject; }));
  const { result } = await renderRide({ getRide, getCurrentRide: async () => ({ ride }) });
  await waitFor(() => expect(getRide).toHaveBeenCalledTimes(1));
  expect(result.current.activeRide?.rideId).toBe(ride.rideId);
  expect(result.current.roster).toEqual(memberIds);
  expect(Alert.alert).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(getRide).toHaveBeenCalledTimes(2);
  expect(result.current.roster).toEqual(memberIds);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(getRide).toHaveBeenCalledTimes(3);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(getRide).toHaveBeenCalledTimes(4);
  await act(async () => {
    // Both network replies settle before React commits the end of the ride.
    confirmEnd(new ApiError(status, { error: 'not_found' }));
    releaseDelayedRoster(ride);
  });
  expect(result.current.activeRide).toBeNull();
  expect(result.current.roster).toEqual([]);
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  await waitFor(async () => expect(parseRideHistory(await riderPrivateCache.read(riderPrivateCache.lease(RIDER_ID),key))).toEqual([
    expect.objectContaining({ riders: 2, distanceMeters: null }),
  ]));
});

test('guest voice opt-in survives roster refresh but never carries to a new or restored membership', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ createdBy: 'host' }) })),
    getRide: jest.fn(async (rideId: string) => fakeRide({ rideId, createdBy: 'host' })),
  };
  const { result, unmount } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  expect(result.current.activeRide?.guestVoiceEnabled).toBeUndefined();
  await act(async () => result.current.enableGuestRideVoice('some-other-ride'));
  expect(result.current.activeRide?.guestVoiceEnabled).toBeUndefined();

  await act(async () => result.current.enableGuestRideVoice('ride-1'));
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(result.current.activeRide?.guestVoiceEnabled).toBe(true);

  await act(async () => result.current.startRide({ rideId: 'ride-two', isHost: false }));
  await act(async () => result.current.enableGuestRideVoice('ride-1'));
  expect(result.current.activeRide?.rideId).toBe('ride-two');
  expect(result.current.activeRide?.guestVoiceEnabled).toBeUndefined();

  await unmount();
  const restored = await renderRide(client);
  await waitFor(() => expect(restored.result.current.activeRide?.rideId).toBe('ride-1'));
  expect(restored.result.current.activeRide?.guestVoiceEnabled).toBeUndefined();
});

test('a delayed rider removal cannot overwrite the roster of a replacement ride', async () => {
  let finishRemoving!: (value: ReturnType<typeof fakeRide>) => void;
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ memberIds: [RIDER_ID, 'old-member'] }) })),
    removeRideMember: jest.fn(() => new Promise<ReturnType<typeof fakeRide>>((resolve) => { finishRemoving = resolve; })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.roster).toEqual([RIDER_ID, 'old-member']));
  const removing = result.current.removeRider('old-member');
  await act(async () => { await result.current.startRide({ rideId: 'ride-2', isHost: false }); });
  await act(async () => {
    finishRemoving(fakeRide({ memberIds: [RIDER_ID, 'another-old-member'] }));
    await removing;
  });
  expect(result.current.activeRide?.rideId).toBe('ride-2');
  expect(result.current.roster).toEqual([RIDER_ID]);
});

test.each(['sharing off', 'replacement ride', 'background'] as const)('a prepared location update is discarded after %s', async (transition) => {
  let finishBattery!: (value: { batteryLevel: number; batteryState: number }) => void;
  let batteryStarted!: () => void;
  const readingBattery = new Promise<void>((resolve) => { batteryStarted = resolve; });
  mockPowerState.mockImplementationOnce(() => {
    batteryStarted();
    return new Promise((resolve) => { finishBattery = resolve; });
  });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
    updateRideLocation: jest.fn(async () => ({ locations: [] })),
    setRideLocationSharing: jest.fn(async () => ({ enabled: false })),
  };
  const { result } = await renderRide(client);
  await act(async () => { await readingBattery; });
  if (transition === 'sharing off') {
    await act(async () => { expect(await result.current.setRideLocationSharing(false)).toBe(true); });
  } else if (transition === 'replacement ride') {
    await act(async () => { await result.current.startRide({ rideId: 'ride-2', isHost: false }); });
  } else {
    AppState.currentState = 'background';
  }
  await act(async () => { finishBattery({ batteryLevel: 0.8, batteryState: 1 }); });
  expect(client.updateRideLocation).not.toHaveBeenCalled();
});

test('identical foreground poll responses preserve ride, roster and location references', async () => {
  const emit = captureAppState();
  let ride = fakeRide({ shareRideLocation: true, memberIds: [RIDER_ID, 'friend'],
    regroup: { lat: 51.5, lon: -0.1, label: 'Meet', setAt: 1 } });
  let location = { riderId: 'friend', lat: 51.6, lon: -0.1, updatedAt: Date.now(), batteryLow: false };
  const getRide = jest.fn(async () => ({ ...ride, memberIds: [...ride.memberIds], regroup: ride.regroup && { ...ride.regroup } }));
  const updateRideLocation = jest.fn(async () => ({ locations: [{ ...location }] }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide, updateRideLocation });
  await waitFor(() => expect(result.current.rideLocations).toHaveLength(1));
  const before = result.current;
  const rideCalls = getRide.mock.calls.length;
  const locationCalls = updateRideLocation.mock.calls.length;
  await act(async () => { emit('active'); });
  expect(getRide).toHaveBeenCalledTimes(rideCalls + 1);
  expect(updateRideLocation).toHaveBeenCalledTimes(locationCalls + 1);
  expect(result.current.activeRide).toBe(before.activeRide);
  expect(result.current.roster).toBe(before.roster);
  expect(result.current.rideLocations).toBe(before.rideLocations);

  ride = { ...ride, memberIds: ['friend', RIDER_ID], regroup: { lat: 51.5, lon: -0.1, label: 'Meet again', setAt: 2 } };
  location = { ...location, updatedAt: location.updatedAt + 1, batteryLow: true };
  await act(async () => { emit('active'); });
  expect(result.current.roster).toEqual(['friend', RIDER_ID]);
  expect(result.current.activeRide?.regroup?.label).toBe('Meet again');
  expect(result.current.rideLocations).toEqual([location]);
});

test('a denied optional join choice keeps membership without sending location', async () => {
  mockRequestForegroundPermissionsAsync.mockResolvedValue({ granted: false });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: null })),
    setRideLocationSharing: jest.fn(),
    updateRideLocation: jest.fn(),
  };
  const { result } = await renderRide(client);
  await act(async () => {
    expect(await result.current.startRide({ rideId: 'guest', isHost: false }, true)).toBe(false);
  });
  expect(result.current.activeRide).toMatchObject({ rideId: 'guest', shareRideLocation: false });
  expect(client.setRideLocationSharing).not.toHaveBeenCalled();
  expect(client.updateRideLocation).not.toHaveBeenCalled();
});

test('iPhone stops the prepared location while the server is still handling opt-out', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    let finishBattery!: (value: { batteryLevel: number; batteryState: number }) => void;
    let finishOptOut!: (value: { enabled: boolean }) => void;
    mockPowerState.mockImplementationOnce(() => new Promise(resolve => { finishBattery = resolve; }));
    const client = {
      getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
      updateRideLocation: jest.fn(async () => ({ locations: [] })),
      setRideLocationSharing: jest.fn(() => new Promise<{ enabled: boolean }>(resolve => { finishOptOut = resolve; })),
    };
    const { result } = await renderRide(client);
    await waitFor(() => expect(finishBattery).toBeDefined());
    let stopping!: Promise<boolean>;
    await act(async () => { stopping = result.current.setRideLocationSharing(false); });
    await act(async () => { finishBattery({ batteryLevel: 0.8, batteryState: 1 }); });
    expect(client.updateRideLocation).not.toHaveBeenCalled();
    await act(async () => { finishOptOut({ enabled: false }); expect(await stopping).toBe(true); });
    expect(result.current.shareRideLocation).toBe(false);
  } finally {
    platform.restore();
  }
});

test('a permission grant from the previous account cannot enable ride sharing', async () => {
  let grant!: (value: { granted: boolean }) => void;
  mockRequestForegroundPermissionsAsync.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
  const oldClient = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    setRideLocationSharing: jest.fn(async () => ({ enabled: true })),
  };
  const { result, rerender } = await renderRide(oldClient);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  let enabling!: Promise<boolean>;
  await act(async () => { enabling = result.current.setRideLocationSharing(true); });
  mockAuthValue = { riderId: 'other', client: { getCurrentRide: jest.fn(async () => ({ ride: null })) } };
  await rerender(undefined);
  await act(async () => { grant({ granted: true }); expect(await enabling).toBe(false); });
  expect(oldClient.setRideLocationSharing).not.toHaveBeenCalled();
  expect(result.current.activeRide).toBeNull();
});

test.each(['sharing off', 'permission denied', 'no fix'] as const)(
  'iPhone shows authorized peer markers with %s', async (state) => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    if (state === 'permission denied') mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false });
    if (state === 'no fix') mockGetCurrentPositionAsync.mockRejectedValueOnce(new Error('fix unavailable'));
    const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
    const ride = fakeRide({ shareRideLocation: state !== 'sharing off', memberIds: [RIDER_ID, peer.riderId] });
    const client = {
      getCurrentRide: jest.fn(async () => ({ ride })),
      getRide: jest.fn(async () => ride),
      getRideLocations: jest.fn(async () => ({ locations: [peer] })),
      updateRideLocation: jest.fn(async () => ({ locations: [] })),
    };
    const { result } = await renderRide(client);
    await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
    expect(client.getRideLocations).toHaveBeenCalledTimes(1);
    expect(client.getRideLocations).toHaveBeenCalledWith('ride-1');
    expect(mockRequestForegroundPermissionsAsync).not.toHaveBeenCalled();
    if (state !== 'no fix') expect(mockGetCurrentPositionAsync).not.toHaveBeenCalled();
    expect(client.updateRideLocation).not.toHaveBeenCalled();
  },
);

test('iPhone publishes an available opted-in fix with no duplicate peer request', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  const ride = fakeRide({ shareRideLocation: true, memberIds: [RIDER_ID, peer.riderId] });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride })),
    getRide: jest.fn(async () => ride),
    getRideLocations: jest.fn(async () => ({ locations: [] })),
    updateRideLocation: jest.fn(async () => ({ locations: [peer] })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
  expect(client.updateRideLocation).toHaveBeenCalledTimes(1);
  expect(client.getRideLocations).not.toHaveBeenCalled();
});

test('iPhone reads peers while opted-in GPS is still pending without starting another GPS read', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let gpsStarted!: () => void;
  let finishFix!: (value: { coords: { latitude: number; longitude: number } }) => void;
  const readingGps = new Promise<void>((resolve) => { gpsStarted = resolve; });
  mockGetCurrentPositionAsync.mockImplementationOnce(() => {
    gpsStarted();
    return new Promise(resolve => { finishFix = resolve; });
  });
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  const ride = fakeRide({ shareRideLocation: true, memberIds: [RIDER_ID, peer.riderId] });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride })),
    getRide: jest.fn(async () => ride),
    getRideLocations: jest.fn(async () => ({ locations: [peer] })),
    updateRideLocation: jest.fn(async () => ({ locations: [peer] })),
  };
  const { result } = await renderRide(client);
  await act(async () => { await readingGps; });
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(result.current.rideLocations).toEqual([peer]);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(mockGetCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(client.updateRideLocation).not.toHaveBeenCalled();
  await act(async () => { finishFix({ coords: { latitude: 51.5, longitude: -0.1 } }); });
  await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(1));
  expect(client.getRideLocations).toHaveBeenCalledTimes(1);
});

test('iPhone clears private peer markers on background and ignores the interrupted reply', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const emit = captureAppState();
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  let finishRead!: (value: { locations: typeof peer[] }) => void;
  const ride = fakeRide({ memberIds: [RIDER_ID, peer.riderId] });
  const getRideLocations = jest.fn(async (): Promise<{ locations: typeof peer[] }> => ({ locations: [] }))
    .mockResolvedValueOnce({ locations: [peer] })
    .mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve; }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide: async () => ride, getRideLocations });
  await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(finishRead).toBeDefined();
  await act(async () => { emit('active'); });
  expect(getRideLocations).toHaveBeenCalledTimes(2);
  await act(async () => { emit('background'); finishRead({ locations: [peer] }); });
  expect(result.current.rideLocations).toEqual([]);
  await act(async () => { jest.advanceTimersByTime(20_000); });
  expect(getRideLocations).toHaveBeenCalledTimes(2);
  await act(async () => { emit('active'); });
  expect(getRideLocations).toHaveBeenCalledTimes(3);
  expect(result.current.rideLocations).toEqual([]);
});

test('iPhone removes peers absent from the authorized snapshot and clears markers on ride access loss', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const emit = captureAppState();
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  const ride = fakeRide({ memberIds: [RIDER_ID, peer.riderId] });
  const getRideLocations = jest.fn(async (): Promise<{ locations: typeof peer[] }> => ({ locations: [peer] }))
    .mockResolvedValueOnce({ locations: [peer] })
    .mockResolvedValueOnce({ locations: [] })
    .mockResolvedValueOnce({ locations: [peer] })
    .mockRejectedValueOnce(new ApiError(403, { error: 'not_member' }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide: async () => ride, getRideLocations });
  await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toEqual([]);
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toEqual([peer]);
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toEqual([]);
});

test('iPhone discards a pending snapshot when the viewer leaves and joins another ride', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const peer = { riderId: 'old-peer', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  const nextPeer = { ...peer, riderId: 'new-peer' };
  let finishRead!: (value: { locations: typeof peer[] }) => void;
  const ride = fakeRide({ createdBy: peer.riderId });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride })),
    getRide: jest.fn(async (rideId: string) => fakeRide({ rideId, createdBy: nextPeer.riderId })),
    getRideLocations: jest.fn(async (rideId: string): Promise<{ locations: typeof peer[] }> =>
      rideId === 'ride-1' ? new Promise(resolve => { finishRead = resolve; }) : { locations: [nextPeer] }),
    leaveRide: jest.fn(async () => ({})),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(finishRead).toBeDefined());
  await act(async () => { expect(await result.current.leaveRide()).toBe(true); });
  await act(async () => { await result.current.startRide({ rideId: 'ride-2', isHost: false }); });
  await waitFor(() => expect(result.current.rideLocations).toEqual([nextPeer]));
  await act(async () => { finishRead({ locations: [peer] }); });
  expect(result.current.rideLocations).toEqual([nextPeer]);
});

test('Android viewer without sharing keeps its existing no-sync behavior', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const emit = captureAppState();
  const ride = fakeRide();
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride })),
    getRide: jest.fn(async () => ride),
    getRideLocations: jest.fn(async () => ({ locations: [] })),
    updateRideLocation: jest.fn(async () => ({ locations: [] })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  await act(async () => { emit('active'); jest.advanceTimersByTime(20_000); });
  expect(client.getRideLocations).not.toHaveBeenCalled();
  expect(client.updateRideLocation).not.toHaveBeenCalled();
});

test('iPhone expires cached peer markers while an authorized read is unavailable', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const emit = captureAppState();
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() - 599_000 };
  const ride = fakeRide({ memberIds: [RIDER_ID, peer.riderId] });
  const getRideLocations = jest.fn(async (): Promise<{ locations: typeof peer[] }> => {
    throw new Error('connection unavailable');
  }).mockResolvedValueOnce({ locations: [peer] });
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide: async () => ride, getRideLocations });
  await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
  jest.setSystemTime(Date.now() + 2_000);
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toEqual([]);
});

test('iPhone opt-out clears the last broadcast and resumes peer reads without publishing', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const emit = captureAppState();
  const own = { riderId: RIDER_ID, lat: 51.51, lon: -0.1, updatedAt: Date.now() };
  const peer = { ...own, riderId: 'friend' };
  let sharing = true;
  const ride = () => fakeRide({ shareRideLocation: sharing, memberIds: [RIDER_ID, peer.riderId] });
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: ride() })),
    getRide: jest.fn(async () => ride()),
    updateRideLocation: jest.fn(async () => ({ locations: [own, peer] })),
    getRideLocations: jest.fn(async () => ({ locations: [own, peer] })),
    setRideLocationSharing: jest.fn(async () => { sharing = false; return { enabled: false }; }),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.rideLocations).toEqual([own, peer]));
  await act(async () => { expect(await result.current.setRideLocationSharing(false)).toBe(true); });
  expect(result.current.rideLocations).toEqual([]);
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toEqual([peer]);
  expect(client.getRideLocations).toHaveBeenCalledTimes(1);
  expect(client.updateRideLocation).toHaveBeenCalledTimes(1);
});


test('iPhone rechecks an unchanged peer once they age out on a successful poll', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const emit = captureAppState();
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  const ride = fakeRide({ memberIds: [RIDER_ID, peer.riderId] });
  const getRideLocations = jest.fn(async () => ({ locations: [{ ...peer }] }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide: async () => ride, getRideLocations });
  await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
  const liveRows = result.current.rideLocations;
  jest.setSystemTime(peer.updatedAt + 119_000);
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toBe(liveRows);
  jest.setSystemTime(peer.updatedAt + 120_000);
  getRideLocations.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toBe(liveRows);
  await act(async () => { emit('active'); });
  const agedRows = result.current.rideLocations;
  expect(agedRows).toEqual(liveRows);
  expect(agedRows).not.toBe(liveRows);
  await act(async () => { emit('active'); });
  expect(result.current.rideLocations).toBe(agedRows);
});

test('iPhone falls back to authorized peer reads if the server revokes publication before the roster refresh', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const peer = { riderId: 'friend', lat: 51.6, lon: -0.11, updatedAt: Date.now() };
  const ownLocation = { ...peer, riderId: RIDER_ID };
  const ride = fakeRide({ shareRideLocation: true, memberIds: [RIDER_ID, peer.riderId] });
  const client = {
    getCurrentRide: async () => ({ ride }),
    updateRideLocation: jest.fn(async () => { throw new ApiError(403, { error: 'location_sharing_disabled' }); }),
    getRideLocations: jest.fn(async () => ({ locations: [peer, ownLocation] })),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.rideLocations).toEqual([peer]));
  expect(client.updateRideLocation).toHaveBeenCalledTimes(1);
  expect(client.getRideLocations).toHaveBeenCalledTimes(1);
  expect(client.getRideLocations).toHaveBeenCalledWith(ride.rideId);
  expect(result.current.rideLocationsUnreachable).toBe(false);
});

const hostRoute = {
  points: [{ lat: 51.5, lon: -0.1 }, { lat: 51.6, lon: -0.11 }],
  destination: { lat: 51.6, lon: -0.11, label: 'Cafe' },
};

test('only the host can publish a route and clear it after the server acknowledges the write', async () => {
  const published = { ...hostRoute, setAt: 100 };
  let finishPublish!: (response: { sharedRoute: typeof published }) => void;
  const setSharedRideRoute = jest.fn()
    .mockImplementationOnce(() => new Promise(resolve => { finishPublish = resolve; }))
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce({ sharedRoute: null });
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride: null }), setSharedRideRoute });
  await act(async () => { await result.current.startRide({ rideId: 'guest', isHost: false, code: 'ABC123' }); });
  await act(async () => { expect(await result.current.setSharedRideRoute(hostRoute)).toBe(false); });
  expect(setSharedRideRoute).not.toHaveBeenCalled();

  await act(async () => { await result.current.startRide({ rideId: 'host', isHost: true, code: 'ABC123' }); });
  let publishing!: Promise<boolean>;
  await act(async () => { publishing = result.current.setSharedRideRoute(hostRoute); });
  await act(async () => { expect(await result.current.setSharedRideRoute(null)).toBe(false); });
  expect(setSharedRideRoute).toHaveBeenCalledTimes(1);
  expect(setSharedRideRoute).toHaveBeenCalledWith('host', hostRoute);
  await act(async () => { finishPublish({ sharedRoute: published }); expect(await publishing).toBe(true); });
  expect(result.current.activeRide?.sharedRoute).toEqual(published);

  await act(async () => { expect(await result.current.setSharedRideRoute(null)).toBe(false); });
  expect(result.current.activeRide?.sharedRoute).toEqual(published);
  await act(async () => { expect(await result.current.setSharedRideRoute(null)).toBe(true); });
  expect(setSharedRideRoute).toHaveBeenLastCalledWith('host', null);
  expect(result.current.activeRide?.sharedRoute).toBeNull();
});

test('a host route acknowledged after switching rides never changes the replacement ride', async () => {
  const published = { ...hostRoute, setAt: 100 };
  let finishPublish!: (response: { sharedRoute: typeof published }) => void;
  const { result } = await renderRide({
    getCurrentRide: async () => ({ ride: null }),
    setSharedRideRoute: () => new Promise(resolve => { finishPublish = resolve; }),
  });
  await act(async () => { await result.current.startRide({ rideId: 'old', isHost: true, code: 'ABC123' }); });
  let publishing!: Promise<boolean>;
  await act(async () => { publishing = result.current.setSharedRideRoute(hostRoute); });
  await act(async () => { await result.current.startRide({ rideId: 'new', isHost: true, code: 'XYZ789' }); });
  await act(async () => { finishPublish({ sharedRoute: published }); expect(await publishing).toBe(false); });
  expect(result.current.activeRide).toMatchObject({ rideId: 'new' });
  expect(result.current.activeRide?.sharedRoute).toBeUndefined();
});

test.each([true, false])('an older membership denial cannot end a ride (newer response already applied: %s)', async (newerApplied) => {
  let deny!: (reason: Error) => void;
  const ride = fakeRide({ memberIds: [RIDER_ID, 'friend'] });
  let confirm!: (value: typeof ride) => void;
  const getRide = jest.fn()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => { deny = reject; }))
    .mockImplementation(() => new Promise(resolve => { confirm = resolve; }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide });
  await waitFor(() => expect(getRide).toHaveBeenCalledTimes(1));
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(getRide).toHaveBeenCalledTimes(2);
  if (newerApplied) await act(async () => { confirm(ride); });
  await act(async () => { deny(new ApiError(404, { error: 'not_found' })); });
  if (!newerApplied) await act(async () => { confirm(ride); });
  expect(result.current.activeRide?.rideId).toBe(ride.rideId);
  expect(result.current.roster).toEqual(ride.memberIds);
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('concurrent removal responses and an in-flight roster cannot resurrect removed riders', async () => {
  const ride = fakeRide({ memberIds: [RIDER_ID, 'a', 'b'] });
  let rosterResult!: (value: typeof ride) => void;
  let removeA!: (value: typeof ride) => void;
  let removeB!: (value: typeof ride) => void;
  const getRide = jest.fn(() => new Promise<typeof ride>(resolve => { rosterResult = resolve; }));
  const removeRideMember = jest.fn((_rid: string, member: string) => new Promise<typeof ride>(resolve => {
    if (member === 'a') removeA = resolve;
    else removeB = resolve;
  }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride }), getRide, removeRideMember });
  await waitFor(() => expect(getRide).toHaveBeenCalledTimes(1));
  const a = result.current.removeRider('a');
  const b = result.current.removeRider('b');
  await act(async () => { removeB(fakeRide({ memberIds: [RIDER_ID, 'a'] })); await b; });
  await act(async () => { removeA(fakeRide({ memberIds: [RIDER_ID, 'b'] })); await a; rosterResult(ride); });
  expect(result.current.roster).toEqual([RIDER_ID]);
});

test('a replaced membership can publish its own route before the old route settles', async () => {
  const oldRoute = { ...hostRoute, setAt: 1 };
  const newRoute = { ...hostRoute, setAt: 2 };
  let oldResult!: (response: { sharedRoute: typeof oldRoute }) => void;
  let newResult!: (response: { sharedRoute: typeof newRoute }) => void;
  const setSharedRideRoute = jest.fn()
    .mockImplementationOnce(() => new Promise(resolve => { oldResult = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { newResult = resolve; }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride: null }), setSharedRideRoute });
  await act(async () => { await result.current.startRide({ rideId: 'old', isHost: true }); });
  const old = result.current.setSharedRideRoute(hostRoute);
  await act(async () => { await result.current.startRide({ rideId: 'new', isHost: true }); });
  const next = result.current.setSharedRideRoute(hostRoute);
  expect(setSharedRideRoute).toHaveBeenCalledTimes(2);
  await act(async () => { oldResult({ sharedRoute: oldRoute }); expect(await old).toBe(false); });
  await act(async () => { expect(await result.current.setSharedRideRoute(null)).toBe(false); });
  await act(async () => { newResult({ sharedRoute: newRoute }); expect(await next).toBe(true); });
  expect(result.current.activeRide?.sharedRoute).toEqual(newRoute);
});

test('a new membership in the same ride can choose location sharing while an older request is pending', async () => {
  let oldResult!: (value: { enabled: boolean }) => void;
  let newResult!: (value: { enabled: boolean }) => void;
  const setRideLocationSharing = jest.fn()
    .mockImplementationOnce(() => new Promise(resolve => { oldResult = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { newResult = resolve; }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride: fakeRide() }), setRideLocationSharing });
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  const previousToggle = result.current.setRideLocationSharing;
  const old = previousToggle(false);
  await act(async () => { await result.current.startRide({ rideId: 'ride-1', isHost: true }); });
  await act(async () => { expect(await previousToggle(false)).toBe(false); });
  const next = result.current.setRideLocationSharing(true);
  await waitFor(() => expect(setRideLocationSharing).toHaveBeenCalledTimes(2));
  await act(async () => { oldResult({ enabled: false }); expect(await old).toBe(false); });
  await act(async () => { expect(await result.current.setRideLocationSharing(false)).toBe(false); });
  await act(async () => { newResult({ enabled: true }); expect(await next).toBe(true); });
  expect(result.current.shareRideLocation).toBe(true);
  expect(setRideLocationSharing.mock.calls).toEqual([['ride-1', false], ['ride-1', true]]);
});

test('regroup writes serialize for a membership and older work cannot lock or overwrite its replacement', async () => {
  const point = { lat: 51.6, lon: -0.2, label: 'Old' };
  const oldRegroup = { ...point, setAt: 1 };
  const nextPoint = { ...point, label: 'New' };
  const newRegroup = { ...nextPoint, setAt: 2 };
  let oldResult!: (value: { regroup: typeof oldRegroup }) => void;
  let newResult!: (value: { regroup: typeof newRegroup }) => void;
  const setRideRegroup = jest.fn()
    .mockImplementationOnce(() => new Promise(resolve => { oldResult = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { newResult = resolve; }));
  const clearRideRegroup = jest.fn(async () => ({ regroup: null }));
  const { result } = await renderRide({ getCurrentRide: async () => ({ ride: fakeRide() }), setRideRegroup, clearRideRegroup });
  await waitFor(() => expect(result.current.activeRide?.isHost).toBe(true));
  const old = result.current.setRegroupPoint(point);
  await act(async () => { expect(await result.current.setRegroupPoint(null)).toBe(false); });
  expect(clearRideRegroup).not.toHaveBeenCalled();
  await act(async () => { await result.current.startRide({ rideId: 'ride-1', isHost: true }); });
  const next = result.current.setRegroupPoint(nextPoint);
  expect(setRideRegroup).toHaveBeenCalledTimes(2);
  await act(async () => { oldResult({ regroup: oldRegroup }); expect(await old).toBe(false); });
  await act(async () => { expect(await result.current.setRegroupPoint(null)).toBe(false); });
  await act(async () => { newResult({ regroup: newRegroup }); expect(await next).toBe(true); });
  expect(result.current.activeRide?.regroup).toEqual(newRegroup);
  await act(async () => { expect(await result.current.setRegroupPoint(null)).toBe(true); });
  expect(result.current.activeRide?.regroup).toBeNull();
});

test('a confirmed iPhone opt-in resumes sharing after a deliberate opt-out', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const client = {
      getCurrentRide: jest.fn(async () => ({ ride: fakeRide({ shareRideLocation: true }) })),
      setRideLocationSharing: jest.fn(async (_id: string, enabled: boolean) => ({ enabled })),
      updateRideLocation: jest.fn(async () => ({ locations: [] })),
    };
    const { result } = await renderRide(client);
    await waitFor(() => expect(result.current.shareRideLocation).toBe(true));
    await act(async () => { expect(await result.current.setRideLocationSharing(false)).toBe(true); });
    expect(result.current.shareRideLocation).toBe(false);
    await act(async () => { expect(await result.current.setRideLocationSharing(true)).toBe(true); });
    expect(result.current.shareRideLocation).toBe(true);
    expect(client.setRideLocationSharing.mock.calls).toEqual([['ride-1', false], ['ride-1', true]]);
  } finally { platform.restore(); }
});

test('a stale leave action cannot end a replacement ride', async () => {
  const client = {
    getCurrentRide: jest.fn(async () => ({ ride: fakeRide() })),
    endRide: jest.fn(async () => ({})),
    leaveRide: jest.fn(async () => ({})),
  };
  const { result } = await renderRide(client);
  await waitFor(() => expect(result.current.activeRide?.rideId).toBe('ride-1'));
  const staleLeave = result.current.leaveRide;
  await act(async () => { await result.current.startRide({ rideId: 'replacement', isHost: true }); });
  expect(await staleLeave()).toBe(false);
  expect(client.endRide).not.toHaveBeenCalled();
  expect(client.leaveRide).not.toHaveBeenCalled();
  expect(result.current.activeRide?.rideId).toBe('replacement');
});
