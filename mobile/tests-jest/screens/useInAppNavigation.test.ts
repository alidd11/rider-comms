import { Alert, Platform } from 'react-native';
import * as Location from 'expo-location';
import { act, renderHook } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import type { RiderCommsClient } from '../../src/api/client';
import type { InAppNavigationRoute } from '../../src/api/directions';
import type { NavigationTarget } from '../../src/navigationLinks';
import {
  NAV_GPS_PERMISSION_NOTICE,
  NAV_GPS_STALE_AFTER_MS,
  NAV_GPS_STALE_NOTICE,
  NAV_GPS_WEAK_NOTICE,
} from '../../src/navigationGpsHealth';
import { FASTER_ROUTE_CHECK_MS, parseRideHistory, rideHistoryStorageKey } from '@rider-comms/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { saveGuidedRideHistory } from '../../src/ride/rideHistory';
import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
import { FOREGROUND_ONLY_NAVIGATION_NOTICE, NAVIGATION_KEEP_AWAKE_TAG, useInAppNavigation } from '../../src/screens/useInAppNavigation';
import { useHazardReports } from '../../src/screens/useHazardReports';
import { useNavigationSummary } from '../../src/screens/useNavigationSummary';
import type { HazardReport } from '@rider-comms/shared';
import { CURATED_ROUTES } from '../../src/routes/curatedRoutes';

const mockSpeakNavigationPrompt = jest.fn();
const mockStopNavigationPrompt = jest.fn(async () => undefined);

jest.mock('../../src/audio/navigationSpeech', () => ({
  speakNavigationPrompt: (...args: unknown[]) => mockSpeakNavigationPrompt(...args),
  stopNavigationPrompt: () => mockStopNavigationPrompt(),
}));

// mapMarkers pulls in react-native-maps and several UI components; the hook
// only needs its bearing helper, so swap the module for that alone.
jest.mock('../../src/screens/mapMarkers', () => ({
  bearingDegrees: () => 0,
}));

type PositionCallback = (position: {
  timestamp: number;
  coords: { latitude: number; longitude: number; accuracy: number | null; speed: number | null; heading: number | null };
}) => void;

const mockWatchNavigationLocation = jest.fn();
const mockGetForegroundPermissionsAsync = jest.fn();
const mockAcquireNavigationAudioSession = jest.fn(async () => undefined);
const mockReleaseNavigationAudioSession = jest.fn(async () => undefined);

const mockActivateKeepAwake = jest.fn(async (_tag: string) => undefined);
const mockDeactivateKeepAwake = jest.fn(async (_tag: string) => undefined);
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: (tag: string) => mockActivateKeepAwake(tag),
  deactivateKeepAwake: (tag: string) => mockDeactivateKeepAwake(tag),
}));

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: (...args: unknown[]) => mockGetForegroundPermissionsAsync(...args),
  Accuracy: { High: 4 },
}));

jest.mock('../../src/navigationLocationStream', () => ({
  watchNavigationLocation: (...args: unknown[]) => mockWatchNavigationLocation(...args),
}));

jest.mock('../../src/audio/audioSession', () => ({
  acquireNavigationAudioSession: () => mockAcquireNavigationAudioSession(),
  releaseNavigationAudioSession: () => mockReleaseNavigationAudioSession(),
}));

// Three steps near 51.5N: north 222m, east ~208m, north 222m to the
// destination. 0.0001 degrees of latitude is ~11m.
const ROUTE: InAppNavigationRoute = {
  coordinates: [
    { lat: 51.5, lon: -0.1 },
    { lat: 51.502, lon: -0.1 },
    { lat: 51.502, lon: -0.097 },
    { lat: 51.504, lon: -0.097 },
  ],
  distanceMeters: 652,
  durationSeconds: 90,
  steps: [
    {
      instruction: 'Head north on Mill Lane',
      distanceMeters: 222,
      durationSeconds: 30,
      start: { lat: 51.5, lon: -0.1 },
      end: { lat: 51.502, lon: -0.1 },
      coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.502, lon: -0.1 }],
    },
    {
      instruction: 'Turn right onto High Street',
      maneuver: 'turn-right',
      distanceMeters: 208,
      durationSeconds: 30,
      start: { lat: 51.502, lon: -0.1 },
      end: { lat: 51.502, lon: -0.097 },
      coordinates: [{ lat: 51.502, lon: -0.1 }, { lat: 51.502, lon: -0.097 }],
    },
    {
      instruction: 'Turn left onto Station Road',
      maneuver: 'turn-left',
      distanceMeters: 222,
      durationSeconds: 30,
      start: { lat: 51.502, lon: -0.097 },
      end: { lat: 51.504, lon: -0.097 },
      coordinates: [{ lat: 51.502, lon: -0.097 }, { lat: 51.504, lon: -0.097 }],
    },
  ],
};

const DESTINATION: NavigationTarget = { lat: 51.504, lon: -0.097, label: 'Cafe' };

function fakeMap() {
  return {
    fitToCoordinates: jest.fn(),
    animateCamera: jest.fn(),
    setCamera: jest.fn(),
  };
}

interface Props {
  client: { getDrivingRoute: jest.Mock; getCyclingRoute?: jest.Mock; getNearbyHazards?: jest.Mock };
  hazardLocationRef?: { current: { lat: number; lon: number } | null };
  mode?: 'drive' | 'cycle';
  mapRef: { current: ReturnType<typeof fakeMap> | null };
  mapReady: boolean;
  reduceMotionEnabled: boolean;
  currentLocation: { lat: number; lon: number } | null;
  currentLocationAccuracyRef: { current: number | null };
  requestCurrentLocation: jest.Mock;
  setCurrentLocation: jest.Mock;
  setSelectedPlace: jest.Mock;
  setNavigationTarget: jest.Mock;
  setSelectedHazardId: jest.Mock;
  navigationBannerHeight?: number;
  navigationSummaryHeight?: number;
  routeAvoidance?: { highways: boolean; tolls: boolean; ferries: boolean };
}

const INSETS = { top: 44, bottom: 34 };
const SPACING = { sm: 8, md: 16 };

async function renderNavigation(overrides: Partial<Props> = {}) {
  const props: Props = {
    client: { getDrivingRoute: jest.fn(async () => ROUTE) },
    mapRef: { current: fakeMap() },
    mapReady: true,
    reduceMotionEnabled: false,
    currentLocation: { lat: 51.5, lon: -0.1 },
    currentLocationAccuracyRef: { current: null },
    requestCurrentLocation: jest.fn(async () => ({ lat: 51.5, lon: -0.1, accuracyMeters: 5 })),
    setCurrentLocation: jest.fn(),
    setSelectedPlace: jest.fn(),
    setNavigationTarget: jest.fn(),
    setSelectedHazardId: jest.fn(),
    ...overrides,
  };

  return { props, ...await renderHook(
    (p: Props) => {
      const hazardLocationRef = p.hazardLocationRef ?? { current: null };
      const { hazards } = useHazardReports(p.client as unknown as RiderCommsClient, Boolean(p.hazardLocationRef),
        hazardLocationRef, p.requestCurrentLocation);
      const navigation = useInAppNavigation(
        p.client as unknown as RiderCommsClient,
        p.mapRef as never,
        p.mapReady,
        p.reduceMotionEnabled,
        INSETS,
        SPACING,
        800,
        p.navigationBannerHeight ?? 96,
        p.navigationSummaryHeight ?? 72,
        'km',
        p.currentLocation,
        p.currentLocationAccuracyRef,
        p.requestCurrentLocation,
        p.setCurrentLocation,
        p.setSelectedPlace,
        p.setNavigationTarget,
        p.setSelectedHazardId,
        p.routeAvoidance,
        true,
        p.mode,
      );
      const { navigationRoadAlerts } = useNavigationSummary(navigation.activeRoute, navigation.navigationStepIndex,
        navigation.navigationDestination, hazardLocationRef.current, navigation.navigationNotice, hazards, 5);
      return { ...navigation, navigationRoadAlerts };
    },
    { initialProps: props },
  ) };
}

let mockRemove: jest.Mock;

function lastPositionCallback(): PositionCallback {
  const calls = mockWatchNavigationLocation.mock.calls;
  return calls[calls.length - 1]![0] as PositionCallback;
}

async function sendFix(lat: number, lon: number, speed: number | null = 8, heading: number | null = 0, accuracy: number | null = 5, timestamp = Date.now()) {
  await act(async () => {
    lastPositionCallback()({ timestamp, coords: { latitude: lat, longitude: lon, accuracy, speed, heading } });
  });
}

async function startNavigation(overrides: Partial<Props> = {}) {
  const rendered = await renderNavigation(overrides);
  await act(async () => {
    await rendered.result.current.startInAppNavigation(DESTINATION, { preview: false });
  });
  return rendered;
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockSpeakNavigationPrompt.mockClear();
  mockStopNavigationPrompt.mockClear();
  mockRemove = jest.fn();
  mockWatchNavigationLocation.mockReset();
  mockWatchNavigationLocation.mockImplementation(async () => ({ background: true, remove: mockRemove }));
  mockAcquireNavigationAudioSession.mockClear();
  mockReleaseNavigationAudioSession.mockClear();
  mockGetForegroundPermissionsAsync.mockReset();
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: true });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('starts navigation from the current location and announces the first step', async () => {
  const { result, props } = await startNavigation();

  expect(props.client.getDrivingRoute).toHaveBeenCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, { highways: false, tolls: false, ferries: false });
  expect(props.requestCurrentLocation).not.toHaveBeenCalled();
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(result.current.navigationDestination).toBe(DESTINATION);
  expect(result.current.navigationStepIndex).toBe(0);
  expect(result.current.currentNavigationStep).toBe(ROUTE.steps[0]);
  expect(result.current.navigationLoading).toBe(false);
  expect(result.current.navigationFollowing).toBe(true);
  expect(props.setSelectedPlace).toHaveBeenCalledWith(null);
  expect(props.setNavigationTarget).toHaveBeenCalledWith(null);
  expect(props.setSelectedHazardId).toHaveBeenCalledWith(null);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Head north on Mill Lane');
  expect(props.mapRef.current!.animateCamera).toHaveBeenCalled();
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(1);
  expect(mockAcquireNavigationAudioSession).toHaveBeenCalledTimes(1);
});

test('a long first road says how far it goes', async () => {
  const longRoute = { ...ROUTE, steps: [{ ...ROUTE.steps[0]!, distanceMeters: 19_312 }, ...ROUTE.steps.slice(1)] };
  await startNavigation({ client: { getDrivingRoute: jest.fn(async () => longRoute) } as never });
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Head north on Mill Lane. Continue for 19 km.');
});

test('keeps the screen on while navigating, and lets it sleep again after', async () => {
  mockActivateKeepAwake.mockClear();
  mockDeactivateKeepAwake.mockClear();
  mockActivateKeepAwake.mockRejectedValueOnce(new Error('unavailable'));
  const { result } = await startNavigation();
  expect(mockActivateKeepAwake).toHaveBeenCalledWith(NAVIGATION_KEEP_AWAKE_TAG);
  expect(mockDeactivateKeepAwake).not.toHaveBeenCalled();
  await act(async () => { result.current.finishInAppNavigation(); });
  expect(mockDeactivateKeepAwake).toHaveBeenCalledWith(NAVIGATION_KEEP_AWAKE_TAG);
});

test('asks for a location fix when none is known, and stops if none is available', async () => {
  const requestCurrentLocation = jest.fn(async () => null);
  const { result, props } = await startNavigation({ currentLocation: null, requestCurrentLocation });

  expect(requestCurrentLocation).toHaveBeenCalledWith(true);
  expect(props.client.getDrivingRoute).not.toHaveBeenCalled();
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationLoading).toBe(false);
});

test.each([
  [
    new ApiError(503, { error: 'directions_not_configured' }),
    'Navigation isn’t available right now. Try again or open the destination in Apple Maps.',
  ],
  [new ApiError(404, { error: 'directions_no_route' }), 'No driving route was found for that destination.'],
  [
    new ApiError(500, { error: 'upstream_failed' }),
    'Couldn’t plan that route. Try again or choose another navigation app.',
  ],
  [
    new Error('network down'),
    'Couldn’t plan that route. Try again or choose another navigation app.',
  ],
])('maps a route failure (%p) to a user-facing alert', async (error, message) => {
  const client = { getDrivingRoute: jest.fn(async () => { throw error; }) };
  const { result, props } = await startNavigation({ client });

  expect(Alert.alert).toHaveBeenCalledWith('Couldn’t start navigation', message);
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationLoading).toBe(false);
  expect(props.setSelectedPlace).not.toHaveBeenCalled();
  expect(mockWatchNavigationLocation).not.toHaveBeenCalled();
});

test('keeps the existing Android fallback choices when directions are unavailable', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const client = {
      getDrivingRoute: jest.fn(async () => { throw new ApiError(503, { error: 'directions_not_configured' }); }),
    };
    await startNavigation({ client });
    expect(Alert.alert).toHaveBeenCalledWith(
      'Couldn’t start navigation',
      'Rider Comms navigation isn’t available right now. Choose Google Maps, Waze or Apple Maps in Settings → Map & navigation.',
    );
  } finally {
    platform.restore();
  }
});

test('a GPS fix updates location, accuracy and speed', async () => {
  const { result, props } = await startNavigation();

  await sendFix(51.5005, -0.1, 7.5);

  expect(props.setCurrentLocation).toHaveBeenLastCalledWith(expect.objectContaining({ lat: 51.5005, lon: -0.1 }));
  expect(props.setCurrentLocation).toHaveBeenLastCalledWith(expect.objectContaining({ accuracyMeters: 5 }));
  expect(result.current.navigationSpeedMps).toBe(7.5);

  await act(async () => { jest.advanceTimersByTime(1); });
  await sendFix(51.5006, -0.1, -1);
  expect(result.current.navigationSpeedMps).toBeNull();
});

test('speaks staged distance prompts for the upcoming turn once per stage', async () => {
  await startNavigation();
  mockSpeakNavigationPrompt.mockClear();

  // ~222m to the turn: stage 1.
  await sendFix(51.5, -0.1);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledTimes(1);
  expect(mockSpeakNavigationPrompt.mock.calls[0]![0]).toMatch(/^In .*turn right onto High Street$/);

  // Still stage 1: no repeat.
  await sendFix(51.5001, -0.1);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledTimes(1);

  // ~89m to the turn: stage 2.
  await sendFix(51.5012, -0.1);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledTimes(2);
  expect(mockSpeakNavigationPrompt.mock.calls[1]![0]).toMatch(/^In .*turn right onto High Street$/);
});

test('advances steps as the rider reaches each maneuver, and arrives at the destination', async () => {
  const { result } = await startNavigation();

  await sendFix(51.502, -0.1);
  expect(result.current.navigationStepIndex).toBe(1);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Turn right onto High Street');

  await sendFix(51.502, -0.097);
  expect(result.current.navigationStepIndex).toBe(2);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Turn left onto Station Road');
  // Advancing a step must not re-subscribe the GPS watcher.
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(1);

  mockSpeakNavigationPrompt.mockClear();
  await sendFix(51.5039, -0.097);

  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationDestination).toBeNull();
  expect(result.current.navigationStepIndex).toBe(0);
  expect(result.current.navigationNotice).toBe('You’ve arrived.');
  expect(mockStopNavigationPrompt).toHaveBeenCalled();
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('You’ve arrived.');
  expect(mockRemove).toHaveBeenCalled();
});

test('parked close to the destination, not on its end point, still arrives', async () => {
  const { result } = await startNavigation();
  await sendFix(51.502, -0.1);
  await sendFix(51.502, -0.097);
  expect(result.current.navigationStepIndex).toBe(2);
  // About 90 m short, still moving: not yet.
  await sendFix(51.5032, -0.097, 6);
  await act(async () => { jest.advanceTimersByTime(20_000); });
  await sendFix(51.5032, -0.097, 6);
  expect(result.current.activeRoute).not.toBeNull();
  // Stopped there: after 15 seconds, arrived.
  await sendFix(51.5032, -0.097, 0);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5032, -0.097, 0);
  expect(result.current.activeRoute).not.toBeNull();
  await act(async () => { jest.advanceTimersByTime(6_000); });
  await sendFix(51.5032, -0.097, 0);
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationNotice).toBe('You’ve arrived.');
});

test('stopped close by on a poor fix keeps guiding', async () => {
  const { result } = await startNavigation();
  await sendFix(51.502, -0.1);
  await sendFix(51.502, -0.097);
  await sendFix(51.5032, -0.097, 0, 0, 80);
  await act(async () => { jest.advanceTimersByTime(30_000); });
  await sendFix(51.5032, -0.097, 0, 0, 80);
  expect(result.current.activeRoute).not.toBeNull();
});

test('arriving shows the ride time and the distance actually ridden, until dismissed', async () => {
  const { result } = await startNavigation();
  expect(result.current.navigationArrival).toBeNull();
  await act(async () => { jest.advanceTimersByTime(60_000); });
  await sendFix(51.5, -0.1);
  await sendFix(51.502, -0.1);
  await sendFix(51.502, -0.097);
  await act(async () => { jest.advanceTimersByTime(5 * 60_000); });
  await sendFix(51.5039, -0.097);

  const arrival = result.current.navigationArrival!;
  expect(arrival.label).toBe(DESTINATION.label ?? null);
  expect(arrival.seconds).toBe(6 * 60);
  // 222 m north, 208 m east, 211 m north again.
  expect(arrival.distanceMeters).toBeGreaterThan(600);
  expect(arrival.distanceMeters).toBeLessThan(680);

  await act(async () => { result.current.dismissNavigationArrival(); });
  expect(result.current.navigationArrival).toBeNull();
});

test('colours slow and jammed traffic on the line, and drops it behind the rider', async () => {
  const withTraffic: InAppNavigationRoute = { ...ROUTE, traffic: [{ startIndex: 0, endIndex: 1, speed: 'slow' }, { startIndex: 2, endIndex: 3, speed: 'jam' }] };
  const client = { getDrivingRoute: jest.fn(async () => withTraffic) };
  const { result } = await startNavigation({ client: client as never });
  expect(result.current.navigationTrafficLines.map((stretch) => stretch.speed)).toEqual(['slow', 'jam']);
  // Past the slow stretch (222 m up Mill Lane and round the corner): only the jam is left.
  await sendFix(51.5, -0.1);
  await sendFix(51.502, -0.1);
  await sendFix(51.502, -0.0985);
  expect(result.current.navigationTrafficLines.map((stretch) => stretch.speed)).toEqual(['jam']);
  await act(async () => { result.current.finishInAppNavigation(); });
  expect(result.current.navigationTrafficLines).toEqual([]);
});

test('stopping a route early shows no arrival card', async () => {
  const { result } = await startNavigation();
  await sendFix(51.5, -0.1);
  await act(async () => { result.current.finishInAppNavigation(); });
  expect(result.current.navigationArrival).toBeNull();
});

test('muting silences prompts and stops speech without re-subscribing GPS', async () => {
  const { result } = await startNavigation();
  mockStopNavigationPrompt.mockClear();
  mockSpeakNavigationPrompt.mockClear();

  await act(async () => {
    result.current.setNavigationMuted(true);
  });
  expect(mockStopNavigationPrompt).toHaveBeenCalled();

  await sendFix(51.5, -0.1);
  await sendFix(51.502, -0.1);

  expect(result.current.navigationStepIndex).toBe(1);
  expect(mockSpeakNavigationPrompt).not.toHaveBeenCalled();
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(1);
});

test('shows the ways there before Start, and starts the one chosen', async () => {
  const twisty: InAppNavigationRoute = { ...ROUTE, durationSeconds: 400, steps: ROUTE.steps.slice(1) };
  const client = { getDrivingRoute: jest.fn(async () => ({ ...twisty, alternatives: [{ ...ROUTE, alternatives: [] }] })) };
  const rendered = await renderNavigation({ client: client as never });
  const { result } = rendered;
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });

  // No guidance yet: the preview, on the fastest way (Google's second here).
  expect(result.current.activeRoute).toBeNull();
  const preview = result.current.routePreview!;
  expect(preview.target).toBe(DESTINATION);
  expect(preview.choices.map((choice) => choice.label)).toEqual(['Alternative', 'Fastest']);
  expect(preview.index).toBe(1);
  expect(preview.routes.every((route) => !('alternatives' in route))).toBe(true);
  expect(mockWatchNavigationLocation).not.toHaveBeenCalled();

  await act(async () => { result.current.chooseRoutePreview(0); });
  expect(result.current.routePreview?.index).toBe(0);
  // One that doesn't exist changes nothing.
  await act(async () => { result.current.chooseRoutePreview(5); });
  expect(result.current.routePreview?.index).toBe(0);

  await act(async () => { result.current.chooseRoutePreview(1); });
  expect(result.current.routePreview?.index).toBe(1);
  // Start within the same render batch still follows the newly chosen route.
  await act(async () => {
    result.current.chooseRoutePreview(0);
    result.current.startRoutePreview();
  });
  expect(result.current.routePreview).toBeNull();
  expect(result.current.activeRoute?.steps).toEqual(twisty.steps);
  expect(result.current.activeRoute).not.toHaveProperty('alternatives');
  expect(result.current.navigationStepIndex).toBe(0);
  // Nothing to start once it has gone.
  const current = result.current.activeRoute;
  await act(async () => { result.current.startRoutePreview(); });
  expect(result.current.activeRoute).toBe(current);
});

test('re-plans the preview with new avoid settings, and leaves it be when none comes back', async () => {
  const noMotorway: InAppNavigationRoute = { ...ROUTE, durationSeconds: 700 };
  const client = { getDrivingRoute: jest.fn()
    .mockResolvedValueOnce({ ...ROUTE, alternatives: [noMotorway] })
    .mockResolvedValueOnce(noMotorway)
    .mockRejectedValueOnce(new Error('directions_no_route')) };
  const { result } = await renderNavigation({ client: client as never });
  // Nothing to re-plan before there is a preview.
  await act(async () => { expect(await result.current.replanRoutePreview({ highways: true, tolls: false, ferries: false })).toBe(false); });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  const avoid = { highways: true, tolls: false, ferries: false };
  let ok = false;
  await act(async () => { ok = await result.current.replanRoutePreview(avoid); });
  expect(ok).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, avoid);
  expect(result.current.routePreview?.routes).toEqual([noMotorway]);
  expect(result.current.routePreview?.index).toBe(0);
  expect(result.current.navigationLoading).toBe(false);

  await act(async () => { ok = await result.current.replanRoutePreview({ ...avoid, ferries: true }); });
  expect(ok).toBe(false);
  expect(result.current.routePreview?.routes).toEqual([noMotorway]);
  expect(result.current.navigationLoading).toBe(false);
});

test('a riding style asks again off motorways and shows the bendiest way, for this trip only', async () => {
  const straight = Array.from({ length: 40 }, (_, i) => ({ lat: 51.5 + i * 0.001, lon: -0.1 }));
  const zigzag = Array.from({ length: 40 }, (_, i) => ({ lat: 51.5 + i * 0.001, lon: -0.1 + (i % 2) * 0.0008 }));
  const quick: InAppNavigationRoute = { ...ROUTE, durationSeconds: 600, coordinates: straight };
  const bendy: InAppNavigationRoute = { ...ROUTE, durationSeconds: 900, coordinates: zigzag };
  const client = { getDrivingRoute: jest.fn()
    .mockResolvedValueOnce(quick)
    .mockResolvedValueOnce({ ...quick, alternatives: [bendy] })
    .mockRejectedValueOnce(new Error('directions_no_route')) };
  const { result } = await renderNavigation({ client: client as never, routeAvoidance: { highways: false, tolls: true, ferries: false } });
  await act(async () => { expect(await result.current.setRoutePreviewStyle('twisty')).toBe(false); });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  expect(result.current.routePreview?.style).toBe('fastest');
  // The same style again asks nothing.
  await act(async () => { expect(await result.current.setRoutePreviewStyle('fastest')).toBe(false); });
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(1);

  let ok = false;
  await act(async () => { ok = await result.current.setRoutePreviewStyle('twisty'); });
  expect(ok).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, { highways: true, tolls: true, ferries: false });
  expect(result.current.routePreview?.style).toBe('twisty');
  expect(result.current.routePreview?.index).toBe(1);

  // None that way: the style and the routes stay as they were.
  await act(async () => { ok = await result.current.setRoutePreviewStyle('no_motorways'); });
  expect(ok).toBe(false);
  expect(result.current.routePreview?.style).toBe('twisty');
  expect(result.current.routePreview?.routes).toHaveLength(2);
});

test('closing the route preview starts nothing; without a preview the fastest starts at once', async () => {
  const slower: InAppNavigationRoute = { ...ROUTE, durationSeconds: 900 };
  const client = { getDrivingRoute: jest.fn(async () => ({ ...slower, alternatives: [ROUTE] })) };
  const { result } = await renderNavigation({ client: client as never });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  expect(result.current.routePreview).not.toBeNull();
  await act(async () => { result.current.closeRoutePreview(); });
  expect(result.current.routePreview).toBeNull();
  expect(result.current.activeRoute).toBeNull();

  await act(async () => { await result.current.startInAppNavigation(DESTINATION, { preview: false }); });
  expect(result.current.routePreview).toBeNull();
  expect(result.current.activeRoute?.durationSeconds).toBe(ROUTE.durationSeconds);
});

test('switches to a faster route found in live traffic, and says so', async () => {
  const slow: InAppNavigationRoute = { ...ROUTE, durationSeconds: 2700, steps: ROUTE.steps.map((step) => ({ ...step, durationSeconds: 900 })) };
  const faster: InAppNavigationRoute = { ...ROUTE, durationSeconds: 1500, steps: ROUTE.steps.map((step) => ({ ...step, durationSeconds: 500 })) };
  const client = {
    getDrivingRoute: jest.fn()
      .mockResolvedValueOnce(slow)
      .mockRejectedValueOnce(new Error('no signal'))
      .mockResolvedValueOnce({ ...slow, durationSeconds: 2600 })
      .mockResolvedValueOnce(faster),
  };
  const { result } = await startNavigation({ client: client as never });
  await sendFix(51.5, -0.1);
  mockSpeakNavigationPrompt.mockClear();

  // No answer, then a route that saves too little: stay put.
  await act(async () => { await jest.advanceTimersByTimeAsync(FASTER_ROUTE_CHECK_MS); });
  await act(async () => { await jest.advanceTimersByTimeAsync(FASTER_ROUTE_CHECK_MS); });
  expect(result.current.activeRoute).toBe(slow);
  expect(mockSpeakNavigationPrompt).not.toHaveBeenCalled();

  await act(async () => { await jest.advanceTimersByTimeAsync(FASTER_ROUTE_CHECK_MS); });
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, expect.anything());
  expect(result.current.activeRoute).toBe(faster);
  // (The test sends no GPS for 15 minutes, so the card's notice has moved
  // on to the lost-signal warning by now; what was said is what counts.)
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith(expect.stringMatching(/^Faster route found\. Saves \d+ min\.$/));
});

test('finds stops along the rest of the route and routes through one until the rider gets there', async () => {
  const viaRoute: InAppNavigationRoute = { ...ROUTE, durationSeconds: 400 };
  const client = {
    getDrivingRoute: jest.fn().mockResolvedValueOnce(ROUTE).mockResolvedValueOnce(viaRoute).mockRejectedValueOnce(new Error('no signal')),
    searchAlongRoute: jest.fn(async () => ({ places: [
      { id: 'far', name: 'BP', address: '', lat: 51.503, lon: -0.097, travelSeconds: 900 },
      { id: 'near', name: 'Shell', address: '', lat: 51.502, lon: -0.099, travelSeconds: 100 },
    ] })),
  };
  const { result } = await startNavigation({ client: client as never });
  await sendFix(51.5, -0.1);

  let stops: Awaited<ReturnType<typeof result.current.findStopsOnTheWay>> = [];
  await act(async () => { stops = await result.current.findStopsOnTheWay('petrol station'); });
  expect(client.searchAlongRoute).toHaveBeenCalledWith('petrol station', expect.arrayContaining([{ lat: 51.5, lon: -0.1 }]));
  expect(stops.map((stop) => stop.place.name)).toEqual(['Shell', 'BP']);

  mockSpeakNavigationPrompt.mockClear();
  let added = false;
  await act(async () => { added = await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Shell' }); });
  expect(added).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, expect.anything(), { lat: 51.502, lon: -0.099, label: 'Shell' });
  expect(result.current.activeRoute).toBe(viaRoute);
  expect(result.current.navigationStop).toEqual({ lat: 51.502, lon: -0.099, label: 'Shell' });
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Stop added: Shell.');

  // Reaching it says so and clears it.
  await sendFix(51.502, -0.099);
  expect(result.current.navigationStop).toBeNull();
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('You’ve reached Shell.');

  // A stop that can't be routed leaves things as they were.
  await act(async () => { added = await result.current.addNavigationStop({ lat: 51.503, lon: -0.097, name: 'BP' }); });
  expect(added).toBe(false);
  expect(result.current.navigationStop).toBeNull();
  expect(result.current.navigationNotice).toBe('Couldn’t add that stop. Try again.');
});

test('does not offer or add the destination as a stop in preview or guidance', async () => {
  const destination = { ...DESTINATION, label: 'Esso' };
  const exact = { ...destination, id: 'exact', name: 'Esso station', address: '', travelSeconds: 100 };
  const near = { ...exact, id: 'near', name: ' ESSO ', lat: destination.lat - 0.0001 };
  const otherBranch = { ...exact, id: 'other', name: 'Esso', lat: 51.502, lon: -0.099 };
  const client = {
    getDrivingRoute: jest.fn().mockResolvedValue(ROUTE),
    searchAlongRoute: jest.fn(async () => ({ places: [exact, near, otherBranch] })),
  };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startInAppNavigation(destination); });
  expect(result.current.routePreview).not.toBeNull();

  for (const phase of ['preview', 'guidance']) {
    if (phase === 'guidance') await act(async () => { result.current.startRoutePreview(); });
    await act(async () => {
      const stops = await result.current.findStopsOnTheWay('petrol station');
      expect(stops.map((stop) => stop.place.id)).toEqual(['other']);
      expect(await result.current.addNavigationStop(exact)).toBe(false);
      expect(await result.current.addNavigationStop(near)).toBe(false);
    });
  }
  expect(result.current.activeRoute).not.toBeNull();
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(1);
  expect(result.current.navigationStops).toEqual([]);
});

test('adds a stop before Start: searched along the way shown, kept through styles, and into navigation', async () => {
  const quick: InAppNavigationRoute = { ...ROUTE, durationSeconds: 600 };
  const viaShell: InAppNavigationRoute = { ...ROUTE, durationSeconds: 700 };
  const shell = { lat: 51.502, lon: -0.099, label: 'Shell' };
  const client = {
    getDrivingRoute: jest.fn()
      .mockResolvedValueOnce(quick) // the preview
      .mockResolvedValueOnce(viaShell) // through Shell
      .mockResolvedValueOnce(viaShell) // Twisty, still through Shell
      .mockRejectedValueOnce(new Error('directions_no_route')) // a stop that can't be routed
      .mockResolvedValueOnce(quick) // Shell taken out
      .mockResolvedValueOnce(viaShell), // Shell again
    searchAlongRoute: jest.fn(async () => ({ places: [{ id: 'near', name: 'Shell', address: '', lat: 51.502, lon: -0.099, travelSeconds: 100 }] })),
  };
  const { result } = await renderNavigation({ client: client as never });
  // Nothing to take out before there is a preview.
  await act(async () => { expect(await result.current.removeRoutePreviewStop()).toBe(false); });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  expect(result.current.routePreview?.stop).toBeNull();

  let stops: Awaited<ReturnType<typeof result.current.findStopsOnTheWay>> = [];
  await act(async () => { stops = await result.current.findStopsOnTheWay('petrol station'); });
  // The whole of the way shown, from where it starts.
  expect(client.searchAlongRoute).toHaveBeenCalledWith('petrol station', quick.coordinates);
  expect(stops.map((stop) => stop.place.name)).toEqual(['Shell']);

  let ok = false;
  await act(async () => { ok = await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Shell' }); });
  expect(ok).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, expect.anything(), shell);
  expect(result.current.routePreview?.stop).toEqual(shell);
  expect(result.current.routePreview?.routes).toEqual([viaShell]);
  expect(result.current.activeRoute).toBeNull();

  await act(async () => { ok = await result.current.setRoutePreviewStyle('twisty'); });
  expect(ok).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, expect.objectContaining({ highways: true }), shell);
  expect(result.current.routePreview?.stop).toEqual(shell);

  // One that can't be routed: told so, and the preview stays as it was.
  await act(async () => { ok = await result.current.addNavigationStop({ lat: 51.6, lon: -0.2, name: 'BP' }); });
  expect(ok).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith('Couldn’t add that stop', 'The route shown is unchanged. Try again.');
  expect(result.current.routePreview?.stop).toEqual(shell);

  await act(async () => { ok = await result.current.removeRoutePreviewStop(); });
  expect(ok).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, expect.anything());
  expect(result.current.routePreview?.stop).toBeNull();

  await act(async () => { await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Shell' }); });
  await act(async () => { result.current.startRoutePreview(); });
  expect(result.current.activeRoute).toBe(viaShell);
  // Navigation goes on through it until the rider gets there.
  expect(result.current.navigationStop).toEqual(shell);
});

test('a stop still being asked for when navigation starts fails quietly', async () => {
  let answer: (route: InAppNavigationRoute) => void = () => undefined;
  const client = {
    getDrivingRoute: jest.fn()
      .mockResolvedValueOnce(ROUTE)
      .mockImplementationOnce(() => new Promise<InAppNavigationRoute>((resolve) => { answer = resolve; }))
      .mockResolvedValueOnce(ROUTE),
  };
  const { result } = await renderNavigation({ client: client as never });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  let adding: Promise<boolean> = Promise.resolve(true);
  await act(async () => { adding = result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Shell' }); });
  // Moving: MapScreen starts the route shown while Google is still asked.
  await act(async () => { result.current.startRoutePreview(); });
  let added = true;
  await act(async () => { answer({ ...ROUTE, durationSeconds: 1 }); added = await adding; });
  expect(added).toBe(false);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(result.current.activeRoute).toBe(ROUTE);

  // Taking a stop out that can't be routed, while still choosing, says so.
  await act(async () => { result.current.finishInAppNavigation(false); });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  (client.getDrivingRoute as jest.Mock).mockResolvedValueOnce(ROUTE);
  await act(async () => { await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Shell' }); });
  (client.getDrivingRoute as jest.Mock).mockRejectedValueOnce(new Error('no signal'));
  let removed = true;
  await act(async () => { removed = await result.current.removeRoutePreviewStop(); });
  expect(removed).toBe(false);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(result.current.routePreviewStopIssue).toEqual({
    action: 'remove', index: 0, message: 'Couldn’t remove the stop. The route shown is unchanged. Try again.',
  });
  expect(result.current.routePreview?.stop?.label).toBe('Shell');
  await act(async () => { result.current.dismissRoutePreviewStopIssue(); });
  expect(result.current.routePreviewStopIssue).toBeNull();
});

test('a stop not wanted after all is skipped: the route goes straight on from here', async () => {
  const viaShell: InAppNavigationRoute = { ...ROUTE, durationSeconds: 700 };
  const direct: InAppNavigationRoute = { ...ROUTE, durationSeconds: 500 };
  const client = {
    getDrivingRoute: jest.fn()
      .mockResolvedValueOnce(ROUTE)
      .mockResolvedValueOnce(viaShell)
      .mockRejectedValueOnce(new Error('no signal'))
      .mockResolvedValueOnce(direct),
  };
  const { result } = await startNavigation({ client: client as never });
  // Nothing to skip yet.
  await act(async () => { expect(await result.current.skipNavigationStop()).toBe(false); });
  await sendFix(51.5, -0.1);
  await act(async () => { await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Shell' }); });
  expect(result.current.navigationStop?.label).toBe('Shell');

  // No answer: the stop stays, and the rider is told.
  let skipped = true;
  await act(async () => { skipped = await result.current.skipNavigationStop(); });
  expect(skipped).toBe(false);
  expect(result.current.navigationStop?.label).toBe('Shell');
  expect(result.current.navigationNotice).toBe('Couldn’t skip that stop. Try again.');

  mockSpeakNavigationPrompt.mockClear();
  await act(async () => { skipped = await result.current.skipNavigationStop(); });
  expect(skipped).toBe(true);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, expect.anything());
  expect(result.current.navigationStop).toBeNull();
  expect(result.current.activeRoute).toBe(direct);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Skipped Shell.');
});

test('finding or adding stops needs a route and a position', async () => {
  const { result } = await renderNavigation({ currentLocation: null });
  let stops: unknown[] = ['x'];
  let added = true;
  await act(async () => {
    stops = await result.current.findStopsOnTheWay('cafe');
    added = await result.current.addNavigationStop({ lat: 1, lon: 1, name: 'X' });
  });
  expect(stops).toEqual([]);
  expect(added).toBe(false);
});

test('reroutes only after staying off route for the grace period', async () => {
  const rerouted: InAppNavigationRoute = { ...ROUTE, steps: ROUTE.steps.slice(1) };
  const client = { getDrivingRoute: jest.fn().mockResolvedValueOnce(ROUTE).mockResolvedValueOnce(rerouted) };
  const { result } = await startNavigation({ client });

  // ~200m east of the first step's path.
  await sendFix(51.5005, -0.097);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  await sendFix(51.5005, -0.097);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(1);

  await act(async () => { jest.advanceTimersByTime(5_000); });
  mockSpeakNavigationPrompt.mockClear();
  await sendFix(51.5005, -0.097);

  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Rerouting.');
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith({ lat: 51.5005, lon: -0.097 }, DESTINATION, { highways: false, tolls: false, ferries: false });
  expect(result.current.activeRoute).toStrictEqual(rerouted);
  // A reroute takes Google's best way; it doesn't offer choices mid-ride.
  expect(result.current.routePreview).toBeNull();
  expect(result.current.navigationStepIndex).toBe(0);
  expect(result.current.navigationNotice).toBe('Route updated.');
  // The new route restarts the GPS feed, but the prompt audio session stays up.
  expect(mockReleaseNavigationAudioSession).not.toHaveBeenCalled();
  expect(mockAcquireNavigationAudioSession).toHaveBeenCalledTimes(1);
});

test.each(['late success', 'abort', 'HTTP 500'] as const)('iOS reroute keeps guidance independent of an overlapping nearby-hazard %s', async (outcome) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const origin = { lat: 51.5005, lon: -0.103 };
  const turn = { lat: 51.503, lon: -0.103 };
  const alternate: InAppNavigationRoute = {
    ...ROUTE,
    coordinates: [origin, turn, DESTINATION],
    steps: [
      { ...ROUTE.steps[0]!, start: origin, end: turn, coordinates: [origin, turn] },
      { ...ROUTE.steps[1]!, start: turn, end: DESTINATION, coordinates: [turn, DESTINATION] },
    ],
  };
  const hazard = (id: string, lon: number): HazardReport => ({
    id, lat: 51.5012, lon, type: 'road_closure', reportedBy: 'fixture',
    createdAt: Date.now(), expiresAt: Date.now() + 5 * 60_000, confirmations: 0, denials: 0,
  });
  const oldHazard = hazard('old-way', -0.1);
  const alternateHazard = hazard('alternate-way', origin.lon);
  let resolveOverlap!: (data: { hazards: HazardReport[] }) => void;
  let rejectOverlap!: (error: Error) => void;
  const overlap = new Promise<{ hazards: HazardReport[] }>((yes, no) => { resolveOverlap = yes; rejectOverlap = no; });
  const client = {
    getDrivingRoute: jest.fn().mockResolvedValueOnce(ROUTE).mockResolvedValueOnce(alternate),
    getNearbyHazards: jest.fn().mockReturnValueOnce(overlap).mockResolvedValue({ hazards: [oldHazard, alternateHazard, alternateHazard] }),
  };
  const hazardLocationRef = { current: { ...ROUTE.coordinates[0]! } };
  const { result } = await startNavigation({ client, hazardLocationRef,
    setCurrentLocation: jest.fn((fix) => { hazardLocationRef.current = fix; }) });
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(client.getNearbyHazards).toHaveBeenCalledTimes(1);

  await sendFix(origin.lat, origin.lon);
  await act(async () => { jest.advanceTimersByTime(11_000); });
  await sendFix(origin.lat, origin.lon);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
  expect(result.current.activeRoute).toBe(alternate);
  expect(result.current.navigationNotice).toBe('Route updated.');
  expect(result.current.navigationRoadAlerts).toEqual([]);
  expect(client.getNearbyHazards).toHaveBeenCalledTimes(1);

  await act(async () => {
    if (outcome === 'late success') resolveOverlap({ hazards: [oldHazard] });
    else rejectOverlap(outcome === 'HTTP 500' ? new ApiError(500, null) : Object.assign(new Error('aborted'), { name: 'AbortError' }));
  });
  expect(result.current.activeRoute).toBe(alternate);
  expect(result.current.navigationNotice).toBe('Route updated.');
  expect(result.current.navigationRoadAlerts).toEqual([]);

  // The regular nearby refresh stays independent, using fresh GPS rather
  // than making an extra route-corridor request on every route commit.
  await act(async () => { jest.advanceTimersByTime(49_000); });
  await sendFix(origin.lat + 0.0001, origin.lon);
  expect(client.getNearbyHazards).toHaveBeenCalledTimes(2);
  expect(client.getNearbyHazards).toHaveBeenLastCalledWith(origin.lat, origin.lon);
  expect(result.current.activeRoute).toBe(alternate);
  expect(result.current.navigationRoadAlerts.map(({ hazard: item }) => item.id)).toEqual(['alternate-way']);
  expect(mockSpeakNavigationPrompt.mock.calls.filter(([prompt]) => prompt === 'Rerouting.')).toHaveLength(1);
});

test.each(['ios', 'android'] as const)('%s handles a reliable parallel-street miss in the iOS corridor only', async (platform) => {
  jest.replaceProperty(Platform, 'OS', platform);
  const { props } = await startNavigation();

  // About 42 m east of the route: outside the iOS corridor on a 5 m fix,
  // but inside the old 60 m corridor.
  await sendFix(51.5005, -0.0994, 5, 0, 5);
  await act(async () => { jest.advanceTimersByTime(5_000); });
  await sendFix(51.5006, -0.0994, 5, 0, 5);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(1_000); });
  await sendFix(51.5007, -0.0994, 5, 0, 5);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(platform === 'ios' ? 2 : 1);
});

test.each([[5, 20], [0, 5]])('iOS keeps the wider corridor at speed %s or with accuracy %s', async (speed, accuracy) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { props } = await startNavigation();
  await sendFix(51.5005, -0.0994, speed, 0, accuracy);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5005, -0.0994, speed, 0, accuracy);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(1);
});

test('a fix too uncertain to judge (tunnel, tall buildings) never reroutes', async () => {
  const { props, result } = await startNavigation();

  // The same 200m-off position as above, but with 85m accuracy throughout.
  for (let i = 0; i < 4; i += 1) {
    await sendFix(51.5005, -0.097, 8, 0, 85);
    await act(async () => { jest.advanceTimersByTime(5_000); });
  }

  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(1);
  expect(result.current.navigationNotice).not.toBe('Rerouting…');
});

test('returning to the route resets the off-route grace timer', async () => {
  const { props } = await startNavigation();

  await sendFix(51.5005, -0.097);
  await act(async () => { jest.advanceTimersByTime(8_000); });
  await sendFix(51.5006, -0.1);
  await act(async () => { jest.advanceTimersByTime(8_000); });
  await sendFix(51.5005, -0.097);

  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(1);
});

test('shows a caution notice when a reroute request fails', async () => {
  const client = {
    getDrivingRoute: jest.fn().mockResolvedValueOnce(ROUTE).mockRejectedValueOnce(new Error('offline')),
  };
  const { result } = await startNavigation({ client });

  await sendFix(51.5005, -0.097);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5005, -0.097);

  expect(result.current.activeRoute).toBe(ROUTE);
  expect(result.current.navigationNotice).toBe('Couldn’t reroute. Continue with caution.');
});

test('flags a stale GPS signal and clears the notice when fixes resume', async () => {
  const { result } = await startNavigation();

  await act(async () => { jest.advanceTimersByTime(NAV_GPS_STALE_AFTER_MS + 2_000); });
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);

  await sendFix(51.5005, -0.1);
  expect(result.current.navigationNotice).toBeNull();
});

test('a route to a shared meeting pin survives a lost GPS fix and saves one arrival recap', async () => {
  const rider = 'meeting-pin-fixture';
  jest.requireMock('expo-secure-store').__resetPrivateCacheFixture();
  const lease = riderPrivateCache.activate(rider);
  const key = rideHistoryStorageKey(rider);
  await AsyncStorage.removeItem(key);
  const destination = { ...DESTINATION, label: 'Meeting point' };
  const { result, props } = await renderNavigation();
  await act(async () => { await result.current.startInAppNavigation(destination, { preview: false }); });
  await sendFix(51.5005, -0.1);
  await act(async () => { jest.advanceTimersByTime(60_000 + NAV_GPS_STALE_AFTER_MS); });
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);
  expect(result.current.navigationDestination).toEqual(destination);
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(1);
  await sendFix(51.5018, -0.1);
  expect(result.current.navigationNotice).toBeNull();
  await sendFix(51.502, -0.1);
  await sendFix(51.502, -0.097);
  await sendFix(51.5039, -0.097);
  const recap = result.current.navigationArrival;
  expect(recap?.label).toBe('Meeting point');
  expect(result.current.activeRoute).toBeNull();
  if (!recap) throw new Error('No arrival recap');
  await expect(saveGuidedRideHistory(rider, recap, false)).resolves.toBe(true);
  await expect(saveGuidedRideHistory(rider, recap, false)).resolves.toBe(true);
  const encrypted = await AsyncStorage.getItem(key);
  expect(encrypted).toMatch(/^vault:1:/);
  expect(encrypted).not.toContain('Meeting point');
  expect(encrypted).not.toContain('distanceMeters');
  const history = parseRideHistory(await riderPrivateCache.read(lease, key));
  expect(history).toEqual([expect.objectContaining({ kind: 'guided', riders: 1, distanceMeters: expect.any(Number) })]);
  // A substituted legacy plaintext value must not be trusted after migration.
  await AsyncStorage.setItem(key, JSON.stringify(history));
  await expect(riderPrivateCache.read(lease, key)).rejects.toThrow('Private cache unavailable');
  await AsyncStorage.setItem(key, encrypted!);
  riderPrivateCache.deactivate(lease);
  await act(async () => result.current.dismissNavigationArrival());
  expect(result.current.navigationArrival).toBeNull();
});

test('warns about the iOS foreground fallback, keeps GPS-loss priority and clears on arrival', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  mockWatchNavigationLocation.mockResolvedValueOnce({ background: false, remove: mockRemove });
  const { result } = await startNavigation();

  expect(result.current.navigationNotice).toBe(FOREGROUND_ONLY_NAVIGATION_NOTICE);
  await act(async () => { jest.advanceTimersByTime(NAV_GPS_STALE_AFTER_MS + 2_000); });
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);

  await sendFix(51.5005, -0.1);
  expect(result.current.navigationNotice).toBe(FOREGROUND_ONLY_NAVIGATION_NOTICE);

  await act(async () => { result.current.finishInAppNavigation(true); });
  expect(result.current.navigationNotice).toBe('You’ve arrived.');
  await act(async () => { await result.current.startInAppNavigation(DESTINATION, { preview: false }); });
  expect(result.current.navigationNotice).toBeNull();
});

test('ignores a late GPS permission result from a finished route', async () => {
  mockWatchNavigationLocation.mockRejectedValueOnce(new Error('Watch unavailable'));
  let resolvePermission: ((permission: { granted: boolean }) => void) | undefined;
  mockGetForegroundPermissionsAsync.mockImplementationOnce(() => new Promise((resolve) => { resolvePermission = resolve; }));
  const { result } = await startNavigation();
  expect(resolvePermission).toBeDefined();

  await act(async () => { result.current.finishInAppNavigation(true); });
  await act(async () => { resolvePermission!({ granted: false }); });
  expect(result.current.navigationNotice).toBe('You’ve arrived.');
});

test.each(['ios', 'android'] as const)('reports removed location permission on %s when the GPS watcher fails', async (platform) => {
  jest.replaceProperty(Platform, 'OS', platform);
  mockWatchNavigationLocation.mockImplementation(async () => { throw new Error('denied'); });
  mockGetForegroundPermissionsAsync.mockResolvedValue({ granted: false });
  const { result, props } = await startNavigation({ currentLocationAccuracyRef: { current: 12 } });

  expect(result.current.navigationNotice).toBe(NAV_GPS_PERMISSION_NOTICE);
  expect(props.currentLocationAccuracyRef.current).toBe(platform === 'ios' ? 12 : null);
  expect(result.current.navigationSpeedMps).toBeNull();
});

test('finishing early resets navigation state and removes the GPS watcher', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { result, props } = await startNavigation();
  mockSpeakNavigationPrompt.mockClear();

  await act(async () => {
    result.current.setNavigationMuted(true);
  });
  await act(async () => {
    result.current.finishInAppNavigation();
  });

  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationNotice).toBeNull();
  expect(result.current.navigationMuted).toBe(false);
  expect(result.current.navigationFollowing).toBe(true);
  expect(props.mapRef.current!.animateCamera).toHaveBeenLastCalledWith({ heading: 0, pitch: 0 }, { duration: 350 });
  expect(mockSpeakNavigationPrompt).not.toHaveBeenCalled();
  expect(mockRemove).toHaveBeenCalled();
  expect(mockReleaseNavigationAudioSession).toHaveBeenCalled();
});

test('unmounting stops speech, the GPS watcher and the prompt audio session', async () => {
  const { unmount } = await startNavigation();
  mockStopNavigationPrompt.mockClear();

  await unmount();

  expect(mockRemove).toHaveBeenCalled();
  expect(mockStopNavigationPrompt).toHaveBeenCalled();
  expect(mockReleaseNavigationAudioSession).toHaveBeenCalled();
});

test('the camera follows the rider only while following is on', async () => {
  const { result, props } = await startNavigation();
  const map = props.mapRef.current!;

  map.animateCamera.mockClear();
  await sendFix(51.5005, -0.1);
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
  expect(map.animateCamera.mock.calls[0]![0]).toEqual(expect.objectContaining({
    center: expect.objectContaining({ latitude: expect.any(Number), longitude: expect.any(Number) }),
    heading: expect.any(Number),
    pitch: expect.any(Number),
    zoom: expect.any(Number),
  }));

  await act(async () => { result.current.stopFollowingRoute(); });
  expect(result.current.navigationFollowing).toBe(false);
  map.animateCamera.mockClear();
  await sendFix(51.5006, -0.1);
  expect(map.animateCamera).not.toHaveBeenCalled();

  await act(async () => { result.current.resumeFollowingRoute(); });
  expect(result.current.navigationFollowing).toBe(true);
  await sendFix(51.5007, -0.1);
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
});

test.each(['ios', 'android'] as const)('%s adjusts only iPhone following scale to the expanded trip panel without restarting GPS', async (platform) => {
  jest.replaceProperty(Platform, 'OS', platform);
  const { props, rerender, result } = await startNavigation({ navigationBannerHeight: 165, navigationSummaryHeight: 110 });
  const map = props.mapRef.current!;
  await sendFix(51.50142, -0.1, 0, 0, 5);
  const collapsed = map.animateCamera.mock.lastCall?.[0];
  expect(collapsed?.zoom).toBeDefined();
  const watchCount = mockWatchNavigationLocation.mock.calls.length;
  await rerender({ ...props, navigationSummaryHeight: 310 });
  await sendFix(51.50142, -0.1, 0, 0, 5);
  const expanded = map.animateCamera.mock.lastCall?.[0];
  if (platform === 'ios') {
    expect(expanded?.zoom).toBeLessThan(collapsed?.zoom ?? 0);
    expect(expanded?.altitude).toBeGreaterThan(collapsed?.altitude ?? 0);
  } else {
    expect(expanded?.zoom).toBe(collapsed?.zoom);
  }
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(watchCount);
  expect(result.current.navigationPuck?.now.lat).toBeCloseTo(51.50142, 6);
  await rerender({ ...props, navigationSummaryHeight: 110 });
  await sendFix(51.50142, -0.1, 0, 0, 5);
  expect(map.animateCamera.mock.lastCall?.[0].zoom).toBeCloseTo(collapsed?.zoom ?? 0, 6);
});

test('uses setCamera instead of animating when reduce motion is on', async () => {
  const { props } = await startNavigation({ reduceMotionEnabled: true });
  const map = props.mapRef.current!;
  map.setCamera.mockClear();
  map.animateCamera.mockClear();

  await sendFix(51.5005, -0.1);

  expect(map.setCamera).toHaveBeenCalledTimes(1);
  expect(map.animateCamera).not.toHaveBeenCalled();
});

test('iOS recentre holds one animation while GPS and the rider marker continue updating', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  const map = props.mapRef.current!;
  await act(async () => { result.current.stopFollowingRoute(); });
  await sendFix(51.5004, -0.1, 1.3);
  map.animateCamera.mockClear();
  await act(async () => {
    const nav = result.current;
    nav.resumeFollowingRoute();
    const here = nav.navigationPuck!.now;
    nav.focusNavigationCamera(here, ROUTE, 0, null, nav.navigationSpeedMps, 0, 'recentre');
    nav.focusNavigationCamera(here, ROUTE, 0, null, nav.navigationSpeedMps, 0, 'recentre');
  });
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
  expect(map.animateCamera).toHaveBeenLastCalledWith(expect.objectContaining({ pitch: 38 }), { duration: 650 });
  expect(map.animateCamera.mock.lastCall?.[0].zoom).toBeCloseTo(18.8, 1);
  const previousPuck = result.current.navigationPuck;
  await sendFix(51.5005, -0.1, 1.3);
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
  expect(result.current.navigationPuck?.now.lat).not.toBe(previousPuck?.now.lat);
  await act(async () => { jest.advanceTimersByTime(1300); });
  await sendFix(51.50055, -0.1, 1.3);
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(901); });
  await sendFix(51.5006, -0.1, 1.3);
  expect(map.animateCamera).toHaveBeenCalledTimes(2);
});

test('iOS recentre can resume before the fallback once it reads the settled camera', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  const map = props.mapRef.current! as ReturnType<typeof fakeMap> & { getCamera?: jest.Mock };
  map.getCamera = jest.fn(async () => map.animateCamera.mock.lastCall?.[0]);
  map.animateCamera.mockClear();
  await act(async () => {
    result.current.focusNavigationCamera(ROUTE.coordinates[0]!, ROUTE, 0, null, null, 0, 'recentre');
  });
  await act(async () => { jest.advanceTimersByTime(800); });
  expect(map.getCamera).toHaveBeenCalledTimes(1);
  await sendFix(51.5006, -0.1, 1.3);
  expect(map.animateCamera).toHaveBeenCalledTimes(2);
});

test('reduce motion recentres on iOS without delaying the following GPS camera update', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation({ reduceMotionEnabled: true });
  const map = props.mapRef.current!;
  map.setCamera.mockClear();
  await act(async () => { result.current.focusNavigationCamera(ROUTE.coordinates[0]!, ROUTE, 0, null, null, 0, 'recentre'); });
  await sendFix(51.5005, -0.1);
  expect(map.setCamera).toHaveBeenCalledTimes(2);
  expect(map.animateCamera).not.toHaveBeenCalled();
});

test('leaves the camera alone until the map is ready', async () => {
  const { props } = await startNavigation({ mapReady: false });
  const map = props.mapRef.current!;

  await sendFix(51.5005, -0.1);

  expect(map.animateCamera).not.toHaveBeenCalled();
  expect(map.setCamera).not.toHaveBeenCalled();
});

test('fitRoute frames the whole route and pauses following', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  const { result, props } = await renderNavigation();
  const map = props.mapRef.current!;

  await act(async () => { result.current.fitRoute(ROUTE); });

  expect(map.fitToCoordinates).toHaveBeenCalledWith(
    ROUTE.coordinates.map((c) => ({ latitude: c.lat, longitude: c.lon })),
    // Top clears the inset, banner and a 24pt margin (more than the 170 floor here).
    { edgePadding: { top: 172, right: 64, bottom: 180, left: 64 }, animated: true },
  );
  expect(map.animateCamera).toHaveBeenCalledWith({ heading: 0, pitch: 0 }, { duration: 250 });
  expect(result.current.navigationFollowing).toBe(false);
  platform.restore();
});

test.each([false, true])('iOS overview fits the route once after flattening the follow camera (Reduce Motion: %s)', async (reduceMotionEnabled) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation({ reduceMotionEnabled });
  const map = props.mapRef.current!;
  map.setCamera.mockClear();
  map.animateCamera.mockClear();
  const longRoute = {
    ...ROUTE,
    coordinates: [{ lat: 51.50, lon: -0.10 }, { lat: 52.2, lon: -0.4 }, { lat: 52.8, lon: -0.7 }],
  };

  await act(async () => { result.current.fitRoute(longRoute); });

  expect(map.setCamera).toHaveBeenCalledTimes(1);
  expect(map.setCamera).toHaveBeenCalledWith({ heading: 0, pitch: 0 });
  expect(map.fitToCoordinates).toHaveBeenCalledTimes(1);
  expect(map.fitToCoordinates).toHaveBeenCalledWith(
    longRoute.coordinates.map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
    { edgePadding: { top: 170, right: 64, bottom: 180, left: 64 }, animated: !reduceMotionEnabled },
  );
  expect(map.setCamera.mock.invocationCallOrder[0]!).toBeLessThan(map.fitToCoordinates.mock.invocationCallOrder[0]!);
  expect(result.current.navigationFollowing).toBe(false);

  await sendFix(51.5005, -0.1);
  expect(map.setCamera).toHaveBeenCalledTimes(1);
  expect(map.animateCamera).not.toHaveBeenCalled();
});

test('an unavailable map cannot put navigation into overview', async () => {
  const { result, props } = await renderNavigation();
  props.mapRef.current = null;
  await act(async () => { result.current.fitRoute(ROUTE); });
  expect(result.current.navigationFollowing).toBe(true);
});

test('fitRoute ignores degenerate routes', async () => {
  const { result, props } = await renderNavigation();

  await act(async () => { result.current.fitRoute({ ...ROUTE, coordinates: [ROUTE.coordinates[0]!] }); });

  expect(props.mapRef.current!.fitToCoordinates).not.toHaveBeenCalled();
  expect(result.current.navigationFollowing).toBe(true);
});

test.each([['ios', 0], ['android', 8]] as const)('measures the %s camera anchor once the camera settles', async (platform, advanceMetres) => {
  jest.replaceProperty(Platform, 'OS', platform);
  const { props } = await startNavigation();
  const map = props.mapRef.current! as ReturnType<typeof fakeMap> & { pointForCoordinate?: jest.Mock };
  map.pointForCoordinate = jest.fn(async () => ({ x: 160, y: 520 }));

  await sendFix(51.5005, -0.1);
  // Calibrate against the same anchor each platform used for the camera.
  await act(async () => { jest.advanceTimersByTime(1_100); });

  expect(map.pointForCoordinate).toHaveBeenCalledWith({
    latitude: expect.closeTo(51.5005 + advanceMetres / 111_195, 6),
    longitude: expect.closeTo(-0.1, 6),
  });
  map.animateCamera.mockClear();
  await sendFix(51.5006, -0.1);
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
});

test('the "Route updated." notice clears itself', async () => {
  const rerouted: InAppNavigationRoute = { ...ROUTE, steps: ROUTE.steps.slice(1) };
  const client = { getDrivingRoute: jest.fn().mockResolvedValueOnce(ROUTE).mockResolvedValueOnce(rerouted) };
  const { result } = await startNavigation({ client });
  await sendFix(51.5005, -0.097);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5005, -0.097);
  expect(result.current.navigationNotice).toBe('Route updated.');

  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(result.current.navigationNotice).toBeNull();
});

test('places the navigation puck on the route and ahead of a late fix', async () => {
  const { result, props } = await startNavigation();
  // 8 m east of the northbound road, heading north at 10 m/s, taken 1 s ago.
  await act(async () => {
    lastPositionCallback()({
      timestamp: Date.now() - 1000,
      coords: { latitude: 51.501, longitude: -0.09988, accuracy: 8, speed: 10, heading: 0 },
    } as never);
  });
  // Off-route checks still see the raw fix.
  expect(props.setCurrentLocation).toHaveBeenLastCalledWith(expect.objectContaining({ lat: 51.501, lon: -0.09988 }));
  const puck = result.current.navigationPuck!;
  expect(puck.glideMs).toBe(1000);
  // Snapped onto the road...
  expect(puck.now.lon).toBeCloseTo(-0.1, 6);
  // ...10 m on for the fix's age, and 10 m more by the end of the glide.
  expect((puck.now.lat - 51.501) * 111_195).toBeCloseTo(10, 0);
  expect((puck.target.lat - 51.501) * 111_195).toBeCloseTo(20, 0);
  // Riding north with the map turned heading-up, the cone points straight up.
  expect(puck.coneDegrees).toBe(0);

  await act(async () => { result.current.finishInAppNavigation(); });
  expect(result.current.navigationPuck).toBeNull();
});


test.each([0, -1])('iPhone uses the actual fix without an assumed route heading at speed %s', async (speed) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  // Eight metres east: a reliable fix on a pavement or drive could be here
  // even though the planned road is within the route matching tolerance.
  const raw = { lat: 51.501, lon: -0.09988 };
  await sendFix(raw.lat, raw.lon, speed, 90, 5);
  expect(result.current.navigationPuck).toEqual({ now: raw, target: raw, glideMs: 0, coneDegrees: null });
  expect(props.mapRef.current!.animateCamera).toHaveBeenLastCalledWith(
    expect.objectContaining({ pitch: expect.any(Number) }), expect.anything(),
  );
  const camera = jest.mocked(props.mapRef.current!.animateCamera).mock.lastCall?.[0];
  expect(camera?.pitch).toBeLessThanOrEqual(38);

  await act(async () => { jest.advanceTimersByTime(1000); });
  await sendFix(raw.lat + 0.0001, raw.lon, 6, 0, 5);
  const moving = result.current.navigationPuck!;
  expect(moving.now.lon).toBeCloseTo(-0.1, 6);
  expect(moving.glideMs).toBe(1000);
  expect(moving.routeGlide?.(0)).toEqual(moving.now);
  expect(moving.routeGlide?.(1)).toEqual(moving.target);
});

test.each([0, -1, null])('iPhone keeps the displayed route and traffic at the last confirmed moving progress when speed is %s', async (speed) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const route: InAppNavigationRoute = { ...ROUTE, traffic: [{ speed: 'slow', startIndex: 0, endIndex: ROUTE.coordinates.length - 1 }] };
  const { result } = await startNavigation({ client: { getDrivingRoute: jest.fn(async () => route) } });
  const raw = { lat: 51.5005, lon: -0.09988 };
  await sendFix(raw.lat, raw.lon, speed, 90, 5);
  expect(result.current.navigationPuck).toEqual({ now: raw, target: raw, glideMs: 0, coneDegrees: null });
  expect(result.current.navigationRouteLine).toEqual(ROUTE.coordinates);
  expect(result.current.navigationTrafficLines[0]?.coordinates).toEqual(ROUTE.coordinates);

  await act(async () => { jest.advanceTimersByTime(1000); });
  await sendFix(51.5006, -0.1, 8, 0, 5);
  const confirmed = result.current.navigationRouteLine;
  const confirmedTraffic = result.current.navigationTrafficLines[0]?.coordinates;
  expect(confirmed?.[0]?.lat).toBeGreaterThan(51.5);
  await act(async () => { jest.advanceTimersByTime(1000); });
  await sendFix(51.5008, -0.09988, speed, 90, 5);
  expect(result.current.navigationRouteLine).toEqual(confirmed);
  expect(result.current.navigationTrafficLines[0]?.coordinates).toEqual(confirmedTraffic);

  await act(async () => { jest.advanceTimersByTime(1000); });
  await sendFix(51.5009, -0.1, 8, 0, 5);
  expect(result.current.navigationRouteLine?.[0]?.lat).toBeGreaterThan(confirmed?.[0]?.lat ?? 0);
  expect(result.current.navigationTrafficLines[0]?.coordinates[0]).toEqual(result.current.navigationRouteLine?.[0]);
});

/** A short scenic itinerary that follows the same synthetic road as ROUTE. */
const SCENIC_ROUTE = {
  ...CURATED_ROUTES[0]!,
  start: { lat: 51.5, lon: -0.1, label: 'Route start' },
  waypoints: [
    { lat: 51.501, lon: -0.1, label: 'First viewpoint' },
    { lat: 51.502, lon: -0.1, label: 'Second viewpoint' },
  ],
  end: { lat: 51.504, lon: -0.097, label: 'Route finish' },
};

test('curated navigation starts from a fresh GPS fix through every unfinished stop', async () => {
  const { result, props } = await renderNavigation();
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });

  // Already within the start's arrival radius: skip only that checkpoint.
  expect(props.requestCurrentLocation).toHaveBeenCalledWith(true, Location.Accuracy.High);
  expect(props.client.getDrivingRoute).toHaveBeenCalledWith(
    { lat: 51.5, lon: -0.1 },
    { lat: SCENIC_ROUTE.end.lat, lon: SCENIC_ROUTE.end.lon, label: SCENIC_ROUTE.name },
    { highways: false, tolls: false, ferries: false },
    undefined,
    SCENIC_ROUTE.waypoints,
  );
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(result.current.curatedRemainingStops.map((stop) => stop.label)).toEqual(['First viewpoint', 'Second viewpoint']);
  expect(props.setSelectedPlace).toHaveBeenCalledWith(null);
  expect(props.setNavigationTarget).toHaveBeenCalledWith(null);
  expect(props.setSelectedHazardId).toHaveBeenCalledWith(null);
  expect(result.current.navigationLoading).toBe(false);
});

test('a newer iPhone destination wins over an unfinished scenic route', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await renderNavigation();
  let finishScenic!: (route: typeof ROUTE) => void;
  jest.mocked(props.client.getDrivingRoute).mockImplementationOnce(
    () => new Promise(resolve => { finishScenic = resolve; }),
  );
  let scenic!: Promise<void>;
  await act(async () => { scenic = result.current.startCuratedNavigation(SCENIC_ROUTE); });
  expect(result.current.navigationLoading).toBe(true);
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  expect(result.current.routePreview?.target).toEqual(DESTINATION);
  await act(async () => { finishScenic(ROUTE); await scenic; });
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.routePreview?.target).toEqual(DESTINATION);
  expect(result.current.navigationLoading).toBe(false);
});

test('uncertain start GPS keeps the route start in the itinerary', async () => {
  const requestCurrentLocation = jest.fn(async () => ({ lat: 51.5, lon: -0.1, accuracyMeters: 120 }));
  const { result, props } = await renderNavigation({ requestCurrentLocation });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });

  expect(requestCurrentLocation).toHaveBeenCalledWith(true, Location.Accuracy.High);
  expect(props.client.getDrivingRoute).toHaveBeenCalledWith(
    { lat: 51.5, lon: -0.1 },
    { lat: SCENIC_ROUTE.end.lat, lon: SCENIC_ROUTE.end.lon, label: SCENIC_ROUTE.name },
    { highways: false, tolls: false, ferries: false },
    undefined,
    [SCENIC_ROUTE.start, ...SCENIC_ROUTE.waypoints],
  );
  expect(result.current.curatedRemainingStops.map((stop) => stop.label)).toEqual(['Route start', 'First viewpoint', 'Second viewpoint']);
});

test('missing start GPS accuracy also retains the route start', async () => {
  const requestCurrentLocation = jest.fn(async () => ({ lat: 51.5, lon: -0.1 }));
  const { result, props } = await renderNavigation({ requestCurrentLocation });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });

  expect(props.client.getDrivingRoute).toHaveBeenCalledWith(
    { lat: 51.5, lon: -0.1 },
    expect.objectContaining({ label: SCENIC_ROUTE.name }),
    expect.any(Object),
    undefined,
    [SCENIC_ROUTE.start, ...SCENIC_ROUTE.waypoints],
  );
  expect(result.current.curatedRemainingStops).toHaveLength(3);
});

test('curated checkpoint progression is ordered and rejects uncertain GPS', async () => {
  const { result } = await renderNavigation();
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });

  // GPS proximity to a later stop must not skip an earlier scenic stop.
  await sendFix(51.502, -0.1);
  expect(result.current.curatedRemainingStops).toHaveLength(2);

  // A noisy GPS fix cannot mark a stop as passed.
  await sendFix(51.501, -0.1, 8, 0, 100);
  expect(result.current.curatedRemainingStops).toHaveLength(2);

  mockSpeakNavigationPrompt.mockClear();
  await sendFix(51.501, -0.1, 8, 0, 5);
  expect(result.current.curatedRemainingStops.map((stop) => stop.label)).toEqual(['Second viewpoint']);
  expect(result.current.curatedStopPins).toEqual([expect.objectContaining({ label: 'Second viewpoint', badge: 2 })]);
  expect(mockSpeakNavigationPrompt).toHaveBeenCalledWith('Passed First viewpoint.');

  await sendFix(51.502, -0.1);
  expect(result.current.curatedRemainingStops).toHaveLength(0);
});

test('rerouting retains the scenic checkpoints not yet reached', async () => {
  const { result, props } = await renderNavigation();
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.5005, -0.097);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5005, -0.097);

  expect(props.client.getDrivingRoute).toHaveBeenLastCalledWith(
    { lat: 51.5005, lon: -0.097 },
    { lat: SCENIC_ROUTE.end.lat, lon: SCENIC_ROUTE.end.lon, label: SCENIC_ROUTE.name },
    { highways: false, tolls: false, ferries: false },
    null,
    SCENIC_ROUTE.waypoints,
  );
  expect(result.current.curatedRemainingStops.map((stop) => stop.label)).toEqual(['First viewpoint', 'Second viewpoint']);
});

test('adding a fuel stop keeps it ahead of the unfinished scenic itinerary', async () => {
  const { result, props } = await renderNavigation();
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  let added = false;
  await act(async () => {
    added = await result.current.addNavigationStop({ lat: 51.5008, lon: -0.1, name: 'Petrol' });
  });

  expect(added).toBe(true);
  expect(props.client.getDrivingRoute).toHaveBeenLastCalledWith(
    { lat: 51.5, lon: -0.1 },
    { lat: SCENIC_ROUTE.end.lat, lon: SCENIC_ROUTE.end.lon, label: SCENIC_ROUTE.name },
    { highways: false, tolls: false, ferries: false },
    { lat: 51.5008, lon: -0.1, label: 'Petrol' },
    SCENIC_ROUTE.waypoints,
  );
  expect(result.current.curatedRemainingStops).toHaveLength(2);

  await act(async () => { result.current.finishInAppNavigation(); });
  expect(result.current.curatedRemainingStops).toEqual([]);
});

/** A single provider leg ending at the scenic finish exposes premature arrival. */
const SCENIC_SINGLE_STEP_ROUTE: InAppNavigationRoute = {
  ...ROUTE,
  steps: [{
    ...ROUTE.steps[0]!,
    end: ROUTE.steps[ROUTE.steps.length - 1]!.end,
    coordinates: ROUTE.coordinates,
    distanceMeters: ROUTE.distanceMeters,
    durationSeconds: ROUTE.durationSeconds,
  }],
};

test('reaching the finish before the scenic checkpoints re-routes through them instead of arriving', async () => {
  const client = { getDrivingRoute: jest.fn(async () => SCENIC_SINGLE_STEP_ROUTE) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.504, -0.097, 0, 0, 5);

  expect(result.current.navigationArrival).toBeNull();
  expect(result.current.activeRoute).not.toBeNull();
  expect(result.current.curatedRemainingStops.map((stop) => stop.label)).toEqual(['First viewpoint', 'Second viewpoint']);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith(
    { lat: 51.504, lon: -0.097 },
    { lat: SCENIC_ROUTE.end.lat, lon: SCENIC_ROUTE.end.lon, label: SCENIC_ROUTE.name },
    { highways: false, tolls: false, ferries: false },
    null,
    SCENIC_ROUTE.waypoints,
  );
});

test('uncertain GPS at the finish neither ends a scenic journey nor triggers a recovery request', async () => {
  const client = { getDrivingRoute: jest.fn(async () => SCENIC_SINGLE_STEP_ROUTE) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.504, -0.097, 0, 0, 120);

  expect(result.current.activeRoute).not.toBeNull();
  expect(result.current.curatedRemainingStops).toHaveLength(2);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(1);
});

test('failed finish recovery retains scenic stops and does not retry every GPS fix', async () => {
  const client = {
    getDrivingRoute: jest.fn().mockResolvedValueOnce(SCENIC_SINGLE_STEP_ROUTE)
      .mockRejectedValue(new Error('temporarily unavailable')),
  };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.504, -0.097, 0, 0, 5);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
  expect(result.current.navigationArrival).toBeNull();
  expect(result.current.curatedRemainingStops).toHaveLength(2);
  expect(result.current.navigationNotice).toBe('Couldn’t restore the remaining planned stops. Continue with caution.');

  await sendFix(51.504, -0.097, 0, 0, 5);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
  await act(async () => { jest.advanceTimersByTime(30_001); });
  await sendFix(51.504, -0.097, 0, 0, 5);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(3);
});

test('scenic navigation completes normally after all planned checkpoints are reached', async () => {
  const client = { getDrivingRoute: jest.fn(async () => SCENIC_SINGLE_STEP_ROUTE) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.501, -0.1, 0, 0, 5);
  await sendFix(51.502, -0.1, 0, 0, 5);
  expect(result.current.curatedRemainingStops).toHaveLength(0);

  await sendFix(51.504, -0.097, 0, 0, 5);
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationArrival?.label).toBe(SCENIC_ROUTE.name);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(1);
});

test('curated navigation does not start without a fresh location fix', async () => {
  const requestCurrentLocation = jest.fn(async () => null);
  const { result, props } = await renderNavigation({ requestCurrentLocation });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });

  expect(requestCurrentLocation).toHaveBeenCalledWith(true, Location.Accuracy.High);
  expect(props.client.getDrivingRoute).not.toHaveBeenCalled();
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationLoading).toBe(false);
});

test('a failed complete scenic-route request leaves navigation stopped', async () => {
  const client = { getDrivingRoute: jest.fn().mockRejectedValue(new Error('route unavailable')) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });

  expect(Alert.alert).toHaveBeenCalledWith(
    'Couldn’t plan the scenic route',
    'Couldn’t calculate the full route through every planned stop. Check road conditions and try again.',
  );
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.curatedRemainingStops).toEqual([]);
  expect(result.current.navigationLoading).toBe(false);
});

test('failed iOS scenic calculation passes the detail to the shared banner, with no partial route or modal', async () => {
  const onFailure = jest.fn();
  const getDrivingRoute = jest.fn().mockRejectedValue(new Error('route unavailable'));
  const { result } = await renderNavigation({ client: { getDrivingRoute } });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE, onFailure); });

  expect(onFailure).toHaveBeenCalledTimes(1);
  expect(onFailure).toHaveBeenCalledWith(
    'Couldn’t calculate the full route through every planned stop. Check road conditions and try again.',
  );
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(getDrivingRoute).toHaveBeenCalledTimes(1);
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.curatedRemainingStops).toEqual([]);
  expect(result.current.navigationLoading).toBe(false);
});

test('dismissed directions cannot reopen a preview or show a late error', async () => {
  let finish!: (route: InAppNavigationRoute) => void;
  const { result, props } = await renderNavigation();
  props.client.getDrivingRoute.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  let planning!: Promise<void>;
  await act(async () => { planning = result.current.startInAppNavigation(DESTINATION); });
  expect(result.current.navigationLoading).toBe(true);
  await act(async () => { result.current.closeRoutePreview(); });
  await act(async () => { finish(ROUTE); await planning; });
  expect(result.current.routePreview).toBeNull();
  expect(result.current.navigationLoading).toBe(false);
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('a newer destination wins even if old directions complete first', async () => {
  let finishOld!: (route: InAppNavigationRoute) => void;
  let finishNew!: (route: InAppNavigationRoute) => void;
  const { result, props } = await renderNavigation();
  props.client.getDrivingRoute
    .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
    .mockImplementationOnce(() => new Promise((resolve) => { finishNew = resolve; }));
  const next = { lat: 51.6, lon: -0.2, label: 'Another place' };
  const origin = { lat: 51.55, lon: -0.12 };
  let first!: Promise<void>, second!: Promise<void>;
  await act(async () => { first = result.current.startInAppNavigation(DESTINATION); });
  await act(async () => { second = result.current.startInAppNavigation(next, { origin }); });
  expect(props.client.getDrivingRoute.mock.calls[1]?.slice(0, 2)).toEqual([origin, next]);
  await act(async () => { finishOld(ROUTE); await first; });
  expect(result.current.routePreview).toBeNull();
  expect(result.current.navigationLoading).toBe(true);
  await act(async () => { finishNew(ROUTE); await second; });
  expect(result.current.routePreview?.target).toEqual(next);
  expect(result.current.navigationLoading).toBe(false);
});


test('iOS keeps the full route curve after the first matched fix when step geometry omits roundabout points', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const roundabout = [
    { lat: 51.5017, lon: -0.1002 },
    { lat: 51.5019, lon: -0.10035 },
    { lat: 51.5021, lon: -0.1002 },
  ];
  const coordinates = [ROUTE.coordinates[0]!, ...roundabout, ...ROUTE.coordinates.slice(1)];
  const route: InAppNavigationRoute = {
    ...ROUTE, coordinates, traffic: [{ speed: 'slow', startIndex: 0, endIndex: coordinates.length - 1 }],
  };
  const { result } = await startNavigation({ client: { getDrivingRoute: jest.fn(async () => route) } });
  expect(result.current.navigationRouteLine).toEqual(coordinates);
  await sendFix(51.5005, -0.10006);
  expect(result.current.navigationRouteLine?.[0]?.lat).toBeGreaterThan(51.5);
  expect(result.current.navigationRouteLine?.slice(1)).toEqual(coordinates.slice(1));
  const traffic = result.current.navigationTrafficLines[0]?.coordinates;
  expect(traffic?.slice(1)).toEqual(coordinates.slice(1));
  expect(traffic?.[0]?.lat).toBeCloseTo(result.current.navigationRouteLine?.[0]?.lat ?? 0, 8);
  expect(traffic?.[0]?.lon).toBeCloseTo(result.current.navigationRouteLine?.[0]?.lon ?? 0, 8);

  // Match on the curve and again at the exit, not just on the approach.
  for (const point of roundabout.slice(1)) {
    await sendFix(point.lat, point.lon);
    const blue = result.current.navigationRouteLine;
    const slow = result.current.navigationTrafficLines[0]?.coordinates;
    expect(blue?.length).toBeGreaterThanOrEqual(2);
    expect(slow?.slice(1)).toEqual(blue?.slice(1));
    expect(slow?.[0]?.lat).toBeCloseTo(blue?.[0]?.lat ?? 0, 8);
    expect(slow?.[0]?.lon).toBeCloseTo(blue?.[0]?.lon ?? 0, 8);
  }
});

test('iOS keeps guidance on a wide roundabout curve but still reroutes after a real departure', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const west = -0.10068;
  const coordinates = [
    ROUTE.coordinates[0]!,
    { lat: 51.5006, lon: -0.10030 },
    { lat: 51.5010, lon: west },
    { lat: 51.5016, lon: west },
    ...ROUTE.coordinates.slice(1),
  ];
  const route: InAppNavigationRoute = {
    ...ROUTE,
    coordinates,
    steps: [{ ...ROUTE.steps[0]!, instruction: 'At the roundabout, take the second exit', maneuver: 'roundabout-right' }, ...ROUTE.steps.slice(1)],
  };
  const client = { getDrivingRoute: jest.fn(async () => route) };
  await startNavigation({ client });
  await sendFix(51.5009, -0.100585, 8, 320);
  await act(async () => { jest.advanceTimersByTime(2_000); });
  await sendFix(51.50105, west);
  await act(async () => { jest.advanceTimersByTime(6_100); });
  await sendFix(51.50148, west);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(1);

  await sendFix(51.50148, -0.102);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5017, -0.102);
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
});

test('iOS stale background fixes cannot clear the GPS warning or restore an old speed', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result } = await startNavigation();
  const old = Date.now();
  await act(async () => { jest.advanceTimersByTime(NAV_GPS_STALE_AFTER_MS + 2_000); });
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);
  await sendFix(51.5005, -0.1, 8, 0, 5, old);
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);
  expect(result.current.navigationSpeedMps).toBeNull();
  await sendFix(51.5005, -0.1, 6);
  expect(result.current.navigationNotice).toBeNull();
  expect(result.current.navigationSpeedMps).toBe(6);
});

test.each([null, -1, Number.NaN, 51])('iOS does not recover navigation from an inaccurate or unusable fix (%s m)', async (accuracy) => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  await sendFix(51.501, -0.1, 9, 0, 5);
  const lastPuck = result.current.navigationPuck;
  expect(lastPuck).not.toBeNull();

  await act(async () => { jest.advanceTimersByTime(NAV_GPS_STALE_AFTER_MS + 2_000); });
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);
  const lastCamera = jest.mocked(props.mapRef.current!.animateCamera).mock.calls.length;
  const lastLocation = jest.mocked(props.setCurrentLocation).mock.calls.length;

  const staleTime = Date.now() - NAV_GPS_STALE_AFTER_MS - 1;
  await sendFix(51.503, -0.097, 12, 90, 5, staleTime);
  expect(result.current.navigationPuck).toBe(lastPuck);
  expect(result.current.navigationSpeedMps).toBeNull();
  expect(result.current.navigationNotice).toBe(NAV_GPS_STALE_NOTICE);

  await sendFix(51.503, -0.097, 0, 90, accuracy);
  expect(result.current.navigationPuck).toBe(lastPuck);
  expect(result.current.navigationSpeedMps).toBeNull();
  expect(result.current.navigationNotice).toBe(NAV_GPS_WEAK_NOTICE);
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(result.current.navigationStepIndex).toBe(0);
  expect(props.mapRef.current!.animateCamera).toHaveBeenCalledTimes(lastCamera);
  expect(props.setCurrentLocation).toHaveBeenCalledTimes(lastLocation);

  await act(async () => { jest.advanceTimersByTime(1000); });
  await sendFix(51.5012, -0.1, 6, 0, 50);
  expect(result.current.navigationPuck).not.toBe(lastPuck);
  expect(result.current.navigationSpeedMps).toBe(6);
  expect(result.current.navigationNotice).toBeNull();
});

test('iOS does not arrive from an inaccurate fix at the destination', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result } = await startNavigation();
  await sendFix(51.502, -0.1);
  await sendFix(51.502, -0.097);
  expect(result.current.navigationStepIndex).toBe(2);
  await sendFix(51.504, -0.097, 0, 0, 120);
  expect(result.current.activeRoute).not.toBeNull();
  expect(result.current.navigationArrival).toBeNull();
  await sendFix(51.504, -0.097, 0, 0, 5);
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationArrival).not.toBeNull();
});

test('an iPhone reroute does not resume follow mode while looking at the whole route', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  await act(async () => { result.current.fitRoute(ROUTE); });
  expect(result.current.navigationFollowing).toBe(false);
  props.mapRef.current!.animateCamera.mockClear();

  await sendFix(51.5005, -0.097);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(51.5005, -0.097);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(2);
  expect(result.current.navigationFollowing).toBe(false);
  expect(props.mapRef.current!.animateCamera).not.toHaveBeenCalled();
});

test('iOS keeps two stops in order before and after Start, then reaches only the first', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await renderNavigation();
  const first = { lat: 51.501, lon: -0.1, name: 'Fuel' };
  const second = { lat: 51.502, lon: -0.099, name: 'Coffee' };
  const fuel = { lat: first.lat, lon: first.lon, label: first.name };
  const coffee = { lat: second.lat, lon: second.lon, label: second.name };
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  await act(async () => { expect(await result.current.addNavigationStop(first)).toBe(true); });
  await act(async () => { expect(await result.current.addNavigationStop(second)).toBe(true); });
  expect(result.current.routePreview?.stops).toEqual([fuel, coffee]);
  expect(props.client.getDrivingRoute).toHaveBeenLastCalledWith(expect.anything(), DESTINATION, expect.anything(), fuel, [coffee]);

  await act(async () => { expect(await result.current.moveRouteStop(1, -1)).toBe(true); });
  expect(result.current.routePreview?.stops).toEqual([coffee, fuel]);
  await act(async () => { result.current.startRoutePreview(); });
  expect(result.current.navigationDestination).toEqual(DESTINATION);
  expect(result.current.navigationStops).toEqual([coffee, fuel]);

  // Passing the later stop first doesn't consume it, nor does inaccurate GPS.
  await sendFix(first.lat, first.lon);
  await sendFix(second.lat, second.lon, 8, 0, 85);
  expect(result.current.navigationStops).toEqual([coffee, fuel]);
  await sendFix(second.lat, second.lon);
  expect(result.current.navigationStops).toEqual([fuel]);
});

test('iOS keeps the last good route if editing fails', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  const first = { lat: 51.501, lon: -0.1, name: 'Fuel' };
  const second = { lat: 51.502, lon: -0.099, name: 'Coffee' };
  await act(async () => { expect(await result.current.addNavigationStop(first)).toBe(true); });
  await act(async () => { expect(await result.current.addNavigationStop(second)).toBe(true); });
  const retained = result.current.navigationStops;
  const route = result.current.activeRoute;
  props.client.getDrivingRoute.mockRejectedValueOnce(new Error('no route'));
  await act(async () => { expect(await result.current.skipNavigationStop()).toBe(false); });
  expect(result.current.navigationStops).toBe(retained);
  expect(result.current.activeRoute).toBe(route);

  await act(async () => { expect(await result.current.skipNavigationStop()).toBe(true); });
  expect(result.current.navigationStops).toEqual([retained[1]]);
  expect(props.client.getDrivingRoute).toHaveBeenLastCalledWith(expect.anything(), DESTINATION, expect.anything(), retained[1]);
});

test('iOS off-route recovery still routes through every manual stop and then the destination', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  await act(async () => { await result.current.addNavigationStop({ lat: 51.501, lon: -0.1, name: 'Fuel' }); });
  await act(async () => { await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Coffee' }); });
  const stops = result.current.navigationStops;
  const requestOrigin = { lat: 51.5005, lon: -0.097 };
  await sendFix(requestOrigin.lat, requestOrigin.lon);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  await sendFix(requestOrigin.lat, requestOrigin.lon);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(4);
  expect(props.client.getDrivingRoute).toHaveBeenLastCalledWith(requestOrigin, DESTINATION, expect.anything(), stops[0], [stops[1]]);
  expect(result.current.navigationStops).toBe(stops);
  expect(result.current.navigationDestination).toEqual(DESTINATION);
});


test('iOS does not finish a route at its destination while a manual stop is outstanding', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const client = { getDrivingRoute: jest.fn(async () => SCENIC_SINGLE_STEP_ROUTE) };
  const { result } = await startNavigation({ client });
  await act(async () => {
    expect(await result.current.addNavigationStop({ lat: 51.501, lon: -0.1, name: 'Fuel' })).toBe(true);
  });
  await sendFix(51.504, -0.097, 0, 0, 5);
  expect(result.current.navigationArrival).toBeNull();
  expect(result.current.navigationStops.map((stop) => stop.label)).toEqual(['Fuel']);
  expect(result.current.activeRoute).not.toBeNull();
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(3);
});


test('changing the guidance banner height does not restart the active GPS feed', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { props, rerender } = await startNavigation();
  await sendFix(51.5005, -0.1);
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(1);
  await rerender({ ...props, navigationBannerHeight: 130 });
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(1);
  expect(mockRemove).not.toHaveBeenCalled();
  await sendFix(51.5006, -0.1);
  expect(props.setCurrentLocation).toHaveBeenLastCalledWith(expect.objectContaining({ lat: 51.5006, lon: -0.1 }));
});

test('iOS fits a long preview once the map becomes ready and does not snap back on rerenders', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props, rerender } = await renderNavigation({ mapReady: false });
  const map = props.mapRef.current!;
  const coordinates = [{ lat: 51.5, lon: -0.1 }, { lat: 52.2, lon: -0.5 }, { lat: 52.63, lon: -1.13 }];
  props.client.getDrivingRoute.mockResolvedValueOnce({ ...ROUTE, coordinates });
  await act(async () => result.current.startInAppNavigation({ lat: 52.63, lon: -1.13, label: 'Destination' }));
  expect(result.current.routePreview).not.toBeNull();
  expect(map.fitToCoordinates).not.toHaveBeenCalled();
  await rerender({ ...props, mapReady: true });
  expect(map.fitToCoordinates).toHaveBeenCalledTimes(1);
  expect(map.fitToCoordinates).toHaveBeenLastCalledWith(
    coordinates.map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
    expect.objectContaining({ edgePadding: expect.objectContaining({ top: 254, bottom: 300 }) }),
  );
  await rerender({ ...props, mapReady: true, navigationBannerHeight: 102 });
  expect(map.fitToCoordinates).toHaveBeenCalledTimes(1);
});

test('ending iOS directions restores a flat neighbourhood view', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  const map = props.mapRef.current!;
  map.setCamera.mockClear();
  map.animateCamera.mockClear();
  await act(async () => { result.current.finishInAppNavigation(false); });
  expect(map.setCamera).toHaveBeenCalledWith({
    heading: 0, pitch: 0, altitude: 1600,
    center: { latitude: props.currentLocation!.lat, longitude: props.currentLocation!.lon },
  });
  expect(map.animateCamera).not.toHaveBeenCalled();
});

test('keeps cycling mode from preview through added stops and active navigation', async () => {
  const client = { getDrivingRoute: jest.fn(), getCyclingRoute: jest.fn().mockResolvedValue(ROUTE) };
  const { result } = await renderNavigation({ mode: 'cycle', client, routeAvoidance: { highways: true, tolls: true, ferries: true } });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  expect(result.current.routePreview?.mode).toBe('cycle');
  const stop = { lat: 51.502, lon: -0.099, name: 'Coffee' };
  await act(async () => { await result.current.addNavigationStop(stop); });
  expect(client.getCyclingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, { lat: stop.lat, lon: stop.lon, label: stop.name }, []);
  await act(async () => { result.current.startRoutePreview(); });
  expect(result.current.activeRoute).not.toBeNull();
  await act(async () => { await result.current.removeRouteStop(0); });
  expect(client.getCyclingRoute).toHaveBeenLastCalledWith({ lat: 51.5, lon: -0.1 }, DESTINATION, null, []);
  expect(client.getDrivingRoute).not.toHaveBeenCalled();
});

test('No motorways remains strict when editing stops after Start', async () => {
  const client = { getDrivingRoute: jest.fn().mockResolvedValue(ROUTE) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  await act(async () => { await result.current.setRoutePreviewStyle('no_motorways'); });
  await act(async () => { result.current.startRoutePreview(); });
  await act(async () => { await result.current.addNavigationStop({ lat: 51.502, lon: -0.099, name: 'Coffee' }); });
  expect(client.getDrivingRoute).toHaveBeenLastCalledWith(
    { lat: 51.5, lon: -0.1 }, DESTINATION, { highways: true, tolls: false, ferries: false },
    { lat: 51.502, lon: -0.099, label: 'Coffee' },
  );
});

test('parked iPhone route plan failures go back to the owning Directions control, not an alert', async () => {
  const onFailure = jest.fn();
  const client = { getDrivingRoute: jest.fn().mockRejectedValue(new ApiError(404, { error: 'directions_no_route' })) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startInAppNavigation(DESTINATION, { onFailure }); });
  expect(onFailure).toHaveBeenCalledWith('No driving route was found for that destination.');
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(result.current.navigationLoading).toBe(false);
  expect(result.current.routePreview).toBeNull();
});

test('iPhone route planning uses the refreshed origin instead of the old map position', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await renderNavigation();
  const newOrigin = { lat: 51.501, lon: -0.101 };
  const resolveOrigin = jest.fn(async () => newOrigin);
  await act(async () => { await result.current.startInAppNavigation(DESTINATION, { resolveOrigin }); });
  expect(props.client.getDrivingRoute.mock.calls[0]?.slice(0, 2)).toEqual([newOrigin, DESTINATION]);
  expect(props.requestCurrentLocation).not.toHaveBeenCalled();
  expect(result.current.routePreview?.target).toEqual(DESTINATION);
});

test('iPhone route planning reports a missing fresh fix without planning from the old dot', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await renderNavigation();
  const onFailure = jest.fn();
  await act(async () => { await result.current.startInAppNavigation(DESTINATION, { resolveOrigin: async () => null, onFailure }); });
  expect(onFailure).toHaveBeenCalledWith('Couldn’t confirm your current location. Try again when you have a GPS signal.');
  expect(props.client.getDrivingRoute).not.toHaveBeenCalled();
  expect(result.current.navigationLoading).toBe(false);
  expect(result.current.routePreview).toBeNull();
});

test('cancelling iPhone route planning discards a fix that resolves after cancellation', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await renderNavigation();
  let complete!: (origin: { lat: number; lon: number }) => void;
  const resolveOrigin = () => new Promise<{ lat: number; lon: number }>(resolve => { complete = resolve; });
  const onFailure = jest.fn();
  let planning!: Promise<void>;
  await act(async () => { planning = result.current.startInAppNavigation(DESTINATION, { resolveOrigin, onFailure }); });
  expect(result.current.navigationLoading).toBe(true);
  await act(async () => { result.current.closeRoutePreview(); });
  await act(async () => { complete({ lat: 51.501, lon: -0.101 }); await planning; });
  expect(props.client.getDrivingRoute).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
  expect(result.current.navigationLoading).toBe(false);
});

test('iPhone speed ignores duplicate and stale samples and clears on an inaccurate newer fix', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    const { result } = await startNavigation();
    const now = Date.now();
    await sendFix(51.5005, -0.1, 8, 0, 5, now);
    expect(result.current.navigationSpeedMps).toBe(8);
    await sendFix(51.5005, -0.1, 0, 0, 5, now);
    await sendFix(51.5005, -0.1, null, 0, 5, now);
    await sendFix(51.5005, -0.1, 0, 0, 5, now - 1);
    await sendFix(51.5005, -0.1, 0, 0, 5, now + 10_000);
    expect(result.current.navigationSpeedMps).toBe(8);
    await act(async () => { jest.advanceTimersByTime(1); });
    await sendFix(51.5005, -0.1, 0, 0, 150, now + 1);
    expect(result.current.navigationSpeedMps).toBeNull();
    const oldWatch = lastPositionCallback();
    await act(async () => {
      result.current.finishInAppNavigation();
      oldWatch({ timestamp: Date.now(), coords: { latitude: 51.501, longitude: -0.1, accuracy: 5, speed: 22, heading: 0 } });
    });
    expect(result.current.navigationSpeedMps).toBeNull();
  } finally {
    platform.restore();
  }
});

test('an iPhone planning error from the old destination cannot stop the current request', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let rejectPrevious!: (error: Error) => void;
  let completeCurrent!: (route: InAppNavigationRoute) => void;
  const client = {
    getDrivingRoute: jest.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectPrevious = reject; }))
      .mockImplementationOnce(() => new Promise(resolve => { completeCurrent = resolve; })),
  };
  const { result } = await renderNavigation({ client });
  const oldFailure = jest.fn();
  const currentTarget = { ...DESTINATION, label: 'New destination', lon: -0.095 };
  let previous!: Promise<void>;
  let current!: Promise<void>;
  await act(async () => { previous = result.current.startInAppNavigation(DESTINATION, { onFailure: oldFailure }); });
  await act(async () => { current = result.current.startInAppNavigation(currentTarget); });
  await act(async () => { rejectPrevious(new Error('Old directions failed')); await previous; });
  expect(oldFailure).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(result.current.navigationLoading).toBe(true);
  await act(async () => { completeCurrent(ROUTE); await current; });
  expect(result.current.navigationLoading).toBe(false);
  expect(result.current.routePreview?.target).toEqual(currentTarget);
});

test('a native location subscription that finishes starting after guidance ends is removed', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let finishWatch!: (watch: { background: boolean; remove: () => void }) => void;
  mockWatchNavigationLocation.mockImplementationOnce(() => new Promise(resolve => { finishWatch = resolve; }));
  const { result } = await startNavigation();
  expect(mockWatchNavigationLocation).toHaveBeenCalledTimes(1);

  await act(async () => { result.current.finishInAppNavigation(); });
  await act(async () => { finishWatch({ background: false, remove: mockRemove }); });
  expect(mockRemove).toHaveBeenCalledTimes(1);
  expect(result.current.activeRoute).toBeNull();
  expect(result.current.navigationPuck).toBeNull();
});

test('iPhone does not request a second route for a duplicate stop', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await renderNavigation();
  const stop = { lat: 51.501, lon: -0.1, name: 'Coffee' };
  await act(async () => { await result.current.startInAppNavigation(DESTINATION); });
  await act(async () => { expect(await result.current.addNavigationStop(stop)).toBe(true); });
  const requests = props.client.getDrivingRoute.mock.calls.length;
  await act(async () => { expect(await result.current.addNavigationStop({ ...stop, name: 'Same place' })).toBe(false); });
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(requests);
});

test('Android clears a manually selected stop when the raw fix reaches it and speaks only once', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { result } = await startNavigation();
  await sendFix(51.5, -0.1);
  await act(async () => { expect(await result.current.addNavigationStop({ lat: 51.501, lon: -0.1, name: 'Fuel' })).toBe(true); });
  expect(result.current.navigationStop?.label).toBe('Fuel');
  mockSpeakNavigationPrompt.mockClear();
  await sendFix(51.501, -0.1);
  expect(result.current.navigationStop).toBeNull();
  expect(result.current.navigationNotice).toBe('You’ve reached Fuel.');
  await sendFix(51.501, -0.1);
  expect(mockSpeakNavigationPrompt.mock.calls.filter(([message]) => message === 'You’ve reached Fuel.')).toHaveLength(1);
  expect(result.current.activeRoute).toBe(ROUTE);
});

test('Android ignores an uncertain off-route fix and retains the current guidance', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const { props, result } = await startNavigation();
  await sendFix(51.5, -0.1);
  await sendFix(51.5005, -0.097, 8, 0, 85);
  await act(async () => { jest.advanceTimersByTime(20_000); });
  await sendFix(51.5005, -0.097, 8, 0, 85);
  expect(props.client.getDrivingRoute).toHaveBeenCalledTimes(1);
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(result.current.navigationNotice).not.toBe('Rerouting…');
});

test('iOS recentre ignores a camera whose pitch has not settled, then resumes when it settles', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const { result, props } = await startNavigation();
  const map = props.mapRef.current! as ReturnType<typeof fakeMap> & { getCamera?: jest.Mock };
  map.getCamera = jest.fn(async () => {
    const intended = map.animateCamera.mock.lastCall?.[0];
    return { ...intended, pitch: intended.pitch + 15 };
  });
  map.animateCamera.mockClear();
  await act(async () => { result.current.focusNavigationCamera(ROUTE.coordinates[0]!, ROUTE, 0, null, null, 0, 'recentre'); });
  await act(async () => { jest.advanceTimersByTime(800); });
  expect(map.getCamera).toHaveBeenCalledTimes(1);
  await sendFix(51.50055, -0.1, 1.3);
  expect(map.animateCamera).toHaveBeenCalledTimes(1);
  map.getCamera.mockImplementation(async () => map.animateCamera.mock.lastCall?.[0]);
  await act(async () => { jest.advanceTimersByTime(250); });
  await sendFix(51.5006, -0.1, 1.3);
  expect(map.animateCamera).toHaveBeenCalledTimes(2);
});

test('a faster-route response calculated before a scenic checkpoint was reached cannot replace the current route', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const slow = { ...ROUTE, durationSeconds: 2700, steps: ROUTE.steps.map(step => ({ ...step, durationSeconds: 900 })) };
  const faster = { ...ROUTE, durationSeconds: 1500, steps: ROUTE.steps.map(step => ({ ...step, durationSeconds: 500 })) };
  let resolve!: (route: InAppNavigationRoute) => void;
  const pending = new Promise<InAppNavigationRoute>(r => { resolve = r; });
  const client = { getDrivingRoute: jest.fn().mockResolvedValueOnce(slow).mockReturnValueOnce(pending) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.4996, -0.1, 1.3);
  expect(result.current.curatedRemainingStops.map(stop => stop.label)).toEqual(['First viewpoint', 'Second viewpoint']);
  await act(async () => { await jest.advanceTimersByTimeAsync(FASTER_ROUTE_CHECK_MS); });
  expect(client.getDrivingRoute).toHaveBeenCalledTimes(2);
  await sendFix(51.501, -0.1);
  expect(result.current.curatedRemainingStops.map(stop => stop.label)).toEqual(['Second viewpoint']);
  mockSpeakNavigationPrompt.mockClear();
  await act(async () => { resolve(faster); });
  expect(result.current.activeRoute).toBe(slow);
  expect(result.current.curatedRemainingStops.map(stop => stop.label)).toEqual(['Second viewpoint']);
  expect(mockSpeakNavigationPrompt).not.toHaveBeenCalledWith(expect.stringMatching(/^Faster route found/));
});

test('a stop edit calculated before a scenic checkpoint was reached is discarded atomically', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let resolve!: (route: InAppNavigationRoute) => void;
  const pending = new Promise<InAppNavigationRoute>(r => { resolve = r; });
  const client = { getDrivingRoute: jest.fn().mockResolvedValueOnce(ROUTE).mockReturnValueOnce(pending) };
  const { result } = await renderNavigation({ client });
  await act(async () => { await result.current.startCuratedNavigation(SCENIC_ROUTE); });
  await sendFix(51.4996, -0.1, 1.3);
  expect(result.current.curatedRemainingStops.map(stop => stop.label)).toEqual(['First viewpoint', 'Second viewpoint']);
  let edit!: Promise<boolean>;
  await act(async () => { edit = result.current.addNavigationStop({ lat: 51.5015, lon: -0.1, name: 'Fuel' }); });
  expect(result.current.editingRouteStops).toBe(true);
  await sendFix(51.501, -0.1);
  expect(result.current.curatedRemainingStops.map(stop => stop.label)).toEqual(['Second viewpoint']);
  const candidate = { ...ROUTE, durationSeconds: 300 };
  await act(async () => { resolve(candidate); expect(await edit).toBe(false); });
  expect(result.current.activeRoute).toBe(ROUTE);
  expect(result.current.navigationStop).toBeNull();
  expect(result.current.editingRouteStops).toBe(false);
  expect(result.current.curatedRemainingStops.map(stop => stop.label)).toEqual(['Second viewpoint']);
});
