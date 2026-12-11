import { act, renderHook } from '@testing-library/react-native';
import { AppState, Platform } from 'react-native';
import { resolveFreshRouteOrigin, useMapDeviceLocation } from '../../src/screens/useMapDeviceLocation';

afterEach(() => { jest.restoreAllMocks(); });

it('keeps the newer recenter/watch position and its own accuracy after the first permission fix resolves late', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result } = await renderHook(useMapDeviceLocation);
  const now = Date.now();
  const old = { lat: 51, lon: -1, accuracyMeters: 88, recordedAt: now - 1_000 };
  const fresh = { lat: 52, lon: -2, accuracyMeters: 7, recordedAt: now };
  const run = result.current.beginRequest();
  let resolveInitial!: (fix: typeof old) => void;
  const initial = new Promise<typeof old>(resolve => { resolveInitial = resolve; })
    .then(fix => result.current.publishRequestedFix(fix, run));
  await act(() => { result.current.publishFix(fresh); });
  await act(async () => { resolveInitial(old); await initial; });
  expect(result.current.currentLocation).toEqual({ lat: fresh.lat, lon: fresh.lon });
  expect(result.current.currentLocationRef.current).toEqual({ lat: fresh.lat, lon: fresh.lon });
  expect(result.current.currentLocationAccuracyRef.current).toBe(fresh.accuracyMeters);
});

it('only replaces an equal-timestamp fix with better accuracy, then takes the next real fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result } = await renderHook(useMapDeviceLocation);
  const now = Date.now();
  await act(() => {
    result.current.publishFix({ lat: 51, lon: -1, accuracyMeters: 7, recordedAt: now - 1 });
    result.current.publishFix({ lat: 52, lon: -2, accuracyMeters: 88, recordedAt: now - 1 });
  });
  expect(result.current.currentLocation).toEqual({ lat: 51, lon: -1 });
  await act(() => {
    result.current.publishFix({ lat: 53, lon: -3, accuracyMeters: 6, recordedAt: now - 1 });
  });
  expect(result.current.currentLocationAccuracyRef.current).toBe(6);
  await act(() => {
    result.current.publishFix({ lat: 54, lon: -4, accuracyMeters: 8, recordedAt: now });
  });
  expect(result.current.currentLocation).toEqual({ lat: 54, lon: -4 });
  expect(result.current.currentLocationAccuracyRef.current).toBe(8);
});

it('retains the Android callback-completion behavior', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { result } = await renderHook(useMapDeviceLocation);
  await act(() => {
    result.current.publishFix({ lat: 52, lon: -2, accuracyMeters: 7, recordedAt: 2000 });
    result.current.publishFix({ lat: 51, lon: -1, accuracyMeters: 88, recordedAt: 1000 });
  });
  expect(result.current.currentLocation).toEqual({ lat: 51, lon: -1 });
  expect(result.current.currentLocationAccuracyRef.current).toBe(88);
});

it('keeps a permission-sheet request through inactive but drops it across background/resume and unmount', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let stateChanged!: (state: 'active' | 'inactive' | 'background') => void;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    stateChanged = listener;
    return { remove };
  });
  const { result, unmount } = await renderHook(useMapDeviceLocation);
  const run = result.current.beginRequest();
  const isCurrent = result.current.isRequestCurrent;
  stateChanged('inactive');
  expect(isCurrent(run)).toBe(true);
  stateChanged('background');
  expect(isCurrent(run)).toBe(false);
  // Native turn-by-turn fixes can still update while the screen is locked.
  await act(() => { result.current.publishFix({ lat: 51, lon: -1, accuracyMeters: 6, recordedAt: Date.now() }); });
  expect(result.current.currentLocation).toEqual({ lat: 51, lon: -1 });
  stateChanged('active');
  expect(isCurrent(run)).toBe(false);
  const resumedRun = result.current.beginRequest();
  expect(isCurrent(resumedRun)).toBe(true);
  const publish = result.current.publishFix;
  await unmount();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(isCurrent(resumedRun)).toBe(false);
  expect(publish({ lat: 52, lon: -2, accuracyMeters: 7, recordedAt: Date.now() })).toBeNull();
});

it('does not use a native cache entry from before resume to replace the active foreground fix', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let stateChanged!: (state: 'active' | 'background') => void;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    stateChanged = listener;
    return { remove: jest.fn() };
  });
  const { result } = await renderHook(useMapDeviceLocation);
  const before = Date.now() - 500;
  stateChanged('background');
  stateChanged('active');
  const run = result.current.beginRequest();
  const stale = { lat: 50, lon: -1, accuracyMeters: 9, recordedAt: before };
  expect(result.current.publishRequestedFix(stale, run)).toBeNull();
  const live = { lat: 52, lon: -2, accuracyMeters: 7, recordedAt: Date.now() };
  await act(() => { result.current.publishFix(live); });
  expect(result.current.publishRequestedFix(stale, run)).toEqual(live);
});

it('moves the iPhone puck on passive fixes without changing the bias of an open Places search', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result } = await renderHook(useMapDeviceLocation);
  const now = Date.now();
  await act(() => { result.current.publishFix({ lat: 51, lon: -1, accuracyMeters: 5, recordedAt: now - 2 }, true); });
  const initialBias = result.current.searchLocation;
  await act(() => { result.current.publishFix({ lat: 52, lon: -2, accuracyMeters: 7, recordedAt: now - 1 }, true); });
  expect(result.current.searchLocation).toBe(initialBias);
  expect(result.current.currentLocation).toEqual({ lat: 52, lon: -2 });
  await act(() => { result.current.publishFix({ lat: 53, lon: -3, accuracyMeters: 8, recordedAt: now }); });
  expect(result.current.searchLocation).toEqual({ lat: 53, lon: -3 });
});

it('reuses a fresh route origin without requesting another fix', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(50_000);
  const fix = { lat: 51, lon: -1, accuracyMeters: 10, recordedAt: 35_000 };
  const refresh = jest.fn();
  await expect(resolveFreshRouteOrigin(fix, refresh)).resolves.toBe(fix);
  expect(refresh).not.toHaveBeenCalled();
});

it('refreshes an old route origin and rejects an equally old or future replacement', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(50_000);
  const old = { lat: 51, lon: -1, accuracyMeters: 10, recordedAt: 34_999 };
  const fresh = { lat: 52, lon: -2, accuracyMeters: 12, recordedAt: 49_999 };
  const refresh = jest.fn().mockResolvedValueOnce(fresh).mockResolvedValueOnce(old)
    .mockResolvedValueOnce({ ...fresh, recordedAt: 50_001 }).mockResolvedValueOnce(null);
  await expect(resolveFreshRouteOrigin(old, refresh)).resolves.toBe(fresh);
  await expect(resolveFreshRouteOrigin(old, refresh)).resolves.toBeNull();
  await expect(resolveFreshRouteOrigin(null, refresh)).resolves.toBeNull();
  await expect(resolveFreshRouteOrigin(null, refresh)).resolves.toBeNull();
});
