import * as React from 'react';
import { Alert, Dimensions, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { CURATED_ROUTES } from '../../src/routes/curatedRoutes';
import type { CuratedRouteBrowser } from '../../src/routes/CuratedRouteBrowser';
import { ScenicRoutesScreen } from '../../src/screens/ScenicRoutesScreen';

jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(), requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(), Accuracy: { Balanced: 3 },
}));
let mockVehicleEligibility: string | null;
const mockNavigation = { canGoBack: jest.fn(), goBack: jest.fn(), navigate: jest.fn() };
let mockBrowser: React.ComponentProps<typeof CuratedRouteBrowser>;
const position = { coords: { latitude: 51.5, longitude: -0.1 } } as Location.LocationObject;
beforeEach(() => {
  jest.clearAllMocks();
  mockVehicleEligibility = 'motorcycle_large';
  mockNavigation.canGoBack.mockReturnValue(false);
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ granted: false } as Location.PermissionResponse);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted: false } as Location.PermissionResponse);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue(position);
});
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ riderVehicleEligibility: mockVehicleEligibility }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 12, right: 14 }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation }));
jest.mock('../../src/routes/CuratedRouteBrowser', () => ({ CuratedRouteBrowser: (props: React.ComponentProps<typeof CuratedRouteBrowser>) => { mockBrowser = props; return null; } }));

test('Routes fixes the title, back, and filter actions outside the scrolling body and respects safe areas', async () => {
  mockNavigation.canGoBack.mockReturnValue(true);
  const view = await render(<ScenicRoutesScreen />);
  const frame = view.getByTestId('scenic-routes-frame');
  expect(StyleSheet.flatten(frame.props.style)).toMatchObject({ paddingLeft: 12, paddingRight: 14 });
  const outer = view.getByTestId('scenic-routes-scroll');
  const content = StyleSheet.flatten(outer.props.contentContainerStyle);
  expect(outer.props.contentInsetAdjustmentBehavior).toBe('never');
  const header = view.getByTestId('scenic-routes-header');
  expect(StyleSheet.flatten(header.props.style)).toMatchObject({ paddingTop: 59 + 16 });
  expect(content.paddingTop).toBeLessThan(59);
  for (const action of [view.getByRole('header', { name: 'Routes' }), view.getByRole('button', { name: 'Go back' }), view.getByRole('button', { name: 'Filters' })]) {
    expect(header).toContainElement(action);
    expect(outer).not.toContainElement(action);
  }
  expect(outer).toContainElement(view.getByRole('button', { name: 'Coastal' }));
  expect(content.paddingBottom).toBeGreaterThan(34);
});


test('opens route search, applies a duration and category, and clears the query', async () => {
  await render(<ScenicRoutesScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
  await fireEvent.changeText(screen.getByLabelText('Search scenic routes'), 'coast');
  await fireEvent.press(screen.getByRole('button', { name: 'Under 90 min' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Coastal' }));
  expect(mockBrowser).toMatchObject({ query: 'coast', rideWindow: 'quick', category: 'coastal' });
  await fireEvent.press(screen.getByRole('button', { name: 'Clear search' }));
  expect(mockBrowser.query).toBe('');
  await fireEvent.press(screen.getByRole('button', { name: 'Close route filters' }));
  expect(screen.queryByLabelText('Search scenic routes')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Clear route filters' }));
  expect(mockBrowser).toMatchObject({ query: '', rideWindow: 'all', category: 'all' });
  expect(screen.queryByRole('button', { name: 'Clear route filters' })).toBeNull();
});

test('uses an existing location permission and hands route or start to the map', async () => {
  mockNavigation.canGoBack.mockReturnValue(true);
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ granted: true } as Location.PermissionResponse);
  await render(<ScenicRoutesScreen />);
  const route = CURATED_ROUTES[0]!;
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(mockBrowser).toMatchObject({ category: 'near', riderLocation: { lat: 51.5, lon: -0.1 } });
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  mockBrowser.onNavigateFullRoute(route);
  expect(mockNavigation.navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Map', params: expect.objectContaining({ curatedRouteId: route.id }) });
  mockBrowser.onGuideToStart(route);
  expect(mockNavigation.navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Map', params: expect.objectContaining({ lat: route.start.lat, lon: route.start.lon, label: `${route.name} start` }) });
  await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(1);
});

test('does not acquire GPS for an ordinary editorial catalog; one explicit Near me action uses existing permission', async () => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ granted: true } as Location.PermissionResponse);
  await render(<ScenicRoutesScreen />);
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(Location.getForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(mockBrowser).toMatchObject({ category: 'all', riderLocation: null });
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(mockBrowser).toMatchObject({ category: 'near', riderLocation: { lat: 51.5, lon: -0.1 } });
});

test('reselecting Near me during the same pending acquisition never launches another native GPS lookup', async () => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ granted: true } as Location.PermissionResponse);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted: true } as Location.PermissionResponse);
  let finish!: (position: Location.LocationObject) => void;
  jest.mocked(Location.getCurrentPositionAsync).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await render(<ScenicRoutesScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(screen.getByRole('button', { name: 'Near me', busy: true, disabled: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Coastal' }));
  expect(mockBrowser.category).toBe('coastal');
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(Location.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  await act(async () => { finish(position); });
  expect(mockBrowser).toMatchObject({ category: 'near', riderLocation: { lat: 51.5, lon: -0.1 } });
});

test('handles denied and unavailable location, then lets the rider try again', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(<ScenicRoutesScreen />);
    const near = screen.getByRole('button', { name: 'Near me' });
    await fireEvent.press(near);
    expect(screen.getByText('Allow location to sort routes by distance.')).toBeTruthy();
    expect(screen.getByTestId('scenic-nearby-status-glow', { includeHiddenElements: true })).toHaveProp('pointerEvents', 'none');
    expect(mockBrowser.category).toBe('all');
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted: true } as Location.PermissionResponse);
    jest.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(new Error('Unavailable'));
    await fireEvent.press(near);
    expect(screen.getByRole('alert', { name: 'Couldn’t find your current location.' })).toBeTruthy();
    expect(mockBrowser.category).toBe('all');
    await fireEvent.press(near);
    expect(mockBrowser).toMatchObject({ category: 'near', riderLocation: { lat: 51.5, lon: -0.1 } });
    expect(screen.queryByTestId('scenic-nearby-status-glow', { includeHiddenElements: true })).toBeNull();
    expect(alert).not.toHaveBeenCalled();
  } finally {
    alert.mockRestore();
  }
});


test('late GPS cannot change a more recently selected route filter', async () => {
  let resolvePosition!: (result: Location.LocationObject) => void;
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ granted: true } as Location.PermissionResponse);
  jest.mocked(Location.getCurrentPositionAsync).mockImplementationOnce(() => new Promise((resolve) => { resolvePosition = resolve; }));
  await render(<ScenicRoutesScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(screen.getByRole('button', { name: 'Near me', busy: true, disabled: true })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Coastal' }));
  await act(async () => { resolvePosition(position); });
  expect(mockBrowser.category).toBe('coastal');
  expect(screen.getByRole('button', { name: 'Near me', busy: false, disabled: false })).toBeTruthy();
});

test('failure to read the location permission still shows the normal catalog', async () => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockRejectedValueOnce(new Error('Unavailable'));
  await render(<ScenicRoutesScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(screen.getByRole('alert', { name: 'Couldn’t find your current location.' })).toBeTruthy();
  expect(mockBrowser).toMatchObject({ category: 'all', riderLocation: null });
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test('a superseded permission check cannot prompt or start GPS', async () => {
  let resolvePermission!: (result: Location.PermissionResponse) => void;
  jest.mocked(Location.getForegroundPermissionsAsync).mockImplementationOnce(() => new Promise(resolve => { resolvePermission = resolve; }));
  await render(<ScenicRoutesScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Coastal' }));
  await act(async () => { resolvePermission({ granted: false } as Location.PermissionResponse); });
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(mockBrowser).toMatchObject({ category: 'coastal', riderLocation: null });
});

test('shows existing permanently denied permission without asking again', async () => {
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValue({ granted: false, canAskAgain: false } as Location.PermissionResponse);
  await render(<ScenicRoutesScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Near me' }));
  expect(screen.getByText('Allow location to sort routes by distance.')).toBeTruthy();
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test('rechecks the selected vehicle before either route handoff', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    const view = await render(<ScenicRoutesScreen />);
    const route = CURATED_ROUTES[0]!;
    mockVehicleEligibility = null;
    await view.rerender(<ScenicRoutesScreen />);
    mockBrowser.onNavigateFullRoute(route);
    mockBrowser.onGuideToStart(route);
    expect(mockNavigation.navigate).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(2);
  } finally {
    alert.mockRestore();
  }
});

test('route cards and controls share the same inset while the duration filters share a compact row', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  try {
    await render(<ScenicRoutesScreen />);
    const header = StyleSheet.flatten(screen.getByTestId('scenic-routes-header').props.style);
    const content = StyleSheet.flatten(screen.getByTestId('scenic-routes-scroll').props.contentContainerStyle);
    expect(header.paddingHorizontal).toBe(24);
    expect(content.paddingHorizontal).toBe(header.paddingHorizontal);
    const categories = screen.getByTestId('scenic-routes-categories');
    expect(categories).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap' });
    for (const name of ['All', 'Coastal', 'Mountains', 'Countryside', 'Relaxed', 'Challenging', 'Near me']) {
      expect(categories).toContainElement(screen.getByRole('button', { name }));
      expect(screen.getByRole('button', { name })).toHaveStyle({ minHeight: 48, maxWidth: '100%' });
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    const durations = screen.getByTestId('scenic-routes-durations');
    expect(durations).toHaveStyle({ flexDirection: 'row', flexWrap: 'nowrap' });
    for (const name of ['All rides', 'Under 90 min', '90 min–3 hr', '3+ hr']) {
      const chip = screen.getByRole('button', { name });
      expect(durations).toContainElement(chip);
      expect(chip).toHaveStyle({ flex: 1, minWidth: 0, minHeight: 48 });
    }
  } finally {
    dimensions.mockRestore();
  }
});

test('duration filters use two rows when large text needs extra space', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1.8 });
  try {
    await render(<ScenicRoutesScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.getByTestId('scenic-routes-durations')).toHaveStyle({ flexWrap: 'wrap' });
    expect(screen.getByRole('button', { name: 'Under 90 min' })).toHaveStyle({ width: '48%', minHeight: 48 });
  } finally {
    dimensions.mockRestore();
  }
});

test('the vehicle shortcut opens existing vehicle details without changing eligibility or handing off a route', async () => {
  await render(<ScenicRoutesScreen />);
  expect(mockBrowser.onChangeVehicle).toEqual(expect.any(Function));
  mockBrowser.onChangeVehicle?.();
  expect(mockNavigation.navigate).toHaveBeenCalledTimes(1);
  expect(mockNavigation.navigate).toHaveBeenCalledWith('SettingsPage', { page: 'vehicle' });
  expect(mockVehicleEligibility).toBe('motorcycle_large');
});

test('narrow layout uses the reduced matching gutter and still exposes every category', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 600, scale: 2, fontScale: 2 });
  try {
    await render(<ScenicRoutesScreen />);
    expect(StyleSheet.flatten(screen.getByTestId('scenic-routes-header').props.style).paddingHorizontal).toBe(16);
    expect(StyleSheet.flatten(screen.getByTestId('scenic-routes-scroll').props.contentContainerStyle).paddingHorizontal).toBe(16);
    const categories = screen.getByTestId('scenic-routes-categories');
    for (const name of ['All', 'Coastal', 'Mountains', 'Countryside', 'Relaxed', 'Challenging', 'Near me']) {
      expect(categories).toContainElement(screen.getByRole('button', { name }));
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Countryside' }));
    expect(mockBrowser.category).toBe('countryside');
  } finally {
    dimensions.mockRestore();
  }
});
