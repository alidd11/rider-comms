import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
beforeEach(() => { jest.requireMock('expo-secure-store').__resetPrivateCacheFixture(); });
import * as React from 'react';
import { Alert, Dimensions, Linking, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MenuSocialFooter } from '../../src/components/MenuSocialFooter';
import { MenuScreen } from '../../src/screens/MenuScreen';
import { RideHistoryScreen } from '../../src/ride/RecentRides';
import { ApiError } from '../../src/api/client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { RIDER_SOCIAL_URL, rideHistoryStorageKey } from '@rider-comms/shared';

const initialPlatform = Platform.OS;
afterEach(() => { Platform.OS = initialPlatform; });

const mockSocialBootstrap = jest.fn<Promise<{ entitlement: string }>, []>();
let mockRiderId = 'rider_menu';
let mockActiveRide: object | null = null;
let mockIncoming: unknown[] = [];
let mockUnread = 0;
let mockConnectedProfile: string | null = null;
let mockBio = '';
let mockClient = { getSocialBootstrap: () => mockSocialBootstrap() };

jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => ({ client: mockClient, riderId: mockRiderId }),
}));
jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({ avatarId: 'helmet-teal', displayName: 'Ali', handle: '@ali', zoneTier: 'free', unitSystem: 'mi', instagramUsername: mockConnectedProfile, bio: mockBio }),
}));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => ({ activeRide: mockActiveRide }) }));
jest.mock('../../src/friends/FriendsContext', () => ({
  useFriends: () => ({ incomingRequests: mockIncoming, unreadMessageCount: mockUnread }),
}));

const METRICS = { insets: { top: 0, left: 0, right: 0, bottom: 0 }, frame: { x: 0, y: 0, width: 390, height: 844 } };

function navigation() {
  return { goBack: jest.fn(), navigate: jest.fn(), replace: jest.fn() };
}

async function renderMenu(nav = navigation()) {
  await render(
    <SafeAreaProvider initialMetrics={METRICS}>
      <MenuScreen navigation={nav as never} route={{ key: 'Menu', name: 'Menu' } as never} />
    </SafeAreaProvider>,
  );
  await act(async () => {});
  return nav;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  riderPrivateCache.activate('rider_menu');
  Platform.OS = 'android';
  mockRiderId = 'rider_menu';
  mockSocialBootstrap.mockReset();
  mockClient = { getSocialBootstrap: () => mockSocialBootstrap() };
  mockActiveRide = null;
  mockIncoming = [];
  mockUnread = 0;
  mockConnectedProfile = null;
  mockBio = '';
});

test('lists Rider Social for a rider the server lets in, and opens it', async () => {
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  await renderMenu();
  await fireEvent.press(screen.getByLabelText('Social., Beta'));
  expect(open).toHaveBeenCalledWith(RIDER_SOCIAL_URL);
  open.mockRestore();
});

test('leaves Rider Social out when the server says no', async () => {
  mockSocialBootstrap.mockRejectedValue(new Error('social_beta_not_enabled'));
  await renderMenu();
  expect(screen.queryByLabelText(/Social\./)).toBeNull();
});

test('shows the last answer at once, keeps it offline and drops it on a refusal', async () => {
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  await renderMenu();
  await act(async () => { screen.unmount(); });

  // Reopened while the check is still running: no flicker.
  mockSocialBootstrap.mockReturnValue(new Promise(() => {}));
  await renderMenu();
  expect(screen.getByLabelText('Social., Beta')).toBeTruthy();
  await act(async () => { screen.unmount(); });

  mockSocialBootstrap.mockRejectedValue(new TypeError('Network request failed'));
  await renderMenu();
  expect(screen.getByLabelText('Social., Beta')).toBeTruthy();
  await act(async () => { screen.unmount(); });

  mockSocialBootstrap.mockRejectedValue(new ApiError(403, { error: 'social_beta_not_enabled' }));
  await renderMenu();
  expect(screen.queryByLabelText(/Social\./)).toBeNull();
  await act(async () => { screen.unmount(); });

  mockSocialBootstrap.mockReturnValue(new Promise(() => {}));
  await renderMenu();
  expect(screen.queryByLabelText(/Social\./)).toBeNull();
});

test('a refusal after the menu closed is still remembered', async () => {
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  await renderMenu();
  await act(async () => { screen.unmount(); });
  let refuse: (error: unknown) => void = () => {};
  mockSocialBootstrap.mockReturnValue(new Promise((_, reject) => { refuse = reject; }));
  await renderMenu();
  await act(async () => { screen.unmount(); });
  await act(async () => { refuse(new ApiError(403, {})); });
  mockSocialBootstrap.mockReturnValue(new Promise(() => {}));
  await renderMenu();
  expect(screen.queryByLabelText(/Social\./)).toBeNull();
});

test('ignores an answer that arrives after the menu closed', async () => {
  let answer: (value: { entitlement: string }) => void = () => {};
  mockSocialBootstrap.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  await renderMenu();
  await act(async () => { screen.unmount(); });
  await act(async () => { answer({ entitlement: 'beta' }); });
  expect(mockSocialBootstrap).toHaveBeenCalledTimes(1);
});

test('the rows go where they say, with Live and new counts', async () => {
  mockSocialBootstrap.mockRejectedValue(new Error('no'));
  mockActiveRide = { id: 'ride-1' };
  mockIncoming = [{}, {}];
  mockUnread = 98;
  const nav = await renderMenu();
  await fireEvent.press(screen.getByLabelText('Ride, Live'));
  expect(nav.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Map', params: expect.objectContaining({ segment: 'host', fromMenu: true }) });
  await fireEvent.press(screen.getByLabelText('Friends, 99+ new'));
  expect(nav.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Friends', params: { fromMenu: true } });
  for (const [label, target] of [['Routes', 'Routes'], ['Settings', 'Settings']] as const) {
    await fireEvent.press(screen.getByLabelText(label));
    // Pushed over the menu, so their back arrow returns to it.
    expect(nav.navigate).toHaveBeenCalledWith(target);
  }
  await fireEvent.press(screen.getByLabelText(/^Store/));
  expect(nav.navigate).toHaveBeenCalledWith('Billing');
  await fireEvent.press(screen.getByLabelText('Help & Support'));
  expect(nav.navigate).toHaveBeenCalledWith('SettingsPage', { page: 'help' });
  expect(screen.getByTestId('menu-profile-card')).toBe(screen.getByRole('button', { name: 'View profile, Ali, @ali' }));
  await fireEvent.press(screen.getByTestId('menu-profile-card'));
  expect(nav.navigate).toHaveBeenCalledWith('SettingsPage', { page: 'myProfile' });
  await fireEvent.press(screen.getByLabelText('Close menu'));
  expect(nav.goBack).toHaveBeenCalled();
  expect(nav.replace).not.toHaveBeenCalled();
});

test('the ride stats total the account ride summaries', () => {
  const { menuRideStats } = jest.requireActual('../../src/screens/MenuScreen') as typeof import('../../src/screens/MenuScreen');
  expect(menuRideStats([], 'mi')).toEqual({ rides: '0', countLabel: 'Rides', time: '0m', distance: 'Not recorded', distanceLabel: 'Distance' });
  const history = [
    { endedAt: 2, durationMs: 5_400_000, riders: 3, distanceMeters: 86_000 },
    { endedAt: 1, durationMs: 900_000, riders: 1, distanceMeters: null },
  ];
  expect(menuRideStats(history, 'km')).toEqual({ rides: '2', countLabel: 'Rides', time: '1h 45m', distance: '86.0 km', distanceLabel: 'Recorded distance' });
  expect(menuRideStats(history.slice(1), 'mi')).toMatchObject({ countLabel: 'Ride', time: '15m', distance: 'Not recorded' });
  expect(menuRideStats([{ ...history[1]!, distanceMeters: 0 }], 'mi').distance).toBe('0 mi');
  expect(menuRideStats([{ ...history[1]!, distanceMeters: 5 }], 'mi').distance).toBe('<0.1 mi');
});

test('the menu puts recent rides in the profile card above all navigation', async () => {
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  await renderMenu();
  expect(screen.getByText('Menu')).toBeTruthy();
  expect(screen.getByText('Recent rides')).toBeTruthy();
  expect(within(screen.getByTestId('menu-profile-group')).getByTestId('menu-profile-history')).toBeTruthy();
  expect(within(screen.getByTestId('menu-profile-group')).queryByRole('button', { name: 'Edit profile' })).toBeNull();

  expect(screen.getByText('Ride & explore')).toBeTruthy();
  expect(screen.getByText('Account & support')).toBeTruthy();
  const headings = screen.getAllByRole('header').map((node) => node.props.children);
  expect(headings.indexOf('Recent rides')).toBeLessThan(headings.indexOf('Ride & explore'));
  expect(headings.indexOf('Recent rides')).toBeLessThan(headings.indexOf('Account & support'));
  // No recent ride summaries yet: a line saying what will show, not a row of zeros.
  expect(screen.queryByTestId('menu-ride-stats')).toBeNull();
  expect(screen.getByText('No recent rides yet.')).toBeTruthy();
  for (const name of ['Ride', 'Friends', 'Routes', 'Social.', 'Store', 'Settings', 'Help & Support']) {
    expect(screen.getByLabelText(new RegExp(`^${name}(?:,|$)`))).toBeTruthy();
  }
});

test('keeps the menu scannable without repeating the version or widening Social access', async () => {
  mockSocialBootstrap.mockRejectedValue(new ApiError(403, {}));
  await renderMenu();
  expect(screen.getAllByTestId('menu-row-divider')).toHaveLength(4);
  expect(screen.queryByText(/^Rider Comms v/)).toBeNull();
  expect(screen.queryByLabelText(/Social\./)).toBeNull();
});

test('the signed-in menu puts one Inbox card immediately below the profile and opens it directly', async () => {
  mockSocialBootstrap.mockRejectedValue(new ApiError(403, {}));
  const nav = await renderMenu();
  const [profile, inbox] = within(screen.getByTestId('menu-content')).getAllByRole('button');
  expect(profile).toBe(screen.getByTestId('menu-profile-card'));
  expect(inbox).toBe(screen.getByTestId('menu-member-inbox'));
  expect(screen.getAllByRole('button', { name: 'Inbox' })).toHaveLength(1);
  await fireEvent.press(inbox);
  expect(nav.navigate).toHaveBeenCalledWith('MemberInbox');
});

test('the menu does not offer the Inbox when there is no signed-in rider', async () => {
  mockRiderId = '';
  mockSocialBootstrap.mockRejectedValue(new ApiError(403, {}));
  await renderMenu();
  expect(screen.queryByRole('button', { name: 'Inbox' })).toBeNull();
});

test('totals the account ride summaries once there are some', async () => {
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'none' });
  await AsyncStorage.setItem(rideHistoryStorageKey('rider_menu'), JSON.stringify([
    { endedAt: Date.now(), durationMs: 5_400_000, riders: 3, distanceMeters: 80_467 },
    { endedAt: Date.now() - 86_400_000, durationMs: 900_000, riders: 2, distanceMeters: null },
  ]));
  await renderMenu();
  expect(screen.getByText('Latest ride · Today')).toBeTruthy();
  expect(screen.getByTestId('menu-ride-stats')).toBeTruthy();
  expect(screen.getByLabelText('Rides: 2')).toBeTruthy();
  expect(screen.getByText('Yesterday')).toBeTruthy();
  expect(screen.getByText(/Distance not recorded$/)).toBeTruthy();
  expect(screen.getByLabelText('Recorded distance: 50.0 mi')).toBeTruthy();
  expect(screen.queryByText('Saved on this device')).toBeNull();
  expect(screen.queryByLabelText(/^(Show|Hide) recent rides$/)).toBeNull();
  await AsyncStorage.clear();
});


test('iPhone menu disables native scrolling and insets when fitted, but keeps overflow reachable', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockRejectedValue(new Error('no'));
  await renderMenu();
  const content = screen.getByTestId('menu-content');
  expect(content.props.scrollEnabled).toBe(false);
  expect(content.props.showsVerticalScrollIndicator).toBe(false);
  expect(content.props).toMatchObject({
    bounces: false,
    alwaysBounceVertical: false,
    automaticallyAdjustContentInsets: false,
    contentInsetAdjustmentBehavior: 'never',
    overScrollMode: 'never',
  });
  expect(StyleSheet.flatten(content.props.contentContainerStyle).flexGrow).toBeUndefined();
  await fireEvent(content, 'layout', { nativeEvent: { layout: { width: 393, height: 738 } } });
  await fireEvent(content, 'contentSizeChange', 393, 738);
  expect(content.props.scrollEnabled).toBe(false);
  expect(screen.getByRole('link', { name: 'BTS Labs on Discord' })).toBeTruthy();
  await fireEvent(content, 'layout', { nativeEvent: { layout: { width: 320, height: 480 } } });
  await fireEvent(content, 'contentSizeChange', 320, 640);
  expect(screen.getByTestId('menu-content').props).toMatchObject({ scrollEnabled: true, bounces: true, overScrollMode: 'never' });
  expect(screen.getByTestId('menu-content').props.canCancelContentTouches).toBe(true);
  expect(screen.getByTestId('menu-content').props.showsVerticalScrollIndicator).toBe(true);
  await fireEvent(content, 'contentSizeChange', 320, 450);
  expect(screen.getByTestId('menu-content').props.scrollEnabled).toBe(false);
  expect(screen.getByTestId('menu-content').props.showsVerticalScrollIndicator).toBe(false);
});

test('stacks visible ride totals at accessibility text sizes instead of shrinking them', async () => {
  const original = Dimensions.get('window');
  const size = jest.spyOn(Dimensions, 'get').mockImplementation(() => ({ ...original, width: 390, fontScale: 1.6 }));
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'none' });
  try {
    await AsyncStorage.setItem(rideHistoryStorageKey('rider_menu'), JSON.stringify([
      { endedAt: Date.now(), durationMs: 25_200_000, riders: 3, distanceMeters: 300_000 },
    ]));
    await renderMenu();
    expect(StyleSheet.flatten(screen.getByTestId('menu-ride-stats').props.style).flexDirection).toBe('column');
    expect(screen.getByText('7h 0m').props.adjustsFontSizeToFit).toBeFalsy();
    expect(screen.getByText('Ride time').props.numberOfLines).toBeUndefined();
  } finally {
    size.mockRestore();
    await AsyncStorage.clear();
  }
});

test('Store navigates on the first tap even while another menu request is pending', async () => {
  mockSocialBootstrap.mockReturnValue(new Promise(() => {}));
  const nav = await renderMenu();
  const entry = screen.getByTestId('menu-your-plan');
  expect(entry.props.pointerEvents).toBe('box-only');
  expect(screen.getByTestId('menu-content').props.keyboardShouldPersistTaps).toBe('handled');
  expect(screen.getByTestId('menu-content').props.canCancelContentTouches).toBe(false);
  await fireEvent.press(entry);
  expect(nav.navigate).toHaveBeenCalledTimes(1);
  expect(nav.navigate).toHaveBeenCalledWith('Billing');
});

test('says the rider identity without VoiceOver hints and keeps the close button full-size', async () => {
  mockSocialBootstrap.mockRejectedValue(new ApiError(403, {}));
  await renderMenu();
  const profile = screen.getByRole('button', { name: 'View profile, Ali, @ali' });
  expect(profile.props.accessibilityHint).toBeUndefined();
  expect(StyleSheet.flatten(screen.getByTestId('close-menu').props.style)).toMatchObject({ width: 48, height: 48 });
});

test.each([[320, 1], [402, 1.6]])('puts detail under the destination label without clipping at width %s and scale %s', async (width, fontScale) => {
  const original = Dimensions.get('window');
  const size = jest.spyOn(Dimensions, 'get').mockImplementation(() => ({ ...original, width, fontScale }));
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  mockActiveRide = { id: 'ride-a' };
  mockUnread = 100;
  try {
    await renderMenu();
    const live = within(screen.getByRole('button', { name: 'Ride, Live' })).getByText('Live');
    expect(live.props.numberOfLines).toBeUndefined();
    expect(StyleSheet.flatten(live.parent?.parent?.props.style)).toMatchObject({ flexDirection: 'column', alignItems: 'flex-start' });
    for (const [name, detail] of [['Friends, 99+ new', '99+ new'], ['Store, Free', 'Free'], ['Social., Beta', 'Beta']]) {
      expect(within(screen.getByRole('button', { name })).getByText(detail).props.numberOfLines).toBeUndefined();
    }
  } finally {
    size.mockRestore();
  }
});

test('late Social access does not insert a row in front of Settings or Help', async () => {
  let unlock: (value: { entitlement: string }) => void = () => {};
  mockSocialBootstrap.mockReturnValue(new Promise((resolve) => { unlock = resolve; }));
  const nav = await renderMenu();
  const names = () => within(screen.getByTestId('menu-content')).getAllByRole('button')
    .map((row) => row.props.accessibilityLabel);
  const before = names();
  await act(async () => unlock({ entitlement: 'beta' }));
  expect(names()).toEqual([...before, 'Social., Beta']);
  await fireEvent.press(screen.getByLabelText('Help & Support'));
  expect(nav.navigate).toHaveBeenLastCalledWith('SettingsPage', { page: 'help' });
});

test('the iPhone profile card opens one compact recent rides destination', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'none' });
  await AsyncStorage.setItem(rideHistoryStorageKey('rider_menu'), JSON.stringify([
    { endedAt: Date.now(), durationMs: 60_000, riders: 1, distanceMeters: 0 },
    { endedAt: Date.now() - 86_400_000, durationMs: 1_200_000, riders: 2, distanceMeters: null },
  ]));
  try {
    const nav = await renderMenu();
    const card = screen.getByRole('button', { name: 'Recent rides, Ali, @ali, Today · 1 min' });
    expect(within(card).getByText('Last ride')).toBeTruthy();
    const rowStyle = StyleSheet.flatten(within(card).getByTestId('menu-profile-history').props.style);
    expect(rowStyle.borderTopWidth).toBe(StyleSheet.hairlineWidth);
    expect(rowStyle.backgroundColor).toBeUndefined();
    expect(rowStyle.borderRadius).toBeUndefined();
    expect(within(card).getByText('Group ride')).toBeTruthy();
    expect(within(card).getByText('Ali').props.numberOfLines).toBeUndefined();
    expect(within(card).getByText('@ali').props.numberOfLines).toBeUndefined();
    expect(within(card).getByText('Today · 1 min')).toBeTruthy();
    expect(screen.queryByText('Yesterday')).toBeNull();
    expect(screen.queryByText('0 mi')).toBeNull();
    expect(screen.queryByTestId('menu-ride-stats')).toBeNull();
    await fireEvent.press(card);
    expect(nav.navigate).toHaveBeenCalledWith('RideHistory', { fromMap: false });
  } finally {
    await AsyncStorage.clear();
  }
});

test('the iPhone profile card remains an actionable entry before the first ride', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'none' });
  const nav = await renderMenu();
  expect(screen.getByText('No recent rides yet.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /^Recent rides, Ali/ }));
  expect(nav.navigate).toHaveBeenCalledWith('RideHistory', { fromMap: false });
});

test('profile leads ride history and keeps Edit profile and connected profiles accessible', async () => {
  Platform.OS = 'ios';
  mockConnectedProfile = 'example';
  mockBio = 'Out for the ride.';
  const nav = navigation();
  await AsyncStorage.setItem(rideHistoryStorageKey('rider_menu'), JSON.stringify([
    { endedAt: Date.now(), durationMs: 60_000, riders: 1, distanceMeters: 0 },
    { endedAt: Date.now() - 86_400_000, durationMs: 1_200_000, riders: 2, distanceMeters: null },
    { endedAt: Date.now() - 172_800_000, durationMs: 180_000, riders: 1, distanceMeters: 40, kind: 'guided_nearby' },
    { endedAt: Date.now() - 259_200_000, durationMs: 240_000, riders: 1, distanceMeters: 2000, kind: 'guided' },
  ]));
  try {
    await render(<SafeAreaProvider initialMetrics={METRICS}>
      <RideHistoryScreen navigation={nav as never} route={{ key: 'RideHistory', name: 'RideHistory' } as never} />
    </SafeAreaProvider>);
    await act(async () => {});
    expect(screen.getAllByRole('header').map(header => header.props.children)).toEqual(['Profile', 'Ali', 'Recent rides']);
    const hero = within(screen.getByTestId('ride-history-profile-hero'));
    expect(hero.getByText('@ali')).toBeTruthy();
    expect(hero.queryByText('Edit profile')).toBeNull();
    expect(hero.getByText('Out for the ride.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'View profile' })).toBeNull();
    const summary = within(screen.getByTestId('profile-ride-summary-list'));
    expect(summary.queryByRole('button')).toBeNull();
    const rows = summary.getAllByTestId('profile-ride-row').map(within);
    expect(rows[0].getByText('Today')).toBeTruthy();
    expect(rows[0].getByText('Just you')).toBeTruthy();
    expect(rows[0].getByText('0 mi')).toBeTruthy();
    expect(rows[1].getByText('Yesterday')).toBeTruthy();
    expect(rows[1].getByText('Distance not recorded')).toBeTruthy();
    expect(rows[2].getByText('Guided ride with Nearby Voice')).toBeTruthy();
    expect(rows[2].getByText('<0.1 mi')).toBeTruthy();
    expect(rows[3].getByText('Guided ride')).toBeTruthy();
    expect(rows[3].getByText('1.2 mi')).toBeTruthy();
    const identity = within(hero.getByTestId('ride-history-profile-identity'));
    expect(identity.getByText('@ali')).toBeTruthy();
    const edit = identity.getByTestId('ride-history-edit-profile');
    expect(edit).toBe(hero.getByRole('button', { name: 'Edit profile' }));
    await fireEvent.press(edit);
    expect(nav.navigate).toHaveBeenLastCalledWith('SettingsPage', { page: 'editProfile' });
    await fireEvent.press(hero.getByRole('button', { name: 'Connected profiles' }));
    expect(nav.navigate).toHaveBeenLastCalledWith('SettingsPage', { page: 'myProfile' });
    const back = screen.getByTestId('ride-history-back-to-menu');
    expect(back).toBe(screen.getByRole('button', { name: 'Back to menu' }));
    await fireEvent.press(back);
    expect(nav.goBack).toHaveBeenCalledTimes(1);
  } finally {
    await AsyncStorage.clear();
  }
});

test('history describes what will appear when no rides are saved', async () => {
  Platform.OS = 'ios';
  await render(<SafeAreaProvider initialMetrics={METRICS}>
    <RideHistoryScreen navigation={navigation() as never} route={{ key: 'RideHistory', name: 'RideHistory' } as never} />
  </SafeAreaProvider>);
  await act(async () => {});
  expect(screen.getByText('Completed group rides and guided rides you save will appear here.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Connected profiles' })).toBeNull();
  const scroll = screen.getByTestId('profile-ride-history-scroll');
  await fireEvent(scroll, 'layout', { nativeEvent: { layout: { height: 500 } } });
  await fireEvent(scroll, 'contentSizeChange', 320, 480);
  expect(scroll.props.scrollEnabled).toBe(false);
  await fireEvent(scroll, 'contentSizeChange', 320, 660);
  expect(scroll.props.scrollEnabled).toBe(true);
});

test('iPhone puts entitled Social. beside Discord without a duplicate menu row', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    await renderMenu();
    const footer = within(screen.getByTestId('menu-social-footer'));
    const labels = footer.getAllByRole('link').map(link => link.props.accessibilityLabel);
    expect(labels).toEqual(['Social., Beta', 'BTS Labs on Discord']);
    expect(screen.queryByRole('button', { name: 'Social., Beta' })).toBeNull();
    await fireEvent.press(footer.getByRole('link', { name: 'Social., Beta' }));
    expect(open).toHaveBeenCalledWith(RIDER_SOCIAL_URL);
  } finally { open.mockRestore(); }
});

test('cold iPhone Menu reserves the same Discord position while Social access loads and resolves', async () => {
  Platform.OS = 'ios';
  let answer!: (value: { entitlement: string }) => void;
  mockSocialBootstrap.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    await renderMenu();
    const footer = within(screen.getByTestId('menu-social-footer'));
    const discord = footer.getByRole('link', { name: 'BTS Labs on Discord' });
    const slot = () => footer.getByTestId('menu-social-access-slot');
    const initialLayout = StyleSheet.flatten(slot().props.style);
    expect(initialLayout.width).toBeGreaterThanOrEqual(44);
    expect(initialLayout.height).toBeGreaterThanOrEqual(44);
    expect(within(slot()).queryByRole('link')).toBeNull();
    expect(within(slot()).getByRole('progressbar', { name: 'Checking beta access' }).props.pointerEvents).toBe('none');
    await fireEvent.press(discord);
    expect(open).toHaveBeenCalledWith('https://discord.gg/fh2DnjpQEj');
    await act(() => answer({ entitlement: 'pilot' }));
    expect(footer.getByRole('link', { name: 'BTS Labs on Discord' })).toBe(discord);
    expect(StyleSheet.flatten(slot().props.style)).toEqual(initialLayout);
    expect(within(slot()).getByRole('link', { name: 'Social., Beta' })).toBeTruthy();
    expect(footer.queryByRole('progressbar')).toBeNull();
  } finally { open.mockRestore(); }
});

test('slow entitlement stops showing loading without moving Discord or granting Social access', async () => {
  Platform.OS = 'ios';
  jest.useFakeTimers();
  let answer!: (value: { entitlement: string }) => void;
  mockSocialBootstrap.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  try {
    await renderMenu();
    const discord = screen.getByRole('link', { name: 'BTS Labs on Discord' });
    const slot = () => screen.getByTestId('menu-social-access-slot');
    const geometry = StyleSheet.flatten(slot().props.style);
    expect(within(slot()).getByRole('progressbar')).toBeTruthy();
    await act(() => { jest.advanceTimersByTime(2_000); });
    expect(within(slot()).queryByRole('progressbar')).toBeNull();
    expect(within(slot()).queryByRole('link')).toBeNull();
    expect(screen.getByRole('link', { name: 'BTS Labs on Discord' })).toBe(discord);
    expect(StyleSheet.flatten(slot().props.style)).toEqual(geometry);
    await act(() => answer({ entitlement: 'beta' }));
    expect(within(slot()).getByRole('link', { name: 'Social., Beta' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'BTS Labs on Discord' })).toBe(discord);
    expect(StyleSheet.flatten(slot().props.style)).toEqual(geometry);
  } finally { jest.useRealTimers(); }
});

test('an allowed bootstrap from the previous rider cannot fill this rider’s iPhone beta slot', async () => {
  Platform.OS = 'ios';
  let oldAnswer!: (value: { entitlement: string }) => void;
  const nav = navigation();
  const menu = () => <SafeAreaProvider initialMetrics={METRICS}>
    <MenuScreen navigation={nav as never} route={{ key: 'Menu', name: 'Menu' } as never} />
  </SafeAreaProvider>;
  mockSocialBootstrap.mockImplementationOnce(() => new Promise(resolve => { oldAnswer = resolve; }));
  const view = await render(menu());
  mockRiderId = 'different_rider';
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'none' });
  await view.rerender(menu());
  await act(() => oldAnswer({ entitlement: 'pilot' }));
  expect(view.queryByRole('link', { name: 'Social., Beta' })).toBeNull();
  expect(view.queryByRole('progressbar')).toBeNull();
  expect(view.getByRole('link', { name: 'BTS Labs on Discord' })).toBeTruthy();
});

test('declined Social. entitlement leaves Discord as the only footer link on iPhone', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockRejectedValue(new ApiError(403, { error: 'social_beta_not_enabled' }));
  await renderMenu();
  const footer = within(screen.getByTestId('menu-social-footer'));
  expect(footer.getAllByRole('link')).toEqual([footer.getByRole('link', { name: 'BTS Labs on Discord' })]);
});
test('a temporary HTTP failure does not flicker a previously allowed Social shortcut', async () => {
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'pilot' });
  await renderMenu();
  expect(screen.getByLabelText('Social., Beta')).toBeTruthy();
  await act(async () => { screen.unmount(); });
  mockSocialBootstrap.mockRejectedValue(new ApiError(503, { error: 'temporarily_unavailable' }));
  await renderMenu();
  expect(screen.getByLabelText('Social., Beta')).toBeTruthy();
});

test('a late old allow cannot undo a newer refusal after reopening the menu', async () => {
  let stale!: (value: { entitlement: string }) => void;
  mockSocialBootstrap.mockImplementationOnce(() => new Promise(resolve => { stale = resolve; }));
  await renderMenu();
  await act(async () => { screen.unmount(); });
  mockSocialBootstrap.mockRejectedValueOnce(new ApiError(403, { error: 'social_beta_not_enabled' }));
  await renderMenu();
  await act(async () => { stale({ entitlement: 'pilot' }); });
  await act(async () => { screen.unmount(); });
  mockSocialBootstrap.mockReturnValue(new Promise(() => {}));
  await renderMenu();
  expect(screen.queryByLabelText('Social., Beta')).toBeNull();
});


test('the Store is directly below Inbox in the menu', async () => {
  mockSocialBootstrap.mockRejectedValue(new Error('offline'));
  const nav = await renderMenu();
  const buttons = screen.getAllByRole('button');
  const inbox = screen.getByTestId('menu-member-inbox');
  const store = screen.getByRole('button', { name: 'Store, Free' });
  expect(buttons[buttons.indexOf(inbox) + 1]).toBe(store);
  await fireEvent.press(store);
  expect(nav.navigate).toHaveBeenCalledWith('Billing');
});

test('iPhone Menu uses the shared profile identity above its quiet ride preview', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockRejectedValue(new ApiError(403, {}));
  await renderMenu();
  const profile = within(screen.getByTestId('menu-profile-card'));
  expect(within(profile.getByTestId('menu-profile-identity')).getByText('Ali')).toBeTruthy();
  expect(within(profile.getByTestId('menu-profile-identity')).getByText('@ali')).toBeTruthy();
  expect(profile.getByTestId('menu-profile-history')).toBeTruthy();
  expect(profile.queryByRole('button', { name: 'Edit profile' })).toBeNull();
});

test('iOS footer link failure highlights only its own icon and does not use a modal', async () => {
  Platform.OS = 'ios';
  mockSocialBootstrap.mockResolvedValue({ entitlement: 'beta' });
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
  try {
    await renderMenu();
    const footer = within(screen.getByTestId('menu-social-footer'));
    const discord = footer.getByRole('link', { name: 'BTS Labs on Discord' });
    const social = footer.getByRole('link', { name: 'Social., Beta' });
    const hidden = { includeHiddenElements: true };
    await fireEvent.press(discord);
    expect(await footer.findByRole('alert')).toHaveTextContent(/Couldn’t open Discord/);
    expect(within(discord).getByTestId('menu-social-link-glow', hidden)).toBeTruthy();
    await fireEvent.press(social);
    expect(await footer.findByRole('alert')).toHaveTextContent(/Couldn’t open Social\./);
    expect(within(social).getByTestId('menu-social-link-glow', hidden)).toBeTruthy();
    expect(footer.getAllByTestId('menu-social-link-glow', hidden)).toHaveLength(1);
    expect(alert).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(RIDER_SOCIAL_URL);
    await fireEvent.press(footer.getByRole('button', { name: 'Dismiss social link message' }));
    expect(footer.queryByRole('alert')).toBeNull();
  } finally { alert.mockRestore(); open.mockRestore(); }
});

test('Android footer link failure retains its native alert', async () => {
  Platform.OS = 'android';
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const open = jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('offline'));
  try {
    await render(<MenuSocialFooter />);
    await fireEvent.press(screen.getByRole('link', { name: 'BTS Labs on Discord' }));
    expect(alert).toHaveBeenCalledWith('Couldn’t open Discord', 'Try again in a moment.');
    expect(screen.queryByRole('alert')).toBeNull();
  } finally { alert.mockRestore(); open.mockRestore(); }
});

test('Profile VoiceOver Back names the Map entry when opened from the map', async () => {
  const nav = navigation();
  await render(<SafeAreaProvider initialMetrics={METRICS}>
    <RideHistoryScreen navigation={nav as never}
      route={{ key: 'RideHistory', name: 'RideHistory', params: { fromMap: true } }} />
  </SafeAreaProvider>);
  await fireEvent.press(screen.getByRole('button', { name: 'Back to map' }));
  expect(nav.goBack).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Back to menu' })).toBeNull();
});

test('profile distinguishes rides with otherwise identical rounded summaries and shows the bounded account scope', async () => {
  Platform.OS = 'ios';
  const first = { endedAt: new Date(2026, 11, 14, 14, 20).getTime(), durationMs: 240_000, riders: 2, distanceMeters: null };
  const second = { ...first, endedAt: new Date(2026, 11, 14, 12, 10).getTime() };
  await AsyncStorage.setItem(rideHistoryStorageKey('rider_menu'), JSON.stringify([first, first, second]));
  await render(<SafeAreaProvider initialMetrics={METRICS}>
    <RideHistoryScreen navigation={navigation() as never} route={{ key: 'RideHistory', name: 'RideHistory' } as never} />
  </SafeAreaProvider>);
  await act(async () => {});
  expect(screen.getByText('Latest 10')).toBeTruthy();
  expect(screen.queryByText('On this device')).toBeNull();
  const rows = screen.getAllByTestId('profile-ride-row');
  expect(rows).toHaveLength(2);
  const finishTimes = rows.map(row => within(row).getByTestId('profile-ride-finish-time').props.children);
  expect(finishTimes).toEqual([first, second].map(entry => new Date(entry.endedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })));
  expect(finishTimes[0]).not.toBe(finishTimes[1]);
  expect(rows[0].props.accessibilityLabel).toContain(finishTimes[0]);
  expect(within(rows[0]).getByText('Distance not recorded')).toBeTruthy();
});
