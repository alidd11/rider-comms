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

test('clears the old dot on background and ignores watch samples predating the resume', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(10_000);
  let changeState!: (next: 'active' | 'background') => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    changeState = listener;
    return { remove: jest.fn() };
  });
  permission.mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
  const { result } = await renderHook(() => useBrowseMapLocation(true));
  const sample = (timestamp: number, latitude: number) => ({
    coords: { latitude, longitude: -0.1, accuracy: 20, altitude: null, altitudeAccuracy: null, heading: null, speed: null },
    timestamp,
  });
  const before = watch.mock.calls[0]![1];
  await act(async () => { before(sample(10_000, 51.5)); });
  expect(result.current?.lat).toBe(51.5);
  await act(async () => { changeState('background'); });
  expect(result.current).toBeNull();
  jest.mocked(Date.now).mockReturnValue(12_000);
  await act(async () => { changeState('active'); });
  const after = watch.mock.calls[1]![1];
  await act(async () => { after(sample(11_999, 51.5)); before(sample(12_000, 51.5)); });
  expect(result.current).toBeNull();
  await act(async () => { after(sample(12_000, 52.1)); });
  expect(result.current?.lat).toBe(52.1);
});

test('reuses the browse watch for repeated post-arrival stop samples without requesting permission', async () => {
  permission.mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
  const { result, rerender } = await renderHook(({ arrival }: { arrival: number | null }) => useBrowseMapLocation(true, arrival), {
    initialProps: { arrival: null } as { arrival: number | null },
  });
  expect(watch.mock.calls[0]?.[0]).toMatchObject({ distanceInterval: 4 });
  const arrival = Date.now();
  await rerender({ arrival });
  expect(remove).toHaveBeenCalledTimes(1);
  expect(watch.mock.calls[1]?.[0]).toMatchObject({ distanceInterval: 0, timeInterval: 1000 });
  const receive = watch.mock.calls[1]![1];
  const sample = (speed: number | null, timestamp: number) => ({
    coords: { latitude: 51.6, longitude: -0.1, accuracy: 8, altitude: null, altitudeAccuracy: null, heading: null, speed },
    timestamp,
  });
  await act(() => receive(sample(0, arrival - 1)));
  expect(result.current).toBeNull();
  await act(() => receive(sample(0, arrival)));
  expect(result.current).toMatchObject({ speedMps: 0, timestamp: arrival });
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  await rerender({ arrival: null });
  expect(remove).toHaveBeenCalledTimes(2);
  expect(watch.mock.calls[2]?.[0]).toMatchObject({ distanceInterval: 4 });
});
