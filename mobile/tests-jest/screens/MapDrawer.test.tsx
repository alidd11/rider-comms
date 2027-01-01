import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
beforeEach(() => { jest.requireMock('expo-secure-store').__resetPrivateCacheFixture(); });
import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AccessibilityInfo, Alert, Animated, Keyboard, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { PlaceResult } from '../../src/api/places';
import { recentPlacesStorageKey, recentSearchQueriesStorageKey } from '../../src/search/recentPlaces';
import { savedPlacesStorageKey } from '../../src/search/savedPlaces';
import { resolveSavedApplePlace } from '../../src/api/nativeMapKitPlaces';
import { MapDrawer } from '../../src/screens/MapDrawer';
import { NavigationNightContext } from '../../src/navigationTone';
import { darkColors } from '../../src/theme';
import type { MapDrawerProps } from '../../src/screens/MapDrawer';
import type { PlaceSearchHandle } from '../../src/screens/PlaceSearchBar';

const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 34 },
  frame: { x: 0, y: 0, width: 390, height: 844 },
};

// One stable client: a new object per render would re-run the search bar's
// effects forever.
const mockAuth = { riderId: 'rider-1', client: { searchNearbyPlaces: jest.fn(), searchPlaces: jest.fn(), suggestPlaces: jest.fn(), placeDetails: jest.fn() } };
jest.mock('../../src/api/nativeMapKitPlaces', () => ({ resolveSavedApplePlace: jest.fn() }));
jest.mock('../../src/screens/ApplePlaceResultsMap', () => ({ ApplePlaceResultsMap: () => null }));

jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({ unitSystem: 'km' }),
}));

const ACE: PlaceResult = { id: 'ace', name: 'Ace Cafe London', address: 'North Circular Rd', lat: 51.541, lon: -0.277, distanceMeters: 0 };

function Harness(overrides: Partial<MapDrawerProps>): React.JSX.Element {
  const [open, setOpen] = React.useState(false);
  return (
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <MapDrawer
        near={{ lat: 51.5, lon: -0.1 }}
        onRequestLocation={async () => undefined}
        onSelectPlace={jest.fn()}
        onRouteToPlace={jest.fn()}
        onGroupRide={jest.fn()}
        open={open}
        onOpenChange={setOpen}
        onPeekHeight={jest.fn()}
        bottomInset={34}
        {...overrides}
      />
    </SafeAreaProvider>
  );
}

beforeEach(async () => {
  await AsyncStorage.clear();
  riderPrivateCache.activate('rider-1');
  mockAuth.client.suggestPlaces.mockReset();
  mockAuth.client.placeDetails.mockReset();
});

it('saves a selected postcode without an Apple identifier and asks the rider to confirm a fresh result', async () => {
  const place = { ...ACE, id: 'apple:postcode-fixture', name: 'SW1A 1AA', address: 'London, England' };
  mockAuth.client.suggestPlaces.mockResolvedValue({ suggestions: [place] });
  mockAuth.client.placeDetails.mockResolvedValue({ place });
  const onSelectPlace = jest.fn();
  const onRouteToPlace = jest.fn();
  const key = savedPlacesStorageKey('rider-1');
  await render(<Harness onSelectPlace={onSelectPlace} onRouteToPlace={onRouteToPlace} />);
  await fireEvent.press(screen.getByLabelText('Set Home'));
  await fireEvent.changeText(screen.getByPlaceholderText('Your home address'), 'sw1a 1aa');
  await fireEvent.press(await screen.findByLabelText('SW1A 1AA, London, England'));
  expect(onSelectPlace).toHaveBeenCalledTimes(1);
  expect(JSON.parse((await riderPrivateCache.read(riderPrivateCache.lease('rider-1'),key))!)).toEqual({ home: { postcodeQuery: 'SW1A 1AA' } });
  expect(await AsyncStorage.getItem(recentPlacesStorageKey('rider-1'))).toBeNull();
  await fireEvent.press(screen.getByLabelText('Home, SW1A 1AA'));
  expect(screen.getByDisplayValue('SW1A 1AA')).toBeTruthy();
  expect(onRouteToPlace).not.toHaveBeenCalled();
  await fireEvent.press(await screen.findByLabelText('SW1A 1AA, London, England'));
  expect(onSelectPlace).toHaveBeenCalledTimes(2);
});

it('opens Group Ride and keeps the Home, Work and Petrol shortcuts', async () => {
  const onGroupRide = jest.fn();
  await render(<Harness onGroupRide={onGroupRide} />);
  fireEvent.press(screen.getByLabelText('Group Ride'));
  expect(onGroupRide).toHaveBeenCalledTimes(1);

  expect(screen.getByLabelText('Where to?')).toBeTruthy();
  expect(screen.getByLabelText('Set Home')).toBeTruthy();
  expect(screen.getByLabelText('Set Work')).toBeTruthy();
  expect(screen.getByLabelText('Petrol stations nearby')).toBeTruthy();
  expect(screen.queryByTestId('map-drawer-recent')).toBeNull();
});

it.each(['ios', 'android'] as const)('keeps iPhone shortcut labels on one line without changing Android (%s)', async (os) => {
  const platform = jest.replaceProperty(Platform, 'OS', os);
  try {
    await render(<Harness />);
    expect(screen.getByText('Group Ride').props.numberOfLines).toBe(1);
    expect(screen.getByText('Home').props.numberOfLines).toBe(1);
    expect(screen.getByText('Work').props.numberOfLines).toBe(1);
    expect(screen.getByText('Petrol').props.numberOfLines).toBe(1);
    expect(Boolean(screen.queryByText('Join or host'))).toBe(os === 'android');
    expect(Boolean(screen.queryByText('Set home'))).toBe(os === 'android');
    expect(screen.getByLabelText('Set Home')).toBeTruthy();
  } finally { platform.restore(); }
});

it('opens the nearby category grid from the map drawer even with recent searches', async () => {
  await AsyncStorage.setItem(recentSearchQueriesStorageKey('rider-1'), JSON.stringify(['London Bridge']));
  await AsyncStorage.setItem(recentPlacesStorageKey('rider-1'), JSON.stringify([ACE]));
  mockAuth.client.searchNearbyPlaces.mockResolvedValueOnce({ places: [{ ...ACE, id: 'coffee-discovery', lat: 51.501, lon: -0.101 }] });
  const onSelectPlace = jest.fn();
  const onRouteToPlace = jest.fn();
  await render(<Harness onSelectPlace={onSelectPlace} onRouteToPlace={onRouteToPlace} />);
  const field = screen.getByLabelText('Where to?');
  expect(field.props.accessibilityHint).toBe('Search for a place or address');
  await slide(-120);
  expect(screen.getByRole('header', { name: 'Discover nearby' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Search again: London Bridge' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Bike shops' })).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Coffee' }));
  await fireEvent.press(await screen.findByRole('button', { name: 'Ace Cafe London, North Circular Rd' }));
  expect(onSelectPlace).toHaveBeenCalledTimes(1);
  expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'coffee-discovery' }));
  expect(onRouteToPlace).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Where to?')).toBeTruthy();
});

it('chooses Home the first time, then starts the route there in one tap', async () => {
  await AsyncStorage.setItem(recentPlacesStorageKey('rider-1'), JSON.stringify([ACE]));
  const onSelectPlace = jest.fn();
  const onRouteToPlace = jest.fn();
  await render(<Harness onSelectPlace={onSelectPlace} onRouteToPlace={onRouteToPlace} />);

  await fireEvent.press(screen.getByLabelText('Set Home'));
  expect(screen.getByText('Choose your Home')).toBeTruthy();
  await fireEvent.press(await screen.findByLabelText(/^Recent place: Ace Cafe London/));
  expect(onSelectPlace).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'ace' }));
  expect(JSON.parse(await riderPrivateCache.read(riderPrivateCache.lease('rider-1'),savedPlacesStorageKey('rider-1')) ?? '{}').home.id).toBe('ace');

  onSelectPlace.mockClear();
  await fireEvent.press(screen.getByLabelText(/^Home, Ace Cafe London(, .+)?$/));
  expect(onRouteToPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'ace' }));
  expect(onSelectPlace).not.toHaveBeenCalled();
  expect(screen.queryByText('Choose your Home')).toBeNull();
});

it('changes or removes a saved place on a long press', async () => {
  await AsyncStorage.setItem(savedPlacesStorageKey('rider-1'), JSON.stringify({ work: ACE }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<Harness />);

  await fireEvent(await screen.findByLabelText(/^Work, Ace Cafe London(, .+)?$/), 'longPress');
  const buttons = alert.mock.calls[0][2] ?? [];
  expect(buttons.map((button) => button.text)).toEqual(['Change Work', 'Remove Work', 'Cancel']);
  await act(async () => { buttons[1].onPress?.(); });
  expect(screen.getByLabelText('Set Work')).toBeTruthy();
  expect(JSON.parse(await riderPrivateCache.read(riderPrivateCache.lease('rider-1'),savedPlacesStorageKey('rider-1')) ?? '{}').work).toBeUndefined();
  alert.mockRestore();
});

it('Petrol opens search on nearby petrol stations', async () => {
  await render(<Harness />);
  await fireEvent.press(screen.getByLabelText('Petrol stations nearby'));
  // Only the active search panel is visible; the base shortcut steps aside.
  expect(screen.getAllByText('Nearby')).toHaveLength(1);
  expect(screen.queryByTestId('drawer-petrol')).toBeNull();
  expect(screen.getByRole('button', { name: 'Type a place or address' }).props.accessibilityValue).toEqual({ text: 'Petrol' });
  expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
});

it('opens to recent places, and a chosen place closes it again', async () => {
  await AsyncStorage.setItem(recentPlacesStorageKey('rider-1'), JSON.stringify([ACE]));
  const onSelectPlace = jest.fn();
  await render(<Harness onSelectPlace={onSelectPlace} />);

  await fireEvent.press(screen.getByLabelText('Show recent places'));
  await act(async () => {});
  expect(screen.getByLabelText('Hide recent places')).toBeTruthy();
  expect(screen.getByText('Ace Cafe London')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('map-drawer-recent').props.style).height).toBeGreaterThan(250);

  await fireEvent.press(screen.getByLabelText('Recent place: Ace Cafe London, North Circular Rd'));
  expect(onSelectPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'ace' }));
  expect(screen.queryByTestId('map-drawer-recent')).toBeNull();
});

it('shows Android Discover on the first swipe without requesting location or results', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const onRequestLocation = jest.fn(async () => undefined);
    mockAuth.client.searchNearbyPlaces.mockClear();
    await render(<Harness near={null} onRequestLocation={onRequestLocation} />);
    expect(screen.queryByText('Discover nearby')).toBeNull();
    await slide(-120);
    expect(screen.getAllByText('Discover nearby')).toHaveLength(1);
    expect(screen.getByText('No recent places yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bike parking' })).toBeTruthy();
    expect(StyleSheet.flatten(screen.getByTestId('map-drawer-recent').props.style).height).toBeGreaterThan(250);
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    expect(onRequestLocation).not.toHaveBeenCalled();
    expect(mockAuth.client.searchNearbyPlaces).not.toHaveBeenCalled();
    expect(mockAuth.client.suggestPlaces).not.toHaveBeenCalled();
    await slide(120);
    expect(screen.queryByText('Discover nearby')).toBeNull();
  } finally { android.restore(); }
});

it('reports its resting height so the map controls can sit above it', async () => {
  const onPeekHeight = jest.fn();
  await render(<Harness onPeekHeight={onPeekHeight} />);
  // The drawer carries pan handlers, which the testing library reads as
  // touch-disabled, so call its layout handler directly.
  await act(async () => {
    screen.getByTestId('map-drawer').props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 190 } } });
  });
  expect(onPeekHeight).toHaveBeenCalledWith(190);
});

// The drawer's slide runs through PanResponder, which reads the responder
// system's touch history; build one so a test can slide a finger.
function touchAt(previousY: number, currentY: number, time: number) {
  return {
    nativeEvent: { touches: [], changedTouches: [] },
    touchHistory: {
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: time,
      touchBank: [{
        touchActive: true,
        startPageX: 200, startPageY: 500, startTimeStamp: 0,
        previousPageX: 200, previousPageY: previousY, previousTimeStamp: time - 1,
        currentPageX: 200, currentPageY: currentY, currentTimeStamp: time,
      }],
    },
  };
}

async function slide(dy: number): Promise<void> {
  const drawer = screen.getByTestId('map-drawer');
  await act(async () => {
    const start = touchAt(500, 480, 1);
    // The capture phase records the movement; the bubble phase decides.
    drawer.props.onMoveShouldSetResponderCapture(start);
    expect(drawer.props.onMoveShouldSetResponder(start)).toBe(true);
    drawer.props.onResponderGrant(start);
    const moved = touchAt(480, 500 + dy, 2);
    drawer.props.onResponderMove(moved);
    drawer.props.onResponderRelease(moved);
  });
}

it('a slide follows the finger and snaps open or closed, with a haptic tick', async () => {
  const Haptics = jest.requireMock('expo-haptics') as { selectionAsync: jest.Mock };
  Haptics.selectionAsync.mockClear();
  await render(<Harness />);

  await slide(-120);
  expect(screen.getByLabelText('Hide recent places')).toBeTruthy();
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

  // A short pull down leaves it open, with no tick.
  await slide(30);
  expect(screen.getByLabelText('Hide recent places')).toBeTruthy();
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

  await slide(140);
  expect(screen.getByLabelText('Show recent places')).toBeTruthy();
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);

  // A slide the system takes away settles back where it was.
  const drawer = screen.getByTestId('map-drawer');
  await act(async () => {
    const start = touchAt(500, 480, 3);
    drawer.props.onMoveShouldSetResponderCapture(start);
    drawer.props.onMoveShouldSetResponder(start);
    drawer.props.onResponderGrant(start);
    drawer.props.onResponderTerminate(touchAt(480, 400, 4));
  });
  expect(screen.getByLabelText('Show recent places')).toBeTruthy();
});

it('press and hold on an empty Home goes straight to choosing it, and Change reopens search', async () => {
  await AsyncStorage.setItem(savedPlacesStorageKey('rider-1'), JSON.stringify({ work: ACE }));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<Harness />);

  await fireEvent(screen.getByLabelText('Set Home'), 'longPress');
  expect(screen.getByText('Choose your Home')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByLabelText('Back to map'));

  // Screen readers reach the same choice through an accessibility action.
  await fireEvent(await screen.findByLabelText(/^Work, Ace Cafe London(, .+)?$/), 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
  const buttons = alert.mock.calls[0][2] ?? [];
  await act(async () => { buttons[0].onPress?.(); });
  expect(screen.getByText('Choose your Work')).toBeTruthy();
  // Search shows the place Work is now, and can remove it.
  expect(screen.getByText('Now: Ace Cafe London')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Remove Work'));
  expect(screen.queryByText('Choose your Work')).toBeNull();
  expect(screen.getByLabelText('Set Work')).toBeTruthy();
  expect(JSON.parse(await riderPrivateCache.read(riderPrivateCache.lease('rider-1'),savedPlacesStorageKey('rider-1')) ?? '{}').work).toBeUndefined();
  alert.mockRestore();
});


it('loads an Apple shortcut at tap time and leaves the stored reference intact on failure', async () => {
  const key = savedPlacesStorageKey('rider-1');
  await AsyncStorage.setItem(key, JSON.stringify({ home: { applePlaceId: 'apple-home' } }));
  const resolve = jest.mocked(resolveSavedApplePlace);
  const onRouteToPlace = jest.fn();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    resolve.mockResolvedValueOnce({ ...ACE, id: 'apple:apple-home' }).mockRejectedValueOnce(new Error('offline'));
    await render(<Harness onRouteToPlace={onRouteToPlace} />);
    const home = await screen.findByLabelText('Home');
    await fireEvent.press(home);
    expect(resolve).toHaveBeenCalledWith('apple-home');
    expect(onRouteToPlace).toHaveBeenCalledWith(expect.objectContaining({ id: 'apple:apple-home' }));
    await fireEvent.press(home);
    expect(alert).toHaveBeenLastCalledWith('Saved place unavailable', expect.any(String));
    expect(onRouteToPlace).toHaveBeenCalledTimes(1);
    expect(JSON.parse((await riderPrivateCache.read(riderPrivateCache.lease('rider-1'),key))!)).toEqual({ home: { applePlaceId: 'apple-home' } });
    await fireEvent(home, 'longPress');
    expect(alert).toHaveBeenLastCalledWith('Home', 'Manage this saved place.', expect.any(Array));
  } finally {
    alert.mockRestore();
    resolve.mockReset();
  }
});

it('never starts an older shortcut route after a second tap supersedes it', async () => {
  await AsyncStorage.setItem(savedPlacesStorageKey('rider-1'), JSON.stringify({
    home: { applePlaceId: 'apple-home' }, work: { applePlaceId: 'apple-work' },
  }));
  const resolve = jest.mocked(resolveSavedApplePlace);
  let complete!: (result: PlaceResult) => void;
  resolve.mockImplementationOnce(() => new Promise(done => { complete = done; }))
    .mockResolvedValueOnce({ ...ACE, id: 'apple:apple-work' });
  const onRouteToPlace = jest.fn();
  try {
    await render(<Harness onRouteToPlace={onRouteToPlace} />);
    await fireEvent.press(await screen.findByLabelText('Home'));
    await fireEvent.press(screen.getByLabelText('Work'));
    await act(async () => complete({ ...ACE, id: 'apple:apple-home' }));
    expect(onRouteToPlace.mock.calls).toEqual([[expect.objectContaining({ id: 'apple:apple-work' })]]);
  } finally {
    resolve.mockReset();
  }
});


it('reopens typed iPhone recents from the map drawer instead of routing to stored coordinates', async () => {
  await AsyncStorage.setItem(recentSearchQueriesStorageKey('rider-1'), JSON.stringify(['N8 8AA']));
  const onSelectPlace = jest.fn();
  await render(<Harness onSelectPlace={onSelectPlace} />);
  await fireEvent.press(screen.getByLabelText('Show recent places'));
  await fireEvent.press(await screen.findByLabelText('Search again: N8 8AA'));
  expect(screen.getByDisplayValue('N8 8AA')).toBeTruthy();
  expect(onSelectPlace).not.toHaveBeenCalled();
});

it('shows a single iPhone discovery/search surface and restores the drawer on close', async () => {
  const ios = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    await render(<Harness />);
    expect(screen.getByTestId('drawer-group-ride')).toBeTruthy();
    expect(screen.queryByText('Discover nearby')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Discover nearby' })).toBeNull();
    await slide(-120);
    expect(screen.getByRole('header', { name: 'Discover nearby' })).toBeTruthy();
    expect(screen.getAllByText('Discover nearby')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Petrol' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Where to?' }));
    expect(screen.getByPlaceholderText('Search for a place')).toBeTruthy();
    expect(screen.queryByText('Discover nearby')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Where to?' })).toBeNull();
    expect(screen.queryByTestId('drawer-group-ride')).toBeNull();
    expect(screen.getAllByTestId('map-drawer-search-panel')).toHaveLength(1);
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to map' }));
    expect(screen.getByRole('button', { name: 'Where to?' })).toBeTruthy();
    expect(screen.getAllByText('Discover nearby')).toHaveLength(1);
    expect(screen.getByTestId('drawer-group-ride')).toBeTruthy();
  } finally { ios.restore(); }
});

it('opens the existing search from an explicit route request and does not reopen on an unchanged request', async () => {
  const original = Platform.OS;
  Platform.OS = 'ios';
  try {
    const view = await render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Back to map' })).toBeNull();
    await view.rerender(<Harness destinationSearchRequest={1} />);
    expect(await screen.findByRole('button', { name: 'Back to map' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to map' }));
    await view.rerender(<Harness destinationSearchRequest={1} />);
    expect(screen.queryByRole('button', { name: 'Back to map' })).toBeNull();
    await view.rerender(<Harness destinationSearchRequest={2} />);
    expect(await screen.findByRole('button', { name: 'Back to map' })).toBeTruthy();
  } finally {
    Platform.OS = original;
  }
});


it('switches the drawer and search sheet to the map’s night colours without changing the system theme', async () => {
  const tree = (night: boolean) => <NavigationNightContext.Provider value={night}><Harness /></NavigationNightContext.Provider>;
  const { rerender } = await render(tree(false));
  const day = StyleSheet.flatten(screen.getByTestId('map-drawer').props.style);
  expect(day.backgroundColor).not.toEqual(darkColors.surface);

  await rerender(tree(true));
  expect(StyleSheet.flatten(screen.getByTestId('map-drawer').props.style)).toMatchObject({
    backgroundColor: darkColors.surface,
    borderColor: darkColors.border,
  });
  expect(StyleSheet.flatten(screen.getByText('Where to?').props.style).color).toBe(darkColors.textSecondary);
  expect(StyleSheet.flatten(screen.getByRole('button', { name: 'Where to?' }).props.style)).toMatchObject({
    backgroundColor: darkColors.surfaceRaised,
    borderColor: darkColors.border,
  });
  await fireEvent.press(screen.getByLabelText('Where to?'));
  expect(StyleSheet.flatten((await screen.findByTestId('map-drawer-search-panel')).props.style).backgroundColor).toBe(darkColors.background);
  await rerender(tree(false));
  expect(StyleSheet.flatten(screen.getByTestId('map-drawer-search-panel').props.style).backgroundColor).not.toBe(darkColors.background);
});

it('shows iPhone Discover on the first swipe without opening search or fetching', async () => {
  const ios = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockAuth.client.searchNearbyPlaces.mockClear();
    await render(<Harness />);
    await slide(-120);
    expect(screen.getByRole('header', { name: 'Discover nearby' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bike parking' })).toBeTruthy();
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    expect(mockAuth.client.searchNearbyPlaces).not.toHaveBeenCalled();
    expect(mockAuth.client.suggestPlaces).not.toHaveBeenCalled();
  } finally { ios.restore(); }
});

it('keeps typed and category results inside the iPhone drawer rather than a modal', async () => {
  const ios = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    await render(<Harness />);
    await slide(-120);
    await fireEvent.press(screen.getByRole('button', { name: 'Bike shops' }));
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    expect(screen.getByTestId('map-drawer-search-panel')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Type a place or address' })).toBeTruthy();
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Type a place or address' }));
    const input = screen.getByPlaceholderText('Search for a place');
    expect(input.props.autoFocus).toBe(true);
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to map' }));
    expect(screen.queryByTestId('map-drawer-search-panel')).toBeNull();
    expect(screen.getByRole('header', { name: 'Discover nearby' })).toBeTruthy();
  } finally { ios.restore(); }
});

it.each(['ios', 'android'] as const)('%s drops a typed place lookup when the drawer unmounts', async (platform) => {
  const currentPlatform = jest.replaceProperty(Platform, 'OS', platform);
  try {
    const place = { ...ACE, id: 'late-place', name: 'Late cafe fixture' };
    mockAuth.client.suggestPlaces.mockResolvedValue({ suggestions: [place] });
    let complete!: (answer: { place: PlaceResult }) => void;
    mockAuth.client.placeDetails.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    const onSelectPlace = jest.fn();
    const view = await render(<Harness onSelectPlace={onSelectPlace} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Where to?' }));
    await fireEvent.changeText(screen.getByPlaceholderText('Search for a place'), 'Late cafe');
    await fireEvent.press(await screen.findByRole('button', { name: 'Late cafe fixture, North Circular Rd' }));
    expect(mockAuth.client.placeDetails).toHaveBeenCalledTimes(1);
    await view.unmount();
    await act(async () => { complete({ place }); });
    expect(onSelectPlace).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(recentPlacesStorageKey('rider-1'))).toBeNull();
  } finally { currentPlatform.restore(); }
});

it('uses the existing Android categories and provider inside the same drawer', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const place = { ...ACE, id: 'android-bikes', name: 'Bike shop fixture', lat: 51.502, lon: -0.11 };
    mockAuth.client.searchPlaces.mockResolvedValueOnce({ places: [place] });
    const select = jest.fn();
    await render(<Harness onSelectPlace={select} />);
    await slide(-120);
    await fireEvent.press(screen.getByRole('button', { name: 'Bike shops' }));
    expect(screen.getAllByTestId('map-drawer-search-panel')).toHaveLength(1);
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    expect(screen.queryByText('Discover nearby')).toBeNull();
    expect(screen.getByText('Place data from Google Maps')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Type a place or address' }).props.accessibilityValue).toEqual({ text: 'Bike shops' });
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    await fireEvent.press(await screen.findByRole('button', { name: 'Bike shop fixture, North Circular Rd' }));
    expect(mockAuth.client.searchPlaces).toHaveBeenCalledTimes(1);
    expect(mockAuth.client.searchPlaces).toHaveBeenCalledWith('motorcycle shop', { lat: 51.5, lon: -0.1 });
    expect(select).toHaveBeenCalledWith(expect.objectContaining({ id: 'android-bikes' }));
  } finally { android.restore(); }
});

it('handles Android back through the map search control and restores the same drawer', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  try {
    const searchHandleRef = React.createRef<PlaceSearchHandle>();
    await render(<Harness searchHandleRef={searchHandleRef} />);
    await slide(-120);
    expect(searchHandleRef.current?.closeInlineSearch()).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Where to?' }));
    expect(screen.getByPlaceholderText('Search for a place').props.autoFocus).toBe(true);
    expect(screen.getByTestId('map-drawer-search-shield', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('drawer-group-ride')).toBeNull();
    expect(screen.queryByTestId('place-search-modal')).toBeNull();
    await act(async () => { expect(searchHandleRef.current?.closeInlineSearch()).toBe(true); });
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(searchHandleRef.current?.closeInlineSearch()).toBe(false);
    expect(screen.queryByTestId('map-drawer-search-panel')).toBeNull();
    expect(screen.getAllByText('Discover nearby')).toHaveLength(1);
    expect(screen.getByTestId('drawer-group-ride')).toBeTruthy();
  } finally { dismiss.mockRestore(); android.restore(); }
});

it('does not fetch Android category results without permission and retains the retry control', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const onRequestLocation = jest.fn(async () => undefined);
    mockAuth.client.searchNearbyPlaces.mockClear();
    await render(<Harness near={null} onRequestLocation={onRequestLocation} />);
    await slide(-120);
    await fireEvent.press(screen.getByRole('button', { name: 'Coffee' }));
    expect(screen.getByText('Location needed')).toBeTruthy();
    expect(onRequestLocation).toHaveBeenCalledTimes(1);
    expect(mockAuth.client.searchNearbyPlaces).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Try location again' }));
    expect(onRequestLocation).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to map' }));
    expect(screen.getAllByText('Discover nearby')).toHaveLength(1);
  } finally { android.restore(); }
});

it('keeps the Android Home picker in its existing standalone modal', async () => {
  const android = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    const searchHandleRef = React.createRef<PlaceSearchHandle>();
    await render(<Harness searchHandleRef={searchHandleRef} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Set Home' }));
    expect(screen.getByTestId('place-search-modal')).toBeTruthy();
    expect(screen.getByTestId('full-place-search')).toBeTruthy();
    expect(screen.getByPlaceholderText('Your home address').props.autoFocus).toBe(true);
    expect(searchHandleRef.current?.closeInlineSearch()).toBe(false);
    expect(screen.queryByTestId('map-drawer-search-panel')).toBeNull();
  } finally { android.restore(); }
});


it('respects reduced motion and keeps Discovery usable if recent-place storage fails', async () => {
  const reducedMotion = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  const recentStorage = jest.mocked(AsyncStorage.getItem);
  const stored = recentStorage.getMockImplementation();
  if (!stored) throw new Error('Expected the AsyncStorage test implementation');
  recentStorage.mockImplementation(async (key, callback) => {
    if (key === recentPlacesStorageKey('rider-1')) throw new Error('Recent storage temporarily unavailable');
    return stored(key, callback);
  });
  const timing = jest.spyOn(Animated, 'timing');
  try {
    await render(<Harness />);
    await act(async () => { await Promise.resolve(); });
    timing.mockClear();
    await slide(-120);
    expect(screen.getByRole('header', { name: 'Discover nearby' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Coffee' })).toBeTruthy();
    expect(screen.queryByText('Ace Cafe London')).toBeNull();
    expect(timing).not.toHaveBeenCalled();
  } finally {
    reducedMotion.mockRestore();
    recentStorage.mockImplementation(stored);
    timing.mockRestore();
  }
});
