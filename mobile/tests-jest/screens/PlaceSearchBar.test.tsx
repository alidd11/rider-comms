import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
beforeEach(() => {
  jest.requireMock('expo-secure-store').__resetPrivateCacheFixture();
});
import * as React from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Dimensions, Keyboard, Platform, StyleSheet, TextInput } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ApiError } from '../../src/api/client';
import type { PlaceSuggestionSummary, PlaceSummary } from '../../src/api/client';
import { PLACE_SEARCH_DEBOUNCE_MS, PLACE_SUGGEST_DEBOUNCE_MS } from '../../src/api/places';
import type { PlaceResult } from '../../src/api/places';
import { recentPlacesStorageKey, recentSearchQueriesStorageKey } from '../../src/search/recentPlaces';
import { PlaceSearchBar } from '../../src/screens/PlaceSearchBar';
import type { PlaceSearchHandle } from '../../src/screens/PlaceSearchBar';

const RIDER_ID = 'rider-1';
const NEAR = { lat: 51.5, lon: -0.1 };
const SAFE_AREA_METRICS = {
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
  frame: { x: 0, y: 0, width: 320, height: 640 },
};

const mockClient = {
  searchPlaces: jest.fn<Promise<{ places: PlaceSummary[] }>, [string, { lat: number; lon: number }]>(),
  searchNearbyPlaces: jest.fn<Promise<{ places: PlaceSummary[] }>, [readonly string[], { lat: number; lon: number }]>(),
  suggestPlaces: jest.fn<Promise<{ suggestions: PlaceSuggestionSummary[]; unconfirmed?: PlaceSuggestionSummary[] }>, [string, { lat: number; lon: number } | null, string]>(),
  placeDetails: jest.fn<Promise<{ place: PlaceSummary }>, [string, string]>(),
};

jest.mock('../../src/screens/ApplePlaceResultsMap', () => ({ ApplePlaceResultsMap: () => null }));

jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => ({ riderId: 'rider-1', client: mockClient }),
}));

jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({ unitSystem: 'km' }),
}));

function place(id: string, name: string, lat = 51.501, lon = -0.1): PlaceSummary {
  return { id, name, address: `${name} address`, lat, lon };
}

function suggestion(id: string, name: string, distanceMeters?: number): PlaceSuggestionSummary {
  return { id, name, address: `${name} address`, ...(distanceMeters === undefined ? {} : { distanceMeters }) };
}

interface Props {
  near: { lat: number; lon: number } | null;
  onSelect: jest.Mock<void, [PlaceResult]>;
  onRequestLocation: jest.Mock<Promise<void>, []>;
}

async function renderSearchBar(overrides: Partial<Props> = {}) {
  const props: Props = {
    near: NEAR,
    onSelect: jest.fn(),
    onRequestLocation: jest.fn(async () => undefined),
    ...overrides,
  };
  await render(
    <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
      <PlaceSearchBar {...props} />
    </SafeAreaProvider>,
  );
  await act(async () => {});
  return props;
}

async function openSearch() {
  await fireEvent.press(screen.getByLabelText('Where to?'));
}

async function startTyping() {
  const field = screen.queryByRole('button', { name: 'Type a place or address' });
  if (field) await fireEvent.press(field);
}

async function typeQuery(value: string) {
  await startTyping();
  await fireEvent.changeText(screen.getByPlaceholderText('Search for a place'), value);
  await act(async () => { jest.advanceTimersByTime(PLACE_SUGGEST_DEBOUNCE_MS); });
}

beforeEach(async () => {
  jest.useFakeTimers();
  mockClient.searchPlaces.mockReset();
  mockClient.searchNearbyPlaces.mockReset();
  mockClient.suggestPlaces.mockReset();
  mockClient.placeDetails.mockReset();
  await AsyncStorage.clear();
  riderPrivateCache.activate(RIDER_ID);
});

afterEach(() => {
  jest.useRealTimers();
});

// PlaceSearchBar keeps a module-level session cache of successful searches,
// so each test below uses its own query/category to avoid cross-test hits.

test('suggests places as the rider types, after a short pause', async () => {
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion('p1', 'Bike Cafe', 1200)] });
  await renderSearchBar();
  await openSearch();

  await startTyping();
  await fireEvent.changeText(screen.getByPlaceholderText('Search for a place'), 'bike ca');
  await fireEvent.changeText(screen.getByPlaceholderText('Search for a place'), 'bike cafe');
  await act(async () => { jest.advanceTimersByTime(PLACE_SUGGEST_DEBOUNCE_MS - 1); });
  expect(mockClient.suggestPlaces).not.toHaveBeenCalled();
  await act(async () => { jest.advanceTimersByTime(1); });

  expect(mockClient.suggestPlaces).toHaveBeenCalledTimes(1);
  expect(mockClient.suggestPlaces).toHaveBeenCalledWith('bike cafe', NEAR, expect.stringMatching(/^rc[0-9a-f]{30}$/));
  await act(async () => {});
  expect(await screen.findByText('Bike Cafe')).toBeTruthy();
  // Provider distances are straight-line estimates, never route mileage.
  expect(screen.queryByText('1.2 km')).toBeNull();
});

test('picking a suggestion looks it up in the same session, hands it to the map and remembers it', async () => {
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion('p2', 'Fuel Stop')] });
  mockClient.placeDetails.mockResolvedValue({ place: place('p2', 'Fuel Stop') });
  const props = await renderSearchBar();
  await openSearch();
  await typeQuery('fuel stop');

  await fireEvent.press(await screen.findByLabelText('Fuel Stop, Fuel Stop address'));
  await act(async () => {});

  const token = mockClient.suggestPlaces.mock.calls[0]![2];
  expect(mockClient.placeDetails).toHaveBeenCalledWith('p2', token);
  expect(props.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2', name: 'Fuel Stop', lat: 51.501 }));
  const stored = JSON.parse((await riderPrivateCache.read(riderPrivateCache.lease(RIDER_ID), recentPlacesStorageKey(RIDER_ID)))!) as PlaceResult[];
  expect(stored.map((item) => item.id)).toEqual(['p2']);

  // The pick ended that session: the next search starts a new one.
  await openSearch();
  await typeQuery('fuel again');
  expect(mockClient.suggestPlaces.mock.calls[1]![2]).not.toBe(token);
});

test('closing search while a pick is still loading drops that pick', async () => {
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion('p4', 'Slow Place')] });
  let answer!: (value: { place: PlaceSummary }) => void;
  mockClient.placeDetails.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  const props = await renderSearchBar();
  await openSearch();
  await typeQuery('slow place');

  await fireEvent.press(await screen.findByLabelText('Slow Place, Slow Place address'));
  await fireEvent.press(screen.getByLabelText('Back to map'));
  await act(async () => { answer({ place: place('p4', 'Slow Place') }); });

  expect(props.onSelect).not.toHaveBeenCalled();
});

test('a failed lookup of the picked suggestion says so and stays on search', async () => {
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion('p3', 'Lost Place')] });
  mockClient.placeDetails.mockRejectedValue(new TypeError('Network request failed'));
  const props = await renderSearchBar();
  await openSearch();
  await typeQuery('lost place');

  await fireEvent.press(await screen.findByLabelText('Lost Place, Lost Place address'));
  await act(async () => {});

  expect(props.onSelect).not.toHaveBeenCalled();
  expect(await screen.findByText('Can’t reach place search')).toBeTruthy();
});

test('the category strip shows the swipe cue only when the chips outgrow it', async () => {
  await renderSearchBar();
  await openSearch();
  await startTyping();
  const strip = screen.getByTestId('search-category-strip');
  const cue = 'Swipe for more';

  expect(screen.queryByText(cue, { includeHiddenElements: true })).toBeNull();
  await fireEvent(strip, 'contentSizeChange', 500, 55);
  expect(screen.queryByText(cue, { includeHiddenElements: true })).toBeNull();
  await fireEvent(strip, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 600, height: 55 } } });
  expect(screen.queryByText(cue, { includeHiddenElements: true })).toBeNull();
  await fireEvent(strip, 'contentSizeChange', 810, 70);
  expect(screen.getByText(cue, { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Repair' })).toBeTruthy();
  await fireEvent(strip, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 900, height: 55 } } });
  expect(screen.queryByText(cue, { includeHiddenElements: true })).toBeNull();
});

test('category chips run a nearby type search', async () => {
  mockClient.searchNearbyPlaces.mockResolvedValue({ places: [place('c1', 'Corner Coffee')] });
  await renderSearchBar();
  await openSearch();

  await fireEvent.press(screen.getByText('Coffee'));
  await act(async () => { jest.advanceTimersByTime(PLACE_SEARCH_DEBOUNCE_MS); });

  expect(mockClient.searchNearbyPlaces).toHaveBeenCalledWith(['cafe', 'coffee_shop'], NEAR);
  expect(mockClient.suggestPlaces).not.toHaveBeenCalled();
  expect(await screen.findByText('Corner Coffee')).toBeTruthy();
  expect(screen.getByText('Nearby')).toBeTruthy();
  expect(screen.getByTestId('place-badge-coffee', { includeHiddenElements: true })).toBeTruthy();
  expect(screen.getByText('1 match')).toBeTruthy();
});

test('shows a busy state when the backend rate-limits, and retries on demand', async () => {
  mockClient.suggestPlaces
    .mockRejectedValueOnce(new ApiError(429, { error: 'rate_limited' }))
    .mockResolvedValueOnce({ suggestions: [suggestion('r1', 'Retry Diner')] });
  await renderSearchBar();
  await openSearch();
  await typeQuery('retry diner');

  expect(await screen.findByText('Search is busy')).toBeTruthy();

  await fireEvent.press(screen.getByText('Try again'));
  await act(async () => { jest.advanceTimersByTime(PLACE_SUGGEST_DEBOUNCE_MS); });

  expect(mockClient.suggestPlaces).toHaveBeenCalledTimes(2);
  expect(await screen.findByText('Retry Diner')).toBeTruthy();
});

test('shows an unavailable state when place search isn’t configured on the backend', async () => {
  mockClient.suggestPlaces.mockRejectedValue(new ApiError(503, { error: 'places_not_configured' }));
  await renderSearchBar();
  await openSearch();
  await typeQuery('unconfigured');

  expect(await screen.findByText('Search unavailable')).toBeTruthy();
});

test('shows an offline state when the backend can’t be reached', async () => {
  mockClient.suggestPlaces.mockRejectedValue(new TypeError('Network request failed'));
  await renderSearchBar();
  await openSearch();
  await typeQuery('offline query');

  expect(await screen.findByText('Can’t reach place search')).toBeTruthy();
});

test('shows a no-results state for a genuine empty search', async () => {
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [] });
  await renderSearchBar();
  await openSearch();
  await typeQuery('zzzz nowhere');

  expect(await screen.findByText('No matching places')).toBeTruthy();
});

test('iPhone supports typed destination search with location off', async () => {
  const result = place('apple:no-gps', 'York Station');
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion(result.id, result.name)] });
  mockClient.placeDetails.mockResolvedValue({ place: result });
  const props = await renderSearchBar({ near: null });
  await openSearch();
  expect(props.onRequestLocation).not.toHaveBeenCalled();
  expect(screen.queryByText('Location needed')).toBeNull();
  await typeQuery('York station');
  expect(mockClient.suggestPlaces).toHaveBeenCalledWith('York station', null, expect.any(String));
  await fireEvent.press(await screen.findByLabelText('York Station, York Station address'));
  expect(props.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: result.id }));
});

test('nearby categories still need location and dismiss the iPhone keyboard', async () => {
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  try {
    const props = await renderSearchBar({ near: null });
    await openSearch();
    await fireEvent.press(screen.getByText('Petrol'));
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(props.onRequestLocation).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Location needed')).toBeTruthy();
    await act(async () => { jest.advanceTimersByTime(PLACE_SEARCH_DEBOUNCE_MS); });
    expect(mockClient.searchNearbyPlaces).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Try location again'));
    expect(props.onRequestLocation).toHaveBeenCalledTimes(2);
  } finally {
    dismiss.mockRestore();
  }
});

test('empty nearby results name the category and offer a way to type a destination', async () => {
  mockClient.searchNearbyPlaces.mockResolvedValue({ places: [] });
  await renderSearchBar({ near: { lat: 51.61, lon: -0.11 } });
  await openSearch();
  await fireEvent.press(screen.getByRole('button', { name: 'Petrol' }));
  await act(async () => { jest.advanceTimersByTime(PLACE_SEARCH_DEBOUNCE_MS); });

  expect(await screen.findByText('No petrol stations nearby')).toBeTruthy();
  expect(screen.queryByText(/Check the spelling/)).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Search by name or address' }));
  expect(screen.getByPlaceholderText('Search for a place')).toBeTruthy();
});

test('the Petrol shortcut opens directly to nearby search without focusing the keyboard', async () => {
  const ref = React.createRef<PlaceSearchHandle>();
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  const focus = jest.spyOn(TextInput.State, 'focusTextInput');
  mockClient.searchNearbyPlaces.mockResolvedValue({ places: [] });
  try {
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <PlaceSearchBar ref={ref} near={NEAR} onSelect={jest.fn()} onRequestLocation={async () => {}} />
      </SafeAreaProvider>,
    );
    await act(async () => ref.current?.open({ category: 'Petrol' }));
    await fireEvent(screen.getByTestId('place-search-modal'), 'show');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    expect(screen.getByRole('button', { name: 'Type a place or address' })).toBeTruthy();
    const back = screen.getByTestId('place-search-back-to-map');
    expect(back).toBe(screen.getByRole('button', { name: 'Back to map' }));
    await fireEvent.press(back);
    expect(screen.queryByTestId('place-search-back-to-map')).toBeNull();
  } finally {
    dismiss.mockRestore();
    focus.mockRestore();
  }
});

test('nearby browse leaves the existing iPhone map visible without a second search', async () => {
  const original = Dimensions.get.bind(Dimensions);
  const dimensions = jest.spyOn(Dimensions, 'get').mockImplementation((name) => (
    name === 'window' ? { ...original(name), height: 852 } : original(name)
  ));
  mockClient.searchNearbyPlaces.mockResolvedValue({ places: [place('park-sheet', 'Riverside Parking')] });
  try {
    const props = await renderSearchBar({ near: { lat: 51.49, lon: -0.14 } });
    await openSearch();
    expect(screen.getByTestId('map-search-sheet')).toBeTruthy();
    expect(screen.getByTestId('place-search-modal').props.presentationStyle).toBe('overFullScreen');
    expect(screen.getByTestId('place-search-modal').props.transparent).toBe(true);

    await fireEvent.press(screen.getByRole('button', { name: 'Parking' }));
    const sheet = screen.getByTestId('map-search-sheet');
    expect(StyleSheet.flatten(sheet.props.style).marginTop).toBe(187);
    expect(sheet.props.accessibilityViewIsModal).toBe(true);
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    await act(async () => { jest.advanceTimersByTime(PLACE_SEARCH_DEBOUNCE_MS); });
    await fireEvent.press(await screen.findByRole('button', { name: 'Riverside Parking, Riverside Parking address' }));
    expect(props.onSelect).toHaveBeenCalledTimes(1);
    expect(mockClient.searchNearbyPlaces).toHaveBeenCalledTimes(1);
    expect(mockClient.placeDetails).not.toHaveBeenCalled();
  } finally {
    dimensions.mockRestore();
  }
});

test('compact nearby expands to full-height for typing', async () => {
  const original = Dimensions.get.bind(Dimensions);
  const dimensions = jest.spyOn(Dimensions, 'get').mockImplementation((name) => (
    name === 'window' ? { ...original(name), height: 740 } : original(name)
  ));
  try {
    await renderSearchBar();
    await openSearch();
    await fireEvent.press(screen.getByRole('button', { name: 'Parking' }));
    expect(screen.getByTestId('map-search-sheet')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Type a place or address' }));
    expect(screen.getByTestId('full-place-search')).toBeTruthy();
    expect(screen.getByPlaceholderText('Search for a place').props.autoFocus).toBe(true);

  } finally {
    dimensions.mockRestore();
  }
});

test('nearby browse uses full-height search on a short viewport', async () => {
  const original = Dimensions.get.bind(Dimensions);
  const dimensions = jest.spyOn(Dimensions, 'get').mockImplementation((name) => (
    name === 'window' ? { ...original(name), height: 600 } : original(name)
  ));
  try {
    await renderSearchBar();
    await openSearch();
    await fireEvent.press(screen.getByRole('button', { name: 'Parking' }));
    expect(screen.getByTestId('full-place-search')).toBeTruthy();
    expect(screen.queryByTestId('map-search-sheet')).toBeNull();
  } finally {
    dimensions.mockRestore();
  }
});

test('iOS nearby search switches to explicit keyboard entry without needing location', async () => {
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [] });
  const props = await renderSearchBar({ near: null });
  await openSearch();
  await fireEvent.press(screen.getByText('Petrol'));
  expect(screen.getByText('Location needed')).toBeTruthy();
  expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Type a place or address' }));
  const input = screen.getByPlaceholderText('Search for a place');
  expect(input.props.value).toBe('');
  expect(input.props.autoFocus).toBe(true);
  expect(screen.queryByText('Location needed')).toBeNull();
  await typeQuery('Bath railway station');
  expect(mockClient.suggestPlaces).toHaveBeenCalledWith('Bath railway station', null, expect.any(String));
  expect(props.onRequestLocation).toHaveBeenCalledTimes(1);
});

test('iOS opens Discover without a keyboard until the rider taps the field', async () => {
  const focus = jest.spyOn(TextInput.State, 'focusTextInput');
  try {
    await renderSearchBar();
    await openSearch();
    await fireEvent(screen.getByTestId('place-search-modal'), 'show');
    expect(screen.getByRole('header', { name: 'Discover nearby' })).toBeTruthy();
    expect(screen.getByTestId('nearby-discovery')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Bike shops' })).toBeTruthy();
    expect(screen.getByTestId('place-badge-moto', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByTestId('place-badge-bikeShop', { includeHiddenElements: true })).toBeTruthy();
    const discoveryOrder = within(screen.getByTestId('nearby-discovery')).getAllByRole('button').map(button => button.props.accessibilityLabel);
    expect(discoveryOrder).toEqual(['Petrol', 'Parking', 'Coffee', 'Restaurants', 'EV charging', 'Repair', 'Bike parking', 'Bike shops']);
    expect(screen.queryByTestId('search-category-strip')).toBeNull();
    expect(mockClient.searchNearbyPlaces).not.toHaveBeenCalled();
    expect(mockClient.suggestPlaces).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('Search for a place')).toBeNull();
    await startTyping();
    expect(screen.getByPlaceholderText('Search for a place').props.autoFocus).toBe(true);
    expect(within(screen.getByTestId('search-category-strip')).getAllByRole('button').map(button => button.props.accessibilityLabel)).toEqual(discoveryOrder);
  } finally {
    focus.mockRestore();
  }
});

test('lists and clears this rider’s recent places', async () => {
  await AsyncStorage.setItem(recentPlacesStorageKey(RIDER_ID), JSON.stringify([
    { ...place('recent-1', 'Old Haunt'), distanceMeters: 0 },
  ]));
  await renderSearchBar();
  await openSearch();

  expect(await screen.findByText('Old Haunt')).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Recent place: Old Haunt/ }).props.accessibilityLabel).not.toMatch(/away|miles|km/);

  await fireEvent.press(screen.getByLabelText('Clear recent places'));

  expect(screen.queryByText('Old Haunt')).toBeNull();
  expect(await AsyncStorage.getItem(recentPlacesStorageKey(RIDER_ID))).toBeNull();
});

test('choosing a recent place opens it on the map', async () => {
  await AsyncStorage.setItem(recentPlacesStorageKey(RIDER_ID), JSON.stringify([
    { ...place('recent-2', 'Bike Night'), distanceMeters: 0 },
  ]));
  const props = await renderSearchBar();
  await openSearch();
  await fireEvent.press(await screen.findByLabelText(/^Recent place: Bike Night, Bike Night address/));
  expect(props.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'recent-2' }));
});

test('shows no recent places when they can’t be read', async () => {
  const originalGetItem = AsyncStorage.getItem;
  AsyncStorage.getItem = jest.fn(async () => { throw new Error('storage unavailable'); });
  try {
    await renderSearchBar();
    await openSearch();
    expect(screen.queryByText('Recent places')).toBeNull();
  } finally {
    AsyncStorage.getItem = originalGetItem;
  }
});

test('rider categories search by name: motorcycle parking', async () => {
  mockClient.searchPlaces.mockResolvedValue({ places: [place('m1', 'Bike Bay')] });
  await renderSearchBar();
  await openSearch();

  await fireEvent.press(screen.getByText('Bike parking'));
  await act(async () => { jest.advanceTimersByTime(PLACE_SEARCH_DEBOUNCE_MS); });

  expect(mockClient.searchPlaces).toHaveBeenCalledWith('motorcycle parking', NEAR);
  expect(mockClient.searchNearbyPlaces).not.toHaveBeenCalled();
  expect(await screen.findByText('Bike Bay')).toBeTruthy();
});

test('tapping the active category again clears it', async () => {
  mockClient.searchNearbyPlaces.mockResolvedValue({ places: [place('f1', 'Fuel Co')] });
  await renderSearchBar();
  await openSearch();
  await fireEvent.press(screen.getByText('Repair'));
  await act(async () => { jest.advanceTimersByTime(PLACE_SEARCH_DEBOUNCE_MS); });
  expect(await screen.findByText('Fuel Co')).toBeTruthy();
  // The chip, not the search field now showing the same word.
  await fireEvent.press(screen.getByRole('button', { name: 'Repair' }));
  expect(screen.queryByText('Fuel Co')).toBeNull();
});

test('a generic search failure says so, and location can be retried', async () => {
  mockClient.suggestPlaces.mockRejectedValue(new ApiError(500, { error: 'boom' }));
  await renderSearchBar();
  await openSearch();
  await typeQuery('server error query');
  expect(await screen.findByText('Place search failed')).toBeTruthy();
});

test('Android keeps its existing location requirement', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
  try {
    const props = await renderSearchBar({ near: null });
    await openSearch();
    expect(props.onRequestLocation).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Location needed')).toBeTruthy();
    await typeQuery('no location');
    expect(mockClient.suggestPlaces).not.toHaveBeenCalled();
  } finally {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
  }
});

test('Android shows its own clear button', async () => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
  try {
    mockClient.suggestPlaces.mockResolvedValue({ suggestions: [] });
    await renderSearchBar();
    await openSearch();
    await fireEvent.changeText(screen.getByPlaceholderText('Search for a place'), 'clear me');
    await fireEvent.press(screen.getByLabelText('Clear search'));
    expect(screen.getByPlaceholderText('Search for a place').props.value).toBe('');
  } finally {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
  }
});


test.each(['ios', 'android'] as const)('%s does not save an Apple result as Home without a reusable Apple identifier', async (platform) => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => platform });
  const result = place('apple:temporary', 'One-trip address');
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion(result.id, result.name)] });
  mockClient.placeDetails.mockResolvedValue({ place: result });
  const ref = React.createRef<PlaceSearchHandle>();
  const onSave = jest.fn();
  const onSelect = jest.fn();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  try {
    await render(
      <SafeAreaProvider initialMetrics={SAFE_AREA_METRICS}>
        <PlaceSearchBar ref={ref} near={NEAR} onSave={onSave} onSelect={onSelect} onRequestLocation={async () => {}} />
      </SafeAreaProvider>,
    );
    await act(async () => ref.current?.open({ saveAs: 'home' }));
    await fireEvent.changeText(screen.getByLabelText('Search for your home address'), 'one trip address');
    await act(async () => { jest.advanceTimersByTime(PLACE_SUGGEST_DEBOUNCE_MS); });
    await fireEvent.press(await screen.findByLabelText('One-trip address, One-trip address address'));
    if (platform === 'ios') {
      expect(await screen.findByRole('alert')).toHaveTextContent(/full UK postcode/);
      expect(alert).not.toHaveBeenCalled();
      await fireEvent.press(screen.getByRole('button', { name: 'Dismiss saved place message' }));
      expect(screen.queryByRole('alert')).toBeNull();
      await fireEvent.press(await screen.findByLabelText('One-trip address, One-trip address address'));
      expect(await screen.findByRole('alert')).toHaveTextContent(/full UK postcode/);
      await fireEvent.changeText(screen.getByLabelText('Search for your home address'), 'second address');
      expect(screen.queryByRole('alert')).toBeNull();
    } else {
      expect(alert).toHaveBeenCalledWith('Can’t save this place', expect.any(String));
    }
    expect(onSave).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText('Choose your Home')).toBeTruthy();
    expect(await AsyncStorage.getItem(recentPlacesStorageKey(RIDER_ID))).toBeNull();
  } finally {
    alert.mockRestore();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'ios' });
  }
});

test('does not store the raw Apple search result in Recents after choosing it', async () => {
  const result = place('apple:one-trip', 'Temporary Apple place');
  mockClient.suggestPlaces.mockResolvedValue({ suggestions: [suggestion(result.id, result.name)] });
  mockClient.placeDetails.mockResolvedValue({ place: result });
  const { onSelect } = await renderSearchBar();
  await openSearch();
  await typeQuery('temporary apple place');
  await fireEvent.press(await screen.findByLabelText('Temporary Apple place, Temporary Apple place address'));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: result.id }));
  expect(await AsyncStorage.getItem(recentPlacesStorageKey(RIDER_ID))).toBeNull();
  expect(JSON.parse((await riderPrivateCache.read(riderPrivateCache.lease(RIDER_ID), recentSearchQueriesStorageKey(RIDER_ID)))!)).toEqual(['temporary apple place']);
  await openSearch();
  await fireEvent.press(screen.getByLabelText('Search again: temporary apple place'));
  await act(async () => { jest.advanceTimersByTime(PLACE_SUGGEST_DEBOUNCE_MS); });
  expect(mockClient.suggestPlaces).toHaveBeenCalledTimes(2);
  await fireEvent.press(screen.getByLabelText('Back to map'));
  await openSearch();
  await fireEvent.press(screen.getByLabelText('Clear recent searches'));
  expect(screen.queryByLabelText('Search again: temporary apple place')).toBeNull();
  expect(await AsyncStorage.getItem(recentSearchQueriesStorageKey(RIDER_ID))).toBeNull();
});

test('editing the query while place details load cannot select the old destination', async () => {
  mockClient.suggestPlaces
    .mockResolvedValueOnce({ suggestions: [suggestion('old', 'Old Destination')] })
    .mockResolvedValueOnce({ suggestions: [suggestion('new', 'New Destination')] });
  let answer!: (value: { place: PlaceSummary }) => void;
  mockClient.placeDetails
    .mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }))
    .mockResolvedValueOnce({ place: place('new', 'New Destination') });
  const props = await renderSearchBar();
  await openSearch();
  await typeQuery('old destination');
  await fireEvent.press(await screen.findByLabelText('Old Destination, Old Destination address'));

  await fireEvent.changeText(screen.getByPlaceholderText('Search for a place'), 'new destination');
  expect(screen.queryByText('Old Destination')).toBeNull();
  await act(async () => { answer({ place: place('old', 'Old Destination') }); });
  expect(props.onSelect).not.toHaveBeenCalled();

  await act(async () => { jest.advanceTimersByTime(PLACE_SUGGEST_DEBOUNCE_MS); });
  await fireEvent.press(await screen.findByLabelText('New Destination, New Destination address'));
  expect(props.onSelect).toHaveBeenCalledTimes(1);
  expect(props.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }));
});

test('shows named search results as a list, with a map only on request', async () => {
  mockClient.suggestPlaces.mockResolvedValue({
    suggestions: [{ ...suggestion('apple:lane', 'Long Lane'), mapCoordinate: { lat: 51.51, lon: -0.16 } }],
  });
  await renderSearchBar();
  await openSearch();
  await typeQuery('long lane');
  expect(await screen.findByLabelText('Long Lane, Long Lane address')).toBeTruthy();
  expect(screen.getByText('1 match')).toBeTruthy();
  const button = screen.getByRole('button', { name: 'Show map' });
  await fireEvent.press(button);
  expect(screen.getByRole('button', { name: 'Hide map' }).props.accessibilityState).toMatchObject({ expanded: true });
  await fireEvent.press(screen.getByRole('button', { name: 'Hide map' }));
  expect(screen.getByRole('button', { name: 'Show map' }).props.accessibilityState).toMatchObject({ expanded: false });
});

test('keeps previous recent places visible alongside the new search history', async () => {
  await AsyncStorage.setItem(recentSearchQueriesStorageKey(RIDER_ID), JSON.stringify(['London cafe']));
  await AsyncStorage.setItem(recentPlacesStorageKey(RIDER_ID), JSON.stringify([
    { ...place('legacy', 'Old rendezvous'), distanceMeters: 0 },
  ]));
  await renderSearchBar();
  await openSearch();
  expect(await screen.findByLabelText('Search again: London cafe')).toBeTruthy();
  expect(await screen.findByText('Old rendezvous')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Clear recent searches'));
  expect(screen.queryByLabelText('Search again: London cafe')).toBeNull();
  expect(await screen.findByText('Old rendezvous')).toBeTruthy();
});

test('iPhone leaves an uncertain Apple result available by explicit choice without calling it a match', async () => {
  const platform = jest.spyOn(Platform, 'OS', 'get').mockReturnValue('ios');
  try {
    mockClient.suggestPlaces.mockResolvedValue({ suggestions: [], unconfirmed: [suggestion('apple:ny', 'New York')] });
    await renderSearchBar();
    await openSearch();
    await typeQuery('Big Apple');
    expect(screen.queryByText('New York')).toBeNull();
    expect(screen.getByText('No matching places')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Show unconfirmed Apple results' }));
    expect(screen.getByText('New York')).toBeTruthy();
    expect(screen.getByText('Unconfirmed')).toBeTruthy();
    expect(screen.queryByText('1 match')).toBeNull();
    expect(mockClient.suggestPlaces).toHaveBeenCalledTimes(1);
  } finally {
    platform.mockRestore();
  }
});
