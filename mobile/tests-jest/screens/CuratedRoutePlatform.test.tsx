import * as React from 'react';
import { Alert, Image, Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { CuratedRouteBrowser } from '../../src/routes/CuratedRouteBrowser';
import { CURATED_ROUTES, googleMapsDirectionsUrl } from '../../src/routes/curatedRoutes';
import { routeHeroImageUri } from '../../src/routes/routeImages';

const mockGetDrivingRoute = jest.fn().mockResolvedValue(null);
const mockClient = { getDrivingRoute: mockGetDrivingRoute };
const mockFit = jest.fn();
let mockVehicle: string | null = null;
const mockAvoidance = { highways: false, tolls: false, ferries: false };
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient }) }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ riderVehicleEligibility: mockVehicle ?? 'motorcycle_large', routeAvoidance: mockAvoidance }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-maps', () => {
  const R = jest.requireActual<typeof React>('react');
  const N = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: R.forwardRef((props: { onMapReady?: () => void; children?: React.ReactNode }, ref) => {
    R.useImperativeHandle(ref, () => ({ fitToCoordinates: mockFit }));
    return R.createElement(N.View, { testID: 'scenic-native-map', onLayout: props.onMapReady }, props.children);
  }), Marker: (props: Record<string, unknown>) => R.createElement(N.View, props), Polyline: () => null };
});
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null, Circle: () => null, Polyline: () => null }));

const initialPlatform = Platform.OS;
const route = CURATED_ROUTES[0]!;
let openUrl: jest.SpyInstance;
beforeEach(() => {
  mockVehicle = null;
  mockFit.mockClear();
  mockGetDrivingRoute.mockReset().mockResolvedValue({ coordinates: [] });
  jest.spyOn(Image, 'prefetch').mockResolvedValue(true);
  openUrl = jest.spyOn(Linking, 'openURL').mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  Platform.OS = initialPlatform;
  jest.restoreAllMocks();
});

async function openOverview() {
  const navigate = jest.fn();
  const guide = jest.fn();
  await render(<CuratedRouteBrowser rideWindow="all" category="all" query={route.name} riderLocation={null} onGuideToStart={guide} onNavigateFullRoute={navigate} />);
  await fireEvent.press(screen.getByRole('button', { name: `View ${route.name} route overview` }));
  return { navigate, guide };
}

test('on iOS only offers the in-app full itinerary, not a Google handoff', async () => {
  Platform.OS = 'ios';
  const { navigate } = await openOverview();
  expect(mockGetDrivingRoute).toHaveBeenCalledWith(route.start, route.end, mockAvoidance, undefined, route.waypoints);
  expect(screen.queryByRole('button', { name: 'Preview in Google Maps' })).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: `Navigate the complete ${route.name} itinerary in Rider Comms` }));
  expect(navigate).toHaveBeenCalledWith(route);
  expect(openUrl).not.toHaveBeenCalled();
});

test('preserves the external preview on Android', async () => {
  Platform.OS = 'android';
  await openOverview();
  await fireEvent.press(screen.getByRole('button', { name: 'Preview in Google Maps' }));
  expect(openUrl).toHaveBeenCalledWith(googleMapsDirectionsUrl(route));
});


test('keeps the road preview, map fitting and directions to the starting point', async () => {
  const coordinates = [{ lat: 51.3, lon: -0.6 }, { lat: 51.25, lon: -0.55 }];
  mockGetDrivingRoute.mockResolvedValueOnce({ coordinates, distanceMeters: 60000, durationSeconds: 3000 });
  const { guide } = await openOverview();
  expect(screen.getByText('Road-following preview')).toBeTruthy();
  expect(screen.getByText('Drive estimate')).toBeTruthy();
  expect(screen.getByText('37 mi')).toBeTruthy();
  expect(screen.getByText('50 min')).toBeTruthy();
  expect(screen.getByText(/planned stop[s]? · guide estimate/)).toBeTruthy();
  await fireEvent(screen.getByTestId('scenic-native-map'), 'layout');
  expect(mockFit).toHaveBeenCalledWith([
    { latitude: 51.3, longitude: -0.6 }, { latitude: 51.25, longitude: -0.55 },
    ...[route.start, ...route.waypoints, route.end].map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
  ], expect.objectContaining({ animated: false }));
  await fireEvent.press(screen.getByRole('button', { name: `Navigate only to the start of ${route.name}` }));
  expect(guide).toHaveBeenCalledWith(route);
});

test('keeps source links and accessible fallback if a link or preview fails', async () => {
  mockGetDrivingRoute.mockRejectedValueOnce(new Error('Unavailable'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  Platform.OS = 'android';
  await openOverview();
  expect(screen.getByText(/Illustration only/)).toBeTruthy();
  openUrl.mockRejectedValueOnce(new Error('No external maps'));
  await fireEvent.press(screen.getByRole('button', { name: 'Preview in Google Maps' }));
  expect(alert).toHaveBeenCalledWith('Couldn’t open that link', expect.any(String));
  for (const label of ['Read route source', 'Check current road conditions', /Photo:/, 'View image licence'] as const) {
    await fireEvent.press(screen.getByRole('link', { name: label }));
  }
  expect(openUrl.mock.calls.slice(1).map(([url]) => url)).toEqual([
    route.routeSourceUrl, route.conditionsUrl, route.image.sourceUrl, route.image.licenseUrl,
  ]);
});

test('preserves helpful empty states for search and unsupported vehicles', async () => {
  const props = { rideWindow: 'all', category: 'all', query: 'no matching ride', riderLocation: null, onGuideToStart: jest.fn(), onNavigateFullRoute: jest.fn() } as const;
  const view = await render(<CuratedRouteBrowser {...props} />);
  expect(screen.getByText('No curated rides match')).toBeTruthy();
  mockVehicle = 'van';
  await view.rerender(<CuratedRouteBrowser {...props} query="" />);
  expect(screen.getByText('No reviewed routes for your vehicle yet')).toBeTruthy();
});


test('falls back safely when either route image cannot load and closes the overview', async () => {
  await openOverview();
  const images = screen.getAllByLabelText(route.image.alt);
  expect(images).toHaveLength(2);
  await fireEvent(images[0]!, 'error');
  await fireEvent(images[1]!, 'error');
  await fireEvent.press(screen.getByRole('button', { name: 'Close route overview' }));
  expect(screen.queryByRole('button', { name: 'Close route overview' })).toBeNull();
});


test('keeps a packaged photo if the overview image cannot be prefetched', async () => {
  const heroUrl = routeHeroImageUri(route.image.uri);
  jest.mocked(Image.prefetch).mockImplementation(async (uri) => {
    if (uri === heroUrl) throw new Error('Offline');
    return true;
  });
  await openOverview();
  expect(Image.prefetch).toHaveBeenCalledWith(heroUrl);
  const overviewPhoto = screen.getAllByLabelText(route.image.alt)[1]!;
  expect(overviewPhoto.props.source).not.toEqual({ uri: heroUrl });
});

test('returns to the packaged card after a prefetched card image fails', async () => {
  jest.useFakeTimers();
  try {
    await render(<CuratedRouteBrowser rideWindow="all" category="all" query={route.name} riderLocation={null} onGuideToStart={jest.fn()} onNavigateFullRoute={jest.fn()} />);
    await act(async () => { jest.advanceTimersByTime(100); });
    const card = screen.getByLabelText(route.image.alt);
    expect(card.props.source).toEqual(expect.objectContaining({ uri: expect.any(String) }));
    await fireEvent(card, 'error');
    expect(screen.getByLabelText(route.image.alt).props.source).not.toHaveProperty('uri');
  } finally {
    jest.useRealTimers();
  }
});

test('leaves an accessible route card when neither remote nor packaged art loads', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(Image.prefetch).mockRejectedValue(new Error('Offline'));
    await render(<CuratedRouteBrowser rideWindow="all" category="all" query={route.name} riderLocation={null} onGuideToStart={jest.fn()} onNavigateFullRoute={jest.fn()} />);
    await act(async () => { jest.advanceTimersByTime(100); });
    const card = screen.getByLabelText(route.image.alt);
    expect(card.props.source).not.toHaveProperty('uri');
    await fireEvent(card, 'error');
    expect(screen.queryByLabelText(route.image.alt)).toBeNull();
    expect(screen.getByRole('button', { name: `View ${route.name} route overview` })).toBeTruthy();
  } finally {
    jest.useRealTimers();
  }
});


test('the iPhone detail maps each curated stop in the same order as its named itinerary', async () => {
  Platform.OS = 'ios';
  const coordinates = [route.start, route.end];
  mockGetDrivingRoute.mockResolvedValueOnce({ coordinates, distanceMeters: 60000, durationSeconds: 3000 });
  await openOverview();
  expect(route.waypoints.length).toBeGreaterThan(0);
  for (const [index, stop] of route.waypoints.entries()) {
    const pin = screen.getByTestId(`navigation-route-stop-pin-${index + 1}`);
    expect(pin.props.coordinate).toEqual({ latitude: stop.lat, longitude: stop.lon });
    expect(pin.props.title).toBe(`Stop ${index + 1}: ${stop.label}`);
    expect(within(screen.getByTestId('curated-route-itinerary')).getByText(stop.label)).toBeTruthy();
  }
});
