import * as React from 'react';
import { Alert, AppState } from 'react-native';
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

beforeEach(() => {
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
  const ending = result.current.leaveRide();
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
      locations: [{ riderId: RIDER_ID, lat: 51.5, lon: -0.1, updatedAt: 0 }],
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
      return { locations: [{ riderId: RIDER_ID, lat: 51.5, lon: -0.1, updatedAt: 0 }] };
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
  };
  const { result } = await renderRide(client);
  for (let tick = 1; tick <= 4; tick += 1) {
    await waitFor(() => expect(client.updateRideLocation).toHaveBeenCalledTimes(tick));
    await act(async () => { jest.advanceTimersByTime(10_000); });
  }
  expect(result.current.rideLocationsUnreachable).toBe(false);
});

function captureAppState() {
  const listeners: Array<(state: string) => void> = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener as (state: string) => void);
    return { remove: jest.fn() } as never;
  });
  return (state: string) => listeners.forEach((listener) => listener(state));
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
  await waitFor(async () => expect(parseRideHistory(await AsyncStorage.getItem(rideHistoryStorageKey(RIDER_ID)))).toEqual([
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
  await waitFor(async () => expect(parseRideHistory(await AsyncStorage.getItem(key))).toEqual([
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
  let location = { riderId: 'friend', lat: 51.6, lon: -0.1, updatedAt: 1, batteryLow: false };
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
  location = { ...location, updatedAt: 2, batteryLow: true };
  await act(async () => { emit('active'); });
  expect(result.current.roster).toEqual(['friend', RIDER_ID]);
  expect(result.current.activeRide?.regroup?.label).toBe('Meet again');
  expect(result.current.rideLocations).toEqual([location]);
});
