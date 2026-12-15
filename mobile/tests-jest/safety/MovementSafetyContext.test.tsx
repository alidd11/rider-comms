import * as React from 'react';
import { AppState, Linking, Platform, Text } from 'react-native';
import { act, render, renderHook, waitFor } from '@testing-library/react-native';
import { MovementSafetyProvider, useMovementPace, useMovementSafety, useMovementSpeed } from '../../src/safety/MovementSafetyContext';

const mockHasServicesEnabledAsync = jest.fn();
const mockGetForegroundPermissionsAsync = jest.fn();
const mockRequestForegroundPermissionsAsync = jest.fn();
const mockWatchPositionAsync = jest.fn();

jest.mock('expo-location', () => ({
  hasServicesEnabledAsync: (...args: unknown[]) => mockHasServicesEnabledAsync(...args),
  getForegroundPermissionsAsync: (...args: unknown[]) => mockGetForegroundPermissionsAsync(...args),
  requestForegroundPermissionsAsync: (...args: unknown[]) => mockRequestForegroundPermissionsAsync(...args),
  watchPositionAsync: (...args: unknown[]) => mockWatchPositionAsync(...args),
  Accuracy: { Balanced: 3 },
}));

let mockSettingsValue = { rideSafeEnabled: true, rideSafeLoaded: true };

jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => mockSettingsValue,
}));

function fix(lat: number, lon: number, timestamp: number, speed: number) {
  return { coords: { latitude: lat, longitude: lon, accuracy: 5, speed }, timestamp };
}

async function renderMovementSafety() {
  return renderHook(() => useMovementSafety(), {
    wrapper: ({ children }) => <MovementSafetyProvider>{children}</MovementSafetyProvider>,
  });
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockSettingsValue = { rideSafeEnabled: true, rideSafeLoaded: true };
  AppState.currentState = 'active';
  mockHasServicesEnabledAsync.mockReset().mockResolvedValue(true);
  mockGetForegroundPermissionsAsync.mockReset().mockResolvedValue({ granted: true, canAskAgain: true });
  mockRequestForegroundPermissionsAsync.mockReset().mockResolvedValue({ granted: true, canAskAgain: true });
  mockWatchPositionAsync.mockReset().mockResolvedValue({ remove: jest.fn() });
  jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

test('reports services_disabled when Location Services are off', async () => {
  mockHasServicesEnabledAsync.mockResolvedValue(false);
  const { result } = await renderMovementSafety();

  await waitFor(() => expect(result.current.locationAccess).toBe('services_disabled'));
  expect(result.current.trackingError).toBe('Location Services are turned off.');
  expect(mockGetForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test('reports promptable when permission hasn’t been granted yet', async () => {
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  const { result } = await renderMovementSafety();

  await waitFor(() => expect(result.current.locationAccess).toBe('promptable'));
  expect(mockWatchPositionAsync).not.toHaveBeenCalled();
});

test('reports blocked when permission was permanently denied', async () => {
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
  const { result } = await renderMovementSafety();

  await waitFor(() => expect(result.current.locationAccess).toBe('blocked'));
});

test('doesn’t start tracking while Ride Safe is disabled, even with permission granted', async () => {
  mockSettingsValue = { rideSafeEnabled: false, rideSafeLoaded: true };
  const { result } = await renderMovementSafety();

  await waitFor(() => expect(result.current.locationAccess).toBe('granted'));
  expect(mockWatchPositionAsync).not.toHaveBeenCalled();
  expect(result.current.movementState).toBe('unknown');
});

test('waits for settings to load before deciding location access', async () => {
  mockSettingsValue = { rideSafeEnabled: true, rideSafeLoaded: false };
  const { result } = await renderMovementSafety();

  expect(result.current.locationAccess).toBe('checking');
  expect(mockGetForegroundPermissionsAsync).not.toHaveBeenCalled();
});

test('confirms moving after sustained above-threshold speed and locks distracting controls', async () => {
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalled());
  const onPosition = mockWatchPositionAsync.mock.calls[0]![1] as (position: unknown) => void;

  await act(async () => {
    onPosition(fix(51.5, -0.1, 1_000, 10));
  });
  await act(async () => {
    onPosition(fix(51.5, -0.1, 3_500, 10));
  });

  await waitFor(() => expect(result.current.movementState).toBe('moving'));
  expect(result.current.lockedForSafety).toBe(true);
});

test('surfaces a specific message and stays unavailable when starting tracking throws', async () => {
  mockWatchPositionAsync.mockRejectedValue(new Error('GPS unavailable'));
  const { result } = await renderMovementSafety();

  await waitFor(() => expect(result.current.locationAccess).toBe('unavailable'));
  expect(result.current.trackingError).toBe('Location tracking couldn’t start. Try again or check device settings.');
  expect(result.current.movementState).toBe('unknown');
});

test('requestLocationAccess starts tracking once permission is granted', async () => {
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(result.current.locationAccess).toBe('promptable'));

  mockRequestForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  // start() re-checks permission itself rather than trusting the request's
  // own result, so the follow-up getForegroundPermissionsAsync() call also
  // needs to reflect the newly granted state.
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  await act(async () => {
    await result.current.requestLocationAccess();
  });

  await waitFor(() => expect(result.current.locationAccess).toBe('granted'));
  expect(mockWatchPositionAsync).toHaveBeenCalled();
});

test('requestLocationAccess reports blocked with a specific message when denied permanently', async () => {
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(result.current.locationAccess).toBe('promptable'));

  mockRequestForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
  await act(async () => {
    await result.current.requestLocationAccess();
  });

  expect(result.current.locationAccess).toBe('blocked');
  expect(result.current.trackingError).toBe('Location access is blocked in device settings.');
});

test('openLocationSettings opens the OS settings screen', async () => {
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(result.current.locationAccess).toBe('granted'));

  await act(async () => {
    await result.current.openLocationSettings();
  });

  expect(Linking.openSettings).toHaveBeenCalled();
});

test('stops tracking and clears movement state when the app goes to the background', async () => {
  const remove = jest.fn();
  mockWatchPositionAsync.mockResolvedValue({ remove });
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalled());
  const onPosition = mockWatchPositionAsync.mock.calls[0]![1] as (position: unknown) => void;
  await act(async () => {
    onPosition(fix(51.5, -0.1, 1_000, 10));
  });
  await act(async () => {
    onPosition(fix(51.5, -0.1, 3_500, 10));
  });
  await waitFor(() => expect(result.current.movementState).toBe('moving'));

  const appStateCalls = (AppState.addEventListener as jest.Mock).mock.calls;
  const listener = appStateCalls[appStateCalls.length - 1]![1] as (state: string) => void;
  await act(async () => {
    listener('background');
  });

  expect(remove).toHaveBeenCalled();
  expect(result.current.movementState).toBe('unknown');
});

test('a restarted watch drops the older subscription that resolved late', async () => {
  const late = { remove: jest.fn() };
  let resolveFirst!: (subscription: { remove: jest.Mock }) => void;
  mockWatchPositionAsync
    .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
    .mockResolvedValue({ remove: jest.fn() });
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalledTimes(1));

  await act(async () => { await result.current.refreshTracking(); });
  await act(async () => { resolveFirst(late); });

  expect(late.remove).toHaveBeenCalled();
});

test('explains when the permission request itself fails', async () => {
  mockRequestForegroundPermissionsAsync.mockRejectedValue(new Error('no activity'));
  const { result } = await renderMovementSafety();
  await act(async () => { await result.current.requestLocationAccess(); });
  expect(result.current.locationAccess).toBe('unavailable');
  expect(result.current.trackingError).toBe('Location permission couldn’t be requested.');
});

test('re-checks freshness on a timer so a lost GPS signal is noticed', async () => {
  jest.useFakeTimers();
  try {
    const { result } = await renderMovementSafety();
    await act(async () => { jest.advanceTimersByTime(2_100); });
    expect(result.current.movementState).toBe('unknown');
  } finally {
    jest.useRealTimers();
  }
});

test('a location prompt resolving after backgrounding defers tracking until foreground', async () => {
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: true });
  let grant!: (permission: { granted: boolean; canAskAgain: boolean }) => void;
  mockRequestForegroundPermissionsAsync.mockImplementationOnce(
    () => new Promise((resolve) => { grant = resolve; }),
  );
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(result.current.locationAccess).toBe('promptable'));

  let pending!: Promise<void>;
  await act(async () => { pending = result.current.requestLocationAccess(); });
  const appStateCalls = (AppState.addEventListener as jest.Mock).mock.calls;
  const listener = appStateCalls[appStateCalls.length - 1]![1] as (state: string) => void;
  await act(async () => { listener('background'); });
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: true, canAskAgain: true });
  await act(async () => { grant({ granted: true, canAskAgain: true }); await pending; });

  expect(mockWatchPositionAsync).not.toHaveBeenCalled();
  expect(result.current.movementState).toBe('unknown');
  await act(async () => { listener('active'); });
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalledTimes(1));
  expect(result.current.locationAccess).toBe('granted');
});

test('a manual tracking refresh does not restart a stopped watch while backgrounded', async () => {
  const remove = jest.fn();
  mockWatchPositionAsync.mockResolvedValue({ remove });
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalledTimes(1));
  const appStateCalls = (AppState.addEventListener as jest.Mock).mock.calls;
  const listener = appStateCalls[appStateCalls.length - 1]![1] as (state: string) => void;

  await act(async () => { listener('background'); await result.current.refreshTracking(); });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(mockWatchPositionAsync).toHaveBeenCalledTimes(1);
  await act(async () => { listener('active'); });
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalledTimes(2));
});

test('speed changes do not rerender lock-only consumers or replace their actions', async () => {
  const seen = jest.fn();
  function LockReader() {
    const safety = useMovementSafety();
    seen(safety);
    return <Text>{safety.lockedForSafety ? 'locked' : 'unlocked'}</Text>;
  }
  function SpeedReader() {
    return <Text testID="speed">{useMovementSpeed()}</Text>;
  }
  const app = await render(<MovementSafetyProvider><LockReader /><SpeedReader /></MovementSafetyProvider>);
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalled());
  const onPosition = mockWatchPositionAsync.mock.calls[0]![1] as (position: unknown) => void;
  await act(async () => { onPosition(fix(51.5, -0.1, 1_000, 9)); });
  await act(async () => { onPosition(fix(51.5, -0.1, 3_500, 10)); });
  const lockedState = seen.mock.lastCall![0];
  expect(lockedState.lockedForSafety).toBe(true);
  const calls = seen.mock.calls.length;
  await act(async () => { onPosition(fix(51.5, -0.1, 4_500, 12)); });
  expect(app.getByTestId('speed')).toHaveTextContent('12');
  expect(seen).toHaveBeenCalledTimes(calls);
  expect(mockWatchPositionAsync).toHaveBeenCalledTimes(1);
  await act(async () => {
    onPosition(fix(51.5, -0.1, 6_000, 0));
    onPosition(fix(51.5, -0.1, 10_000, 0));
    onPosition(fix(51.5, -0.1, 12_500, 0));
  });
  const stoppedState = seen.mock.lastCall![0];
  expect(stoppedState.lockedForSafety).toBe(false);
  expect(stoppedState.refreshTracking).toBe(lockedState.refreshTracking);
  expect(stoppedState.requestLocationAccess).toBe(lockedState.requestLocationAccess);
});

test('the map pace consumer stays stable across different speed readings in the same band', async () => {
  const renderPace = jest.fn();
  function MapControls() {
    const pace = useMovementPace();
    renderPace(pace);
    return <Text testID="pace">{pace}</Text>;
  }
  const app = await render(<MovementSafetyProvider><MapControls /></MovementSafetyProvider>);
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalled());
  const onPosition = mockWatchPositionAsync.mock.calls[0]![1] as (position: unknown) => void;
  expect(app.getByTestId('pace')).toHaveTextContent('unknown');
  await act(async () => {
    onPosition(fix(51.5, -0.1, 1_000, 9));
    onPosition(fix(51.5, -0.1, 3_500, 10));
  });
  expect(app.getByTestId('pace')).toHaveTextContent('above-stop-speed');
  const calls = renderPace.mock.calls.length;
  await act(async () => { onPosition(fix(51.5, -0.1, 4_500, 12)); });
  expect(renderPace).toHaveBeenCalledTimes(calls);
  await act(async () => { onPosition(fix(51.5, -0.1, 5_500, 0.5)); });
  expect(app.getByTestId('pace')).toHaveTextContent('stopped');
  await act(async () => { onPosition(fix(51.5, -0.1, 6_500, -1)); });
  expect(app.getByTestId('pace')).toHaveTextContent('unknown');
});

test('iPhone still tracks GPS but never locks when an old Ride Safe preference is on', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockSettingsValue = { rideSafeEnabled: true, rideSafeLoaded: false };
  const { result } = await renderMovementSafety();
  await waitFor(() => expect(mockWatchPositionAsync).toHaveBeenCalled());
  const onPosition = mockWatchPositionAsync.mock.calls[0]![1] as (position: unknown) => void;
  await act(async () => { onPosition(fix(51.5, -0.1, 1000, 10)); onPosition(fix(51.5, -0.1, 3500, 10)); });
  expect(result.current.movementState).toBe('moving');
  expect(result.current.lockedForSafety).toBe(false);
  expect(result.current.locationAccess).toBe('granted');
});
