import * as React from 'react';
import { Alert, Dimensions, Image, Linking, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { CuratedRouteBrowser } from '../../src/routes/CuratedRouteBrowser';
import { CURATED_ROUTES, googleMapsDirectionsUrl } from '../../src/routes/curatedRoutes';
import { routeHeroImageUri } from '../../src/routes/routeImages';
import { mapSheetSurface, mapSheetTopInset } from '../../src/screens/mapSheetSurface';

const mockGetDrivingRoute = jest.fn().mockResolvedValue(null);
const mockClient = { getDrivingRoute: mockGetDrivingRoute };
const mockFit = jest.fn();
let mockVehicle: string | null = 'motorcycle_large';
let mockRiderVehicle: string = 'motorcycle_large';
const mockAvoidance = { highways: false, tolls: false, ferries: false };
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient }) }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ riderVehicleEligibility: mockVehicle, riderVehicle: mockRiderVehicle, routeAvoidance: mockAvoidance }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 12, right: 14 }) }));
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
  mockVehicle = 'motorcycle_large';
  mockRiderVehicle = 'motorcycle_large';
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

test.each([['ios', 844, true], ['ios', 640, false], ['android', 844, false]] as const)(
  'uses the search sheet on %s at %i points only when it fits',
  async (platform, height, compact) => {
    Platform.OS = platform;
    jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height, scale: 3, fontScale: 1 });
    await openOverview();
    const panel = screen.getByTestId('scenic-route-overview-panel');
    expect(panel.props.accessibilityViewIsModal).toBe(true);
    const style = StyleSheet.flatten(panel.props.style);
    if (compact) {
      expect(style).toMatchObject({ ...StyleSheet.flatten(mapSheetSurface.shape), marginTop: mapSheetTopInset(height, 59) });
    } else {
      expect(style.marginTop).toBeUndefined();
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Close route overview' }));
  },
);

test('keeps overview artwork full-bleed, with safe-area padding on its copy and controls', async () => {
  await openOverview();
  const scroll = screen.getByTestId('scenic-route-overview-scroll');
  expect(scroll.props.contentInsetAdjustmentBehavior).toBe('never');
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingTop).toBeUndefined();
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle).paddingBottom).toBeGreaterThan(34);
  expect(StyleSheet.flatten(screen.getByTestId('scenic-route-hero-copy').props.style)).toMatchObject({
    paddingLeft: 12 + 24,
    paddingRight: 14 + 24,
    paddingTop: expect.any(Number),
  });
  await fireEvent.press(screen.getByRole('button', { name: 'Close route overview' }));
  expect(screen.queryByTestId('scenic-route-overview-scroll')).toBeNull();
});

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
  expect(screen.getByText(new RegExp('^' + route.waypoints.length + ' planned stops?$'))).toBeTruthy();
  expect(screen.queryByText(/guide estimate/)).toBeNull();
  await fireEvent(screen.getByTestId('scenic-native-map'), 'layout');
  expect(mockFit).toHaveBeenCalledWith([
    { latitude: 51.3, longitude: -0.6 }, { latitude: 51.25, longitude: -0.55 },
    ...[route.start, ...route.waypoints, route.end].map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
  ], expect.objectContaining({ animated: false }));
  await fireEvent.press(screen.getByRole('button', { name: `Navigate only to the start of ${route.name}` }));
  expect(guide).toHaveBeenCalledWith(route);
});

test('dismisses the overview from its close control without starting guidance', async () => {
  const { navigate, guide } = await openOverview();
  await fireEvent.press(screen.getByRole('button', { name: 'Close route overview' }));
  expect(screen.queryByRole('button', { name: 'Close route overview' })).toBeNull();
  expect(navigate).not.toHaveBeenCalled();
  expect(guide).not.toHaveBeenCalled();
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
  expect(screen.getByText('A7 Borders Drive')).toBeTruthy();
  expect(screen.queryByText(route.name)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: /A7 Borders Drive/ }));
  expect(screen.getByText(/not height, width, weight or towing-aware routing/)).toBeTruthy();
  mockVehicle = null;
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


test.each([
  ['pedal_bike', 'Bristol and Bath Railway Path', 'https://www.walkwheelcycletrust.org.uk/bbrp/'],
  ['moped', 'A7: Selkirk to Hawick', 'https://www.visitscotland.com/planning/travel-in-scotland/driving-road-trips/borders-historic-route'],
])('offers %s a guide without a driving request or navigation button', async (vehicle, title, source) => {
  Platform.OS = 'ios';
  mockVehicle = null;
  mockRiderVehicle = vehicle;
  const props = { rideWindow: 'all', category: 'all', query: '', riderLocation: null, onGuideToStart: jest.fn(), onNavigateFullRoute: jest.fn() } as const;
  const view = await render(<CuratedRouteBrowser {...props} />);
  const card = () => screen.getByRole('button', { name: `View ${title} guide` });
  expect(card()).toBeTruthy();
  expect(screen.getByText('Guide only')).toBeTruthy();
  expect(screen.getByText(`Vehicle · ${vehicle === 'moped' ? 'Moped' : 'Pedal bike'}`)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Read official route guide' })).toBeNull();
  await fireEvent.press(card());
  expect(screen.getByRole('header', { name: title })).toBeTruthy();
  expect(screen.getByText('Turn-by-turn directions aren’t available for this guide.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /navigate|overview/i })).toBeNull();
  await fireEvent.press(screen.getByRole('link', { name: 'Read official route guide' }));
  await fireEvent.press(screen.getByRole('link', { name: 'Check route conditions' }));
  expect(openUrl.mock.calls[0]).toEqual([source]);
  expect(openUrl.mock.calls[1]?.[0]).toMatch(/^https:\/\//);
  expect(mockGetDrivingRoute).not.toHaveBeenCalled();
  expect(props.onNavigateFullRoute).not.toHaveBeenCalled();
  expect(props.onGuideToStart).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Close route guide' }));
  expect(screen.queryByRole('link', { name: 'Read official route guide' })).toBeNull();
  await view.rerender(<CuratedRouteBrowser {...props} category="near" riderLocation={{ lat: 51.5, lon: -0.1 }} />);
  expect(card()).toBeTruthy();
  expect(screen.getByText(/Near me sorts eligible routes by straight-line distance/)).toBeTruthy();
  for (const category of ['mountain', 'challenging'] as const) {
    await view.rerender(<CuratedRouteBrowser {...props} category={category} />);
    expect(screen.queryByRole('button', { name: `View ${title} guide` })).toBeNull();
    expect(screen.getByText('Try All or clear your filters to find the guide for this vehicle.')).toBeTruthy();
  }
  await view.rerender(<CuratedRouteBrowser {...props} query="no such guide" />);
  expect(screen.queryByRole('header', { name: title })).toBeNull();
  expect(screen.getByText('No curated rides match')).toBeTruthy();
});

test('keeps Nearby sorting but only displays mileage for the route itself', async () => {
  await render(<CuratedRouteBrowser rideWindow="all" category="near" query={route.name}
    riderLocation={{ lat: 54.8, lon: -1.5 }} onGuideToStart={jest.fn()} onNavigateFullRoute={jest.fn()} />);
  expect(screen.getByText(`${route.distanceMiles} mi`)).toBeTruthy();
  expect(screen.queryByText(/straight line|mi to start/i)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: `View ${route.name} route overview` }));
  expect(screen.getByText('Guide distance')).toBeTruthy();
  expect(screen.queryByText(/straight line to start/i)).toBeNull();
});

test('measures the safe container rather than the physical viewport when sizing route cards', async () => {
  await render(<CuratedRouteBrowser rideWindow="all" category="all" query={route.name}
    riderLocation={null} onGuideToStart={jest.fn()} onNavigateFullRoute={jest.fn()} />);
  const card = () => screen.getByRole('button', { name: `View ${route.name} route overview` });
  const layout = async (width: number) => fireEvent(screen.getByTestId('scenic-route-card-grid'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width, height: 210 } },
  });
  await layout(364);
  expect(card()).toHaveStyle({ width: '100%' });
  await layout(700);
  expect(card()).toHaveStyle({ width: 345 });
  await layout(315);
  expect(card()).toHaveStyle({ width: '100%' });
});
