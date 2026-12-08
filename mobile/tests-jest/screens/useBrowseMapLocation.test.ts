import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { useBrowseMapLocation } from '../../src/screens/useBrowseMapLocation';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  watchPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

const permission = jest.mocked(Location.getForegroundPermissionsAsync);
const watch = jest.mocked(Location.watchPositionAsync);
const remove = jest.fn();
beforeEach(() => {
  AppState.currentState = 'active';
  permission.mockReset();
  watch.mockReset().mockResolvedValue({ remove });
  remove.mockReset();
});
afterEach(() => jest.restoreAllMocks());

test('does not request permission or start a watch when location is off', async () => {
  permission.mockResolvedValue({ granted: false } as Location.LocationPermissionResponse);
  const { result } = await renderHook(() => useBrowseMapLocation(true));
  expect(result.current).toBeNull();
  expect(permission).toHaveBeenCalledTimes(1);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(watch).not.toHaveBeenCalled();
});

test('takes only fresh local samples and releases the foreground watch when leaving the map', async () => {
  permission.mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
  const { result, rerender } = await renderHook(({ enabled }: { enabled: boolean }) => useBrowseMapLocation(enabled), { initialProps: { enabled: true } });
  const receive = watch.mock.calls[0]![1];
  const stamp = Date.now();
  const fix = (timestamp: number, latitude: number) => ({
    coords: { latitude, longitude: -0.1, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    timestamp,
  });
  await act(async () => { receive(fix(stamp - 16_000, 51.2)); });
  expect(result.current).toBeNull();
  await act(async () => { receive(fix(stamp, 51.6)); receive(fix(stamp - 1000, 51.2)); });
  expect(result.current?.lat).toBe(51.6);
  await rerender({ enabled: false });
  expect(result.current).toBeNull();
  expect(remove).toHaveBeenCalledTimes(1);
  await act(async () => { receive(fix(stamp + 1, 51.8)); });
  expect(result.current).toBeNull();
});
