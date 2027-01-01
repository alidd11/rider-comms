import { act, renderHook } from '@testing-library/react-native';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import * as Location from 'expo-location';
import type { BrowseMapFix } from '../../src/screens/useBrowseMapLocation';
import { freshBrowseRecentreFix, useBrowseMapRecentre } from '../../src/screens/useBrowseMapRecentre';
import { useMapDeviceLocation } from '../../src/screens/useMapDeviceLocation';

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));
const begin = 1_800_000_000_000;
const permission = jest.mocked(Location.requestForegroundPermissionsAsync);
const position = jest.mocked(Location.getCurrentPositionAsync);
const remove = jest.fn();
let appStateListener: (state: AppStateStatus) => void;
const point = (lat: number, timestamp: number): BrowseMapFix => ({ lat, lon: -0.1, timestamp, accuracy: 20 });
function sample(lat: number, timestamp: number): Location.LocationObject {
  return { timestamp, coords: { latitude: lat, longitude: -0.1, accuracy: 20,
    altitude: null, altitudeAccuracy: null, speed: null, heading: null } };
}
async function harness(fix: BrowseMapFix | null = null, maxAccuracy?: number) {
  const centre = jest.fn();
  const failure = jest.fn();
  const initialProps: { enabled: boolean; live: BrowseMapFix | null } = { enabled: true, live: fix };
  const view = await renderHook(({ enabled, live }: typeof initialProps) => useBrowseMapRecentre(enabled, live, centre, failure, maxAccuracy), { initialProps });
  return { ...view, centre, failure };
}
beforeEach(() => {
  jest.useFakeTimers({ now: begin });
  AppState.currentState = 'active';
  permission.mockReset().mockResolvedValue({ granted: true } as Location.LocationPermissionResponse);
  position.mockReset();
  remove.mockClear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListener = listener;
    return { remove };
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('returns from the background far away and centres the new fix, not the earlier camera position', async () => {
  const view = await harness(point(51.50, begin));
  await act(async () => { appStateListener('background'); });
  jest.setSystemTime(begin + 20 * 60_000);
  await act(async () => { appStateListener('active'); });
  expect(position).not.toHaveBeenCalled();
  position.mockResolvedValue(sample(53.48, Date.now()));
  await act(async () => { await view.result.current.recentre(); });
  expect(view.centre).toHaveBeenCalledTimes(1);
  expect(view.centre).toHaveBeenCalledWith(point(53.48, Date.now()));
  expect(view.failure).not.toHaveBeenCalled();
});

test('uses a fresh foreground watch reading instantly, without another system request', async () => {
  const live = point(51.50, begin);
  const view = await harness(live);
  await act(async () => { await view.result.current.recentre(); });
  expect(view.centre).toHaveBeenCalledWith(live);
  expect(position).not.toHaveBeenCalled();
  expect(permission).not.toHaveBeenCalled();
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

test('does not accept a pre-resume fix even if it is only a second old', async () => {
  const view = await harness(point(51.50, begin));
  await act(async () => { appStateListener('background'); });
  jest.setSystemTime(begin + 1_000);
  await act(async () => { appStateListener('active'); });
  position.mockResolvedValue(sample(51.50, begin));
  await act(async () => { void view.result.current.recentre(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
  expect(view.centre).not.toHaveBeenCalled();
  expect(view.failure).toHaveBeenCalledWith('location');
});

test('coalesces taps while waiting and does not move the camera if guidance begins', async () => {
  let deliver!: (value: Location.LocationObject) => void;
  position.mockImplementation(() => new Promise(resolve => { deliver = resolve; }));
  const view = await harness();
  let pending!: Promise<void>;
  await act(async () => {
    pending = view.result.current.recentre();
    await view.result.current.recentre();
  });
  expect(view.result.current.pending).toBe(true);
  expect(position).toHaveBeenCalledTimes(1);
  await view.rerender({ enabled: false, live: null });
  await act(async () => { deliver(sample(53.48, Date.now())); await pending; });
  expect(view.result.current.pending).toBe(false);
  expect(view.centre).not.toHaveBeenCalled();
  expect(view.failure).not.toHaveBeenCalled();
});

test('uses a fresh watcher sample during a slow one-shot and times out cleanly with no fix', async () => {
  position.mockImplementation(() => new Promise(() => {}));
  const view = await harness();
  await act(async () => { void view.result.current.recentre(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(9_999); });
  const fresh = point(52, Date.now());
  await view.rerender({ enabled: true, live: fresh });
  await act(async () => { await jest.advanceTimersByTimeAsync(1); });
  expect(view.centre).toHaveBeenCalledWith(fresh);
  await view.rerender({ enabled: true, live: null });
  await act(async () => { void view.result.current.recentre(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
  expect(view.failure).toHaveBeenCalledWith('location');
  expect(view.result.current.pending).toBe(false);
});

test('shows an honest permission or lookup failure without moving the camera', async () => {
  permission.mockResolvedValueOnce({ granted: false } as Location.LocationPermissionResponse);
  position.mockRejectedValueOnce(new Error('unavailable'));
  const view = await harness();
  await act(async () => { await view.result.current.recentre(); });
  expect(position).not.toHaveBeenCalled();
  await act(async () => { void view.result.current.recentre(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(10_000); });
  expect(view.failure.mock.calls).toEqual([['permission'], ['location']]);
  expect(view.centre).not.toHaveBeenCalled();
});

test('validates dates, coordinates and accuracy before moving the map', () => {
  const live = point(52, begin);
  for (const bad of [null, { ...live, timestamp: begin + 1 }, { ...live, lat: 91 }, { ...live, lon: -181 },
    { ...live, timestamp: NaN }, { ...live, accuracy: -1 }]) {
    assertFresh(bad, false);
  }
  assertFresh(live, true);
  function assertFresh(fix: BrowseMapFix | null, wanted: boolean) {
    expect(freshBrowseRecentreFix(fix, begin, begin)).toBe(wanted);
  }
});

test('a pending result from the previous foreground cannot move the camera after returning', async () => {
  let deliverOld!: (value: Location.LocationObject) => void;
  position.mockImplementationOnce(() => new Promise(resolve => { deliverOld = resolve; }));
  const view = await harness();
  await act(async () => { void view.result.current.recentre(); });
  expect(view.result.current.pending).toBe(true);
  await act(async () => { appStateListener('background'); await view.result.current.recentre(); });
  expect(view.result.current.pending).toBe(false);
  expect(position).toHaveBeenCalledTimes(1);
  jest.setSystemTime(begin + 60_000);
  await act(async () => { appStateListener('active'); });
  position.mockResolvedValueOnce(sample(52.01, Date.now()));
  await act(async () => { await view.result.current.recentre(); });
  await act(async () => { deliverOld(sample(51.5, begin)); });
  expect(view.centre.mock.calls).toEqual([[point(52.01, Date.now())]]);
  expect(view.failure).not.toHaveBeenCalled();
});

test('a malformed new native sample does not displace a valid foreground watch sample', async () => {
  let deliver!: (value: Location.LocationObject) => void;
  position.mockImplementationOnce(() => new Promise(resolve => { deliver = resolve; }));
  const view = await harness();
  await act(async () => { void view.result.current.recentre(); });
  const live = point(52.03, Date.now());
  await view.rerender({ enabled: true, live });
  await act(async () => { deliver(sample(53, Number.NaN)); });
  expect(view.centre).toHaveBeenCalledWith(live);
  expect(view.failure).not.toHaveBeenCalled();
});

test('accepts a recent native reading taken just before the tap in this foreground session', async () => {
  const view = await harness();
  jest.setSystemTime(begin + 4_000);
  position.mockResolvedValue(sample(52, begin + 2_000));
  await act(async () => { await view.result.current.recentre(); });
  expect(view.centre.mock.calls).toEqual([[point(52, begin + 2_000)]]);
  expect(view.failure).not.toHaveBeenCalled();
});

test('a native error waits for a foreground update and centres as soon as it arrives', async () => {
  const view = await harness();
  position.mockRejectedValueOnce(new Error('Location unknown'));
  await act(async () => { void view.result.current.recentre(); });
  expect(view.result.current.pending).toBe(true);
  expect(view.failure).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
  const live = point(52.04, Date.now());
  await view.rerender({ enabled: true, live });
  expect(view.centre.mock.calls).toEqual([[live]]);
  expect(view.result.current.pending).toBe(false);
});

test.each(['stale', 'unavailable'])('a %s first lookup retries once and centres the new foreground fix', async (outcome) => {
  const view = await harness();
  await act(async () => { appStateListener('background'); });
  jest.setSystemTime(begin + 1_000);
  await act(async () => { appStateListener('active'); });
  if (outcome === 'stale') position.mockResolvedValueOnce(sample(51.5, begin));
  else position.mockRejectedValueOnce(new Error('Location unknown'));
  position.mockImplementationOnce(async () => sample(53.48, Date.now()));
  await act(async () => { void view.result.current.recentre(); });
  await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
  expect(position).toHaveBeenCalledTimes(2);
  expect(view.centre.mock.calls).toEqual([[point(53.48, Date.now())]]);
  expect(view.failure).not.toHaveBeenCalled();
});

test('an actual recenter uses the newer shared device fix and a late permission reading cannot overwrite it', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const centre = jest.fn();
  const failure = jest.fn();
  const watchFix = { ...point(53.8, begin), accuracy: 8 };
  const { result } = await renderHook(() => {
    const device = useMapDeviceLocation();
    const recenter = useBrowseMapRecentre(true, watchFix, (fix) => {
      centre(device.publishFix({ lat: fix.lat, lon: fix.lon, recordedAt: fix.timestamp, accuracyMeters: fix.accuracy }));
    }, failure);
    return { device, recenter };
  });
  const run = result.current.device.beginRequest();
  let release!: () => void;
  const initial = new Promise<void>(resolve => { release = resolve; }).then(() =>
    result.current.device.publishRequestedFix({ lat: 51.5, lon: -1, accuracyMeters: 90, recordedAt: begin - 1 }, run));
  await act(async () => { await result.current.recenter.recentre(); });
  expect(centre).toHaveBeenCalledWith({ lat: watchFix.lat, lon: watchFix.lon, recordedAt: begin, accuracyMeters: 8 });
  await act(async () => { release(); await initial; });
  expect(result.current.device.currentLocation).toEqual({ lat: watchFix.lat, lon: watchFix.lon });
  expect(result.current.device.currentLocationAccuracyRef.current).toBe(8);
  expect(failure).not.toHaveBeenCalled();
});

test('guidance Re-centre checks permission, then waits for a fresh accurate fix before moving the camera', async () => {
  const view = await harness({ ...point(51, begin), accuracy: 120 }, 50);
  permission.mockResolvedValueOnce({ granted: false } as Location.LocationPermissionResponse);
  await act(async () => { await view.result.current.recentre(); });
  expect(view.failure).toHaveBeenCalledWith('permission');
  expect(position).not.toHaveBeenCalled();
  const weak = sample(51.1, begin);
  weak.coords.accuracy = 120;
  position.mockResolvedValueOnce(weak).mockResolvedValueOnce(sample(51.5, begin + 1_000));
  await act(async () => { void view.result.current.recentre(); });
  expect(view.centre).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(1_000); });
  expect(view.centre.mock.calls).toEqual([[point(51.5, begin + 1_000)]]);
  expect(view.result.current.pending).toBe(false);
});

test('a fresh watch fix received while permission is pending avoids a redundant one-shot', async () => {
  let grant!: (value: Location.LocationPermissionResponse) => void;
  permission.mockImplementationOnce(() => new Promise(resolve => { grant = resolve; }));
  const view = await harness(null, 30);
  let pending!: Promise<void>;
  await act(async () => { pending = view.result.current.recentre(); });
  const live = point(51.5, begin);
  await view.rerender({ enabled: true, live });
  await act(async () => { grant({ granted: true } as Location.LocationPermissionResponse); await pending; });
  expect(view.centre).toHaveBeenCalledWith(live);
  expect(position).not.toHaveBeenCalled();
});

test('permission API failure is reported without changing the camera', async () => {
  permission.mockRejectedValueOnce(new Error('fixture native permission error'));
  const view = await harness();
  await act(async () => { await view.result.current.recentre(); });
  expect(view.failure).toHaveBeenCalledWith('location');
  expect(view.centre).not.toHaveBeenCalled();
  expect(view.result.current.pending).toBe(false);
});
