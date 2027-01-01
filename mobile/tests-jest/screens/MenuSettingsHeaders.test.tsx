import * as React from 'react';
import { Alert, Dimensions, Keyboard, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SettingsPageScreen, SettingsScreen, type SettingsPageKey } from '../../src/screens/SettingsScreen';

const mockGoBack = jest.fn();
const mockPopToTop = jest.fn();
const mockSetRouteAvoidance = jest.fn();
const mockPush = jest.fn();
const mockPopTo = jest.fn();
const mockSetUnit = jest.fn();
const mockSetVehicle = jest.fn();
const mockSetNavigation = jest.fn();
const mockSpoken = jest.fn();
const mockShare = jest.fn();
const mockExempt = jest.fn();
const mockSaved = jest.fn();
const mockSearchOpen = jest.fn();
const mockSensitive = jest.fn();
const mockReset = jest.fn();
const mockLogOut = jest.fn(async () => undefined);
const mockDisablePush = jest.fn(async () => undefined);
const mockProfileSet = { setAvatarId: jest.fn(), setHandle: jest.fn(), setDisplayName: jest.fn(), setBio: jest.fn(), setInstagramUsername: jest.fn(), setInstagramVisibility: jest.fn(), setTiktokUsername: jest.fn(), setTiktokVisibility: jest.fn() };
const mockMapClient = {
  getBlockedRiders: jest.fn(async () => ({ blocked: [] as unknown[] })),
  getSessions: jest.fn(async () => ({ sessions: [] as unknown[] })),
  revokeSession: jest.fn(async (_id: string) => undefined),
  getMe: jest.fn(async () => ({ emailVerified: false })),
  getProfile: jest.fn(async (_riderId: string) => ({ zoneTier: 'free', unitSystem: 'mi' })),
  resendVerification: jest.fn(async () => ({ sent: true })),
};

let mockActiveMapClient = mockMapClient;
let mockRiderId = 'test-rider';
let mockExisting = false;
let mockSavedHome = false;
let mockProfileError: string | undefined;
let mockBio = '';
let mockSaving = false;
let mockHandleChangeAvailableAt: number | undefined;
type StackRoute = { name: string; params?: { page: SettingsPageKey } };
const mockGetState = jest.fn<{ index: number; routes: StackRoute[] }, []>();
const mockNav = { goBack: mockGoBack, popToTop: mockPopToTop, popTo: mockPopTo, push: mockPush, getState: mockGetState };
let mockFerries = false;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNav,
  useIsFocused: () => true,
  useFocusEffect: (fn: () => void) => jest.requireActual('react').useEffect(fn, [fn]),
}));
jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({
    avatarId: 'ember', displayName: 'Ali', handle: '@ali', zoneTier: 'free',
    navigationProvider: 'in_app', setNavigationProvider: mockSetNavigation,
    unitSystem: 'mi', loaded: true, setUnitSystem: mockSetUnit,
    riderVehicle: 'motorcycle', setRiderVehicle: mockSetVehicle,
    shareLocation: true, setShareLocation: mockShare,
    spokenDirections: true, setSpokenDirections: mockSpoken,
    tollExemptions: ['london_ulez'], tollExemptionsLoaded: true, setTollExemptions: mockExempt,
    resetAll: mockReset, bio: mockBio, profileError: mockProfileError, saving: mockSaving, handleChangeAvailableAt: mockHandleChangeAvailableAt,
    instagramUsername: mockExisting ? 'rider1' : '', tiktokUsername: mockExisting ? 'rider2' : '',
    instagramVisibility: 'public', tiktokVisibility: 'public', ...mockProfileSet,
    routeAvoidance: { highways: false, tolls: false, ferries: mockFerries },
    setRouteAvoidance: mockSetRouteAvoidance,
  }),
}));
jest.mock('../../src/screens/ContactSupportButton', () => ({ ContactSupportButton: () => null }));
jest.mock('../../src/screens/AboutPage', () => ({ AboutPage: () => null }));
jest.mock('../../src/screens/PlaceSearchBar', () => {
  const React = jest.requireActual('react');
  const { Pressable, Text } = jest.requireActual('react-native');
  return { PlaceSearchBar: React.forwardRef((props: { onRequestLocation: () => Promise<void> }, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({ open: mockSearchOpen }));
    return <Pressable accessibilityRole="button" onPress={() => void props.onRequestLocation()}><Text>Request search location</Text></Pressable>;
  }) };
});
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ granted: false })),
  getLastKnownPositionAsync: jest.fn(async () => null),
  getCurrentPositionAsync: jest.fn(async () => ({ coords: { latitude: 51, longitude: 0 } })),
}));
jest.mock('../../src/search/useSavedPlaces', () => ({ useSavedPlaces: () => ({
  savedPlaces: {}, savedApplePlaces: {}, savedPostcodes: mockSavedHome ? { home: 'SW1A 1AA' } : {}, setSavedPlace: mockSaved,
}) }));
jest.mock('../../src/tollExemptionPreference', () => ({
  ...jest.requireActual('../../src/tollExemptionPreference'), __esModule: true, TOLLS_EXEMPTIONS_RELEASED: false,
}));
jest.mock('../../src/screens/useAccountConfirmation', () => ({ useAccountConfirmation: () => ({
  renderConfirmation: () => null, startSensitiveAction: mockSensitive,
}) }));
jest.mock('../../src/notifications/pushNotifications', () => ({ disablePush: () => mockDisablePush() }));
jest.mock('../../src/screens/NotificationsPage', () => ({ NotificationsPage: () => null }));
jest.mock('../../src/ride/RideBar', () => ({ RideBar: () => null }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: mockRiderId, emailVerified: false, logOut: mockLogOut, client: mockActiveMapClient }) }));

test.each([['myProfile', 'Profile'], ['help', 'Help & Support']] as const)(
  'iPhone %s has one back control to the menu', async (page, title) => {
    mockGoBack.mockClear();
    mockPopToTop.mockClear();
    const route = { key: 'menu-detail', name: 'SettingsPage' as const, params: { page } };
    await render(
      <SafeAreaProvider initialMetrics={{
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
        frame: { x: 0, y: 0, width: 320, height: 640 },
      }}>
        <SettingsPageScreen route={route} navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} />
      </SafeAreaProvider>,
    );
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close settings' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockPopToTop).not.toHaveBeenCalled();
  },
);

test.each([false, true])('iPhone never offers to enable ferry avoidance (%s)', async (stored) => {
  mockFerries = stored;
  mockSetRouteAvoidance.mockClear();
  const route = { key: 'map-settings', name: 'SettingsPage' as const, params: { page: 'mapNavigation' as const } };
  await render(
    <SafeAreaProvider initialMetrics={{
      insets: { top: 47, bottom: 34, left: 0, right: 0 },
      frame: { x: 0, y: 0, width: 320, height: 640 },
    }}>
      <SettingsPageScreen route={route} navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} />
    </SafeAreaProvider>,
  );
  expect(screen.getByText(/Ferry avoidance isn’t supported on iPhone/)).toBeTruthy();
  const toggle = screen.queryByRole('switch', { name: 'Avoid ferries' });
  if (!stored) {
    expect(toggle).toBeNull();
  } else {
    expect(toggle).toBeTruthy();
    await fireEvent(toggle!, 'valueChange', false);
    expect(mockSetRouteAvoidance).toHaveBeenCalledWith({ highways: false, tolls: false, ferries: false });
  }
});

const metrics = { insets: { top: 47, bottom: 34, left: 0, right: 0 }, frame: { x: 0, y: 0, width: 320, height: 640 } };
const acceptAlert = async (title: string, text: string) => {
  const row = jest.mocked(Alert.alert).mock.calls.findLast(([name]) => name === title);
  const action = row?.[2]?.find(a => a.text === text)?.onPress;
  expect(action).toBeDefined();
  await act(async () => { action?.(); });
};
const openPage = async (page?: SettingsPageKey) => render(
  <SafeAreaProvider initialMetrics={metrics}>
    {page ? <SettingsPageScreen route={{ key: page, name: 'SettingsPage', params: { page } }}
      navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} /> : <SettingsScreen />}
  </SafeAreaProvider>,
);
const tap = async (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const setSwitch = async (name: string, value: boolean) => fireEvent(screen.getByRole('switch', { name }), 'valueChange', value);

beforeEach(() => {
  jest.clearAllMocks();
  mockActiveMapClient = mockMapClient; mockRiderId = 'test-rider';
  mockGetState.mockReset().mockReturnValue({ index: 2, routes: [{ name: 'Menu' }, { name: 'Settings' }, { name: 'SettingsPage' }] });
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  jest.requireMock('../../src/tollExemptionPreference').TOLLS_EXEMPTIONS_RELEASED = false; mockExisting = false; mockSavedHome = false; mockFerries = false; mockBio = ''; mockProfileError = undefined; mockSaving = false; mockHandleChangeAvailableAt = undefined;
});
afterEach(() => {
  jest.mocked(Alert.alert).mockRestore();
  jest.mocked(Linking.openURL).mockRestore();
});

test.each([
  ['I’m not getting notifications', 'Open notification settings', 'notifications'],
  ['I didn’t get the verification email', 'Open email settings', 'email'],
] as const)('Help opens the right settings page from %s', async (question, shortcut, page) => {
  await openPage('help');
  expect(screen.queryByRole('button', { name: shortcut })).toBeNull();
  await tap(question);
  expect(screen.getByRole('button', { name: question, expanded: true })).toBeTruthy();
  await tap(shortcut);
  expect(mockPush).toHaveBeenCalledWith('SettingsPage', { page });
  await tap(question);
  expect(screen.queryByRole('button', { name: shortcut })).toBeNull();
});

test('Settings routes each visible category and subscription row to the right screen', async () => {
  await openPage();
  for (const [label, page] of [
    [/^General/, 'general'], [/^Map & navigation/, 'mapNavigation'], [/^Voice and sound/, 'voiceSound'],
    [/^Notifications/, 'notifications'], [/^Vehicle details/, 'vehicle'],
    [/^Account and login/, 'account'], [/^Privacy/, 'privacy'], [/^Help & Support/, 'help'],
  ] as const) {
    await tap(label);
    expect(mockPush).toHaveBeenLastCalledWith('SettingsPage', { page });
  }
  expect(screen.queryByRole('button', { name: /^Ride Safe/ })).toBeNull();
  await tap(/^Store/);
  expect(mockPush).toHaveBeenLastCalledWith('Billing');
  await tap('Go back');
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

test('nested preferences keep a route home and change units, voice and vehicle', async () => {
  const general = await openPage('general');
  await fireEvent.press(screen.getByRole('radio', { name: 'Kilometres' }));
  expect(mockSetUnit).toHaveBeenLastCalledWith('km');
  expect(screen.queryByRole('button', { name: 'Close settings' })).toBeNull();
  await tap('Go back');
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  await general.unmount();
  const distance = await openPage('distanceUnits');
  await fireEvent.press(screen.getByRole('radio', { name: /Kilometres/ }));
  expect(mockSetUnit).toHaveBeenLastCalledWith('km');
  await distance.unmount();
  mockMapClient.getProfile.mockClear();
  const voice = await openPage('voiceSound');
  await waitFor(() => expect(mockMapClient.getProfile).toHaveBeenCalledWith('test-rider'));
  expect(screen.queryByText('Nearby Voice range')).toBeNull();
  await setSwitch('Spoken directions', false);
  expect(mockSpoken).toHaveBeenCalledWith(false);
  await voice.unmount();
  const vehicle = await openPage('vehicle');
  await fireEvent.press(screen.getByRole('radio', { name: 'Car' }));
  expect(mockSetVehicle).toHaveBeenCalledWith('car');
  await vehicle.unmount();
  await openPage('navigationApp');
  await fireEvent.press(screen.getByRole('radio', { name: /Rider Comms/ }));
  expect(mockSetNavigation).toHaveBeenCalledWith('in_app');
});

test('iPhone vehicle settings describe suggested rides before the choices and only update the saved vehicle', async () => {
  await openPage('vehicle');
  expect(screen.getAllByRole('header').map((node) => node.props.children)).toEqual([
    'Vehicle details', 'Your vehicle', 'Cars, vans and motorhomes', 'Two wheels',
  ]);
  expect(screen.getByText(/Suggested rides use this choice/)).toBeTruthy();
  expect(within(screen.getByTestId('settings-selected-vehicle')).getByText('Motorcycle')).toBeTruthy();
  const options = [
    ['Car', 'car'],
    ['Van', 'van'],
    ['Motorhome', 'motorhome'],
    ['Motorcycle', 'motorcycle'],
    ['Scooter', 'scooter'],
    ['Moped', 'moped'],
    ['Pedal bike', 'pedal_bike'],
  ] as const;
  expect(screen.getAllByRole('radio').map((node) => node.props.accessibilityLabel)).toEqual(options.map(([label]) => label));
  expect(screen.getByRole('radio', { name: 'Motorcycle' })).toBeSelected();
  for (const [label, value] of options) {
    await fireEvent.press(screen.getByRole('radio', { name: label }));
    expect(mockSetVehicle).toHaveBeenLastCalledWith(value);
  }
  expect(mockSetRouteAvoidance).not.toHaveBeenCalled();
  expect(mockSetNavigation).not.toHaveBeenCalled();
});

test('Nearby consent and the blocked riders list remain available', async () => {
  mockMapClient.getBlockedRiders.mockResolvedValueOnce({ blocked: [{ riderId: 'r1' }] });
  const privacy = await openPage('privacy');
  await setSwitch('Nearby rider visibility', false);
  expect(mockShare).toHaveBeenCalledWith(false);
  await tap(/^Blocked riders/);
  expect(mockPush).toHaveBeenLastCalledWith('SettingsPage', { page: 'blockedRiders' });
  await privacy.unmount();
  await openPage('blockedRiders');
  expect(await screen.findByText(/haven’t blocked anyone/)).toBeTruthy();
});

test('account rows navigate, confirm sensitive actions and unregister push at sign-out', async () => {
  await openPage('account');
  expect(screen.getByRole('header', { name: 'Account data' })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'This device' })).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Advanced' })).toBeTruthy();
  for (const [label, page] of [[/^Edit profile/, 'editProfile'], [/^Email/, 'email'], [/^Signed-in devices/, 'devices']] as const) {
    await tap(label);
    expect(mockPush).toHaveBeenLastCalledWith('SettingsPage', { page });
  }
  await tap('Reset settings');
  await acceptAlert('Reset Rider Comms settings?', 'Reset settings');
  expect(mockReset).toHaveBeenCalledTimes(1);
  await tap('Download my data');
  await acceptAlert('Download your account data?', 'Continue');
  expect(mockSensitive).toHaveBeenLastCalledWith('export');
  await tap('Delete account');
  await acceptAlert('Delete account?', 'Continue');
  expect(mockSensitive).toHaveBeenLastCalledWith('delete');
  await tap('Sign out');
  await acceptAlert('Sign out?', 'Sign out');
  expect(mockDisablePush).toHaveBeenCalledTimes(1);
  expect(mockLogOut).toHaveBeenCalledTimes(1);
});

test('sign-out shows progress through slow push cleanup, rejects duplicate confirmation and still logs out on cleanup failure', async () => {
  let rejectPush!: (error: Error) => void;
  let finishLogOut!: (value: undefined) => void;
  mockDisablePush.mockImplementationOnce(() => new Promise((_, reject) => { rejectPush = reject; }));
  mockLogOut.mockImplementationOnce(() => new Promise((resolve) => { finishLogOut = resolve; }));
  const first = await openPage('account');
  await tap('Sign out');
  await tap('Sign out');
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  await acceptAlert('Sign out?', 'Sign out');
  await acceptAlert('Sign out?', 'Sign out');
  expect(screen.getByRole('button', { name: 'Signing out…', busy: true, disabled: true })).toBeTruthy();
  expect(mockDisablePush).toHaveBeenCalledTimes(1);
  expect(mockLogOut).not.toHaveBeenCalled();
  await first.unmount();
  await openPage('account');
  expect(screen.getByRole('button', { name: 'Signing out…', busy: true, disabled: true })).toBeTruthy();
  await act(async () => { rejectPush(new Error('offline')); });
  expect(mockLogOut).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Signing out…', busy: true, disabled: true })).toBeTruthy();
  await act(async () => { finishLogOut(undefined); });
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
});

test('a hung notification unregister cannot strand sign-out', async () => {
  jest.useFakeTimers();
  try {
    mockDisablePush.mockImplementationOnce(() => new Promise(() => {}));
    await openPage('account');
    await tap('Sign out');
    await acceptAlert('Sign out?', 'Sign out');
    expect(mockLogOut).not.toHaveBeenCalled();
    await act(async () => { await jest.advanceTimersByTimeAsync(2_000); });
    expect(mockLogOut).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('iPhone deletion offers Apple subscription management without making it a prerequisite', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    await openPage('account');
    await tap('Delete account');
    expect(Alert.alert).toHaveBeenLastCalledWith('Delete account?',
      expect.stringContaining('Safety reports are kept until closed, then for two years.'), expect.any(Array));
    expect(Alert.alert).toHaveBeenLastCalledWith('Delete account?',
      expect.stringContaining('Deleting your account doesn’t cancel App Store billing.'), expect.any(Array));
    await acceptAlert('Delete account?', 'Continue');
    expect(mockSensitive).toHaveBeenCalledWith('delete');
    expect(Linking.openURL).not.toHaveBeenCalled();
    mockSensitive.mockClear();

    await tap('Delete account');
    await acceptAlert('Delete account?', 'Manage App Store subscriptions');
    expect(Linking.openURL).toHaveBeenLastCalledWith('https://apps.apple.com/account/subscriptions/');
    expect(mockSensitive).not.toHaveBeenCalled();

    jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('Cannot open store link'));
    await tap('Delete account');
    await acceptAlert('Delete account?', 'Manage App Store subscriptions');
    expect(await screen.findByRole('alert')).toHaveTextContent(/tap your name, then Subscriptions/);
    expect(Alert.alert).toHaveBeenLastCalledWith('Delete account?', expect.any(String), expect.any(Array));
    expect(mockSensitive).not.toHaveBeenCalled();
    await tap('Dismiss App Store message');
    expect(screen.queryByRole('alert')).toBeNull();
    await tap('Delete account');
    await acceptAlert('Delete account?', 'Continue');
    expect(mockSensitive).toHaveBeenCalledWith('delete');
  } finally {
    platform.restore();
  }
});

test('Android deletion keeps the store billing warning but no Apple action', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    await openPage('account');
    await tap('Delete account');
    const alert = jest.mocked(Alert.alert).mock.calls.at(-1);
    expect(alert?.[1]).toContain('Deleting your account doesn’t cancel store billing.');
    expect(alert?.[2]?.map(action => action.text)).toEqual(['Cancel', 'Continue']);
    await acceptAlert('Delete account?', 'Continue');
    expect(mockSensitive).toHaveBeenCalledWith('delete');
  } finally {
    platform.restore();
  }
});

test('email settings handles sent, failed and already-verified recovery', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    await openPage('email');
    await tap('Resend verification email');
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Verification email sent', expect.any(String)));
    mockMapClient.resendVerification.mockResolvedValueOnce({ sent: false });
    await tap('Resend verification email');
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Verification email unavailable', expect.any(String)));
    mockMapClient.getMe.mockRejectedValueOnce(new Error('offline'));
    await tap('Resend verification email');
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Couldn’t resend verification', expect.any(String)));
    mockMapClient.getMe.mockResolvedValueOnce({ emailVerified: true });
    await tap('Resend verification email');
    expect(await screen.findByRole('header', { name: 'Email verified' })).toBeTruthy();
    expect(screen.getByText(/Nearby Voice also needs the required permissions and a working connection/)).toBeTruthy();
    expect(screen.queryByText(/Nearby Voice is available/)).toBeNull();
    expect(screen.getByTestId('email-status-copy')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resend verification email' })).toBeNull();
  } finally {
    platform.restore();
  }
});

test('iOS device sign-out failure uses one shared banner and glows only the failed action', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockMapClient.getSessions.mockResolvedValueOnce({ sessions: [
      { id: 'keep', deviceName: 'Other iPad', current: false, lastSeenAt: 0 },
      { id: 'other', deviceName: 'Old iPhone', current: false, lastSeenAt: 0 },
    ] });
    await openPage('devices');
    const labels = { name: /^Sign out Old iPhone, last active/ };
    const glow = { includeHiddenElements: true };
    await screen.findByRole('button', labels);
    mockMapClient.revokeSession.mockRejectedValueOnce(new Error('offline'));
    await tap(labels.name);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t sign out that device. Check your connection and try again.');
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('device-revoke-error-glow', glow)).toHaveLength(1);
    expect(within(screen.getByRole('button', labels)).getByTestId('device-revoke-error-glow', glow)).toBeTruthy();
    expect(screen.getByRole('button', labels).props.accessibilityState).toMatchObject({ disabled: false, busy: false });

    await tap('Dismiss device sign-out message');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('device-revoke-error-glow', glow)).toBeNull();
    await tap(labels.name);
    await waitFor(() => expect(screen.queryByText('Old iPhone')).toBeNull());
    expect(screen.getByText('Other iPad')).toBeTruthy();
    expect(mockMapClient.revokeSession).toHaveBeenLastCalledWith('other');
  } finally {
    platform.restore();
  }
});

test('device settings reports fetching and revocation errors and then removes only the selected device', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    mockMapClient.getSessions.mockRejectedValueOnce(new Error('offline'));
    await openPage('devices');
    expect(await screen.findByText(/Couldn’t load signed-in devices/)).toBeTruthy();
    mockMapClient.getSessions.mockResolvedValueOnce({ sessions: [
      { id: 'current', deviceName: 'This iPhone', current: true, lastSeenAt: 0 },
      { id: 'other', deviceName: 'Old iPhone', current: false, lastSeenAt: 0 },
    ] });
    await tap('Refresh devices');
    expect(await screen.findByText('Current')).toBeTruthy();
    mockMapClient.getSessions.mockRejectedValueOnce(new Error('offline while refreshing'));
    await tap('Refresh devices');
    expect(await screen.findByText(/Couldn’t load signed-in devices/)).toBeTruthy();
    expect(screen.getByText(/Showing the last loaded list/)).toBeTruthy();
    mockMapClient.revokeSession.mockRejectedValueOnce(new Error('offline'));
    await tap(/^Sign out Old iPhone, last active/);
    await waitFor(() => expect(Alert.alert).toHaveBeenLastCalledWith('Couldn’t sign out that device', expect.any(String)));
    await tap(/^Sign out Old iPhone, last active/);
    await waitFor(() => expect(screen.queryByText('Old iPhone')).toBeNull());
    expect(screen.getByText('This iPhone')).toBeTruthy();
    expect(mockMapClient.revokeSession).toHaveBeenLastCalledWith('other');
  } finally {
    platform.restore();
  }
});

test('new users get no social add buttons and cannot save unchanged fields', async () => {
  const first = await openPage('editProfile');
  expect(screen.queryByLabelText('Instagram username')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save changes' }).props.accessibilityState.disabled).toBe(true);
  await tap('Save changes');
  expect(mockGoBack).not.toHaveBeenCalled();
  await first.unmount();
});

test('an existing profile previews the bio and linked account without an edit button', async () => {
  mockExisting = true;
  mockBio = 'Weekend rider';
  const preview = await openPage('myProfile');
  expect(screen.getByText('Weekend rider')).toBeTruthy();
  expect(screen.getByText(/Instagram · @rider1/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Edit profile/ })).toBeNull();
  await preview.unmount();
});

test('edit profile validates the name, handle and social fields', async () => {
  mockExisting = true;
  await openPage('editProfile');
  const change = async (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
  await change('Rider name', ' ');
  await tap('Save changes');
  expect(screen.getByText('Add a display name.')).toBeTruthy();
  await change('Rider name', 'Alex');
  await change('Rider handle', '?');
  await tap('Save changes');
  expect(screen.getByText(/Use 3–24/)).toBeTruthy();
  await change('Rider handle', 'alex_ride');
  await change('Instagram username', '!');
  await tap('Save changes');
  expect(screen.getByText(/Use up to 30/)).toBeTruthy();
});

test('edit profile saves normalized fields and scoped social visibility', async () => {
  mockExisting = true;
  await openPage('editProfile');
  const change = async (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
  await change('Rider name', 'Alex');
  await change('Rider handle', 'alex_ride');
  await change('Instagram username', '@new1');
  await change('TikTok username', 'new2');
  await change('Bio', 'A new bio');
  await fireEvent.press(screen.getAllByRole('radio', { name: 'Friends only' })[0]);
  await fireEvent.press(screen.getAllByRole('radio', { name: 'Only me' })[1]);
  await tap('Save changes');
  expect(mockProfileSet.setDisplayName).toHaveBeenCalledWith('Alex');
  expect(mockProfileSet.setHandle).toHaveBeenCalledWith('@alex_ride');
  expect(mockProfileSet.setBio).toHaveBeenCalledWith('A new bio');
  expect(mockProfileSet.setInstagramUsername).toHaveBeenCalledWith('new1');
  expect(mockProfileSet.setInstagramVisibility).toHaveBeenCalledWith('friends');
  expect(mockProfileSet.setTiktokUsername).toHaveBeenCalledWith('new2');
  expect(mockProfileSet.setTiktokVisibility).toHaveBeenCalledWith('private');
});

test('avatar picker can close, change group and apply a preset', async () => {
  await openPage('editProfile');
  await tap('Change profile avatar');
  await tap('Close avatar picker');
  await tap('Change profile avatar');
  expect(screen.getByText(/Scroll to browse more avatars/)).toBeTruthy();
  const tabs = screen.getAllByRole('tab');
  await fireEvent.press(tabs[1]);
  await fireEvent.press(screen.getAllByRole('radio', { name: / avatar$/ })[0]);
  expect(mockProfileSet.setAvatarId).toHaveBeenCalledTimes(1);
});

test('map preferences guard unreleased tolls, manage saved places and omit the retired browser launcher', async () => {
  mockSavedHome = true;
  jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({ granted: true } as Location.PermissionResponse);
  const map = await openPage('tollsExemptions');
  expect(await screen.findByRole('header', { name: 'Map & navigation' })).toBeTruthy();
  await tap(/^Navigation app/);
  expect(mockPush).toHaveBeenLastCalledWith('SettingsPage', { page: 'navigationApp' });
  await setSwitch('Avoid motorways', true);
  await setSwitch('Avoid tolls', true);
  expect(mockSetRouteAvoidance).toHaveBeenLastCalledWith({ highways: false, tolls: true, ferries: false });
  await tap(/^Home/);
  await acceptAlert('Home', 'Change Home');
  expect(mockSearchOpen).toHaveBeenLastCalledWith(expect.objectContaining({ saveAs: 'home', initialQuery: 'SW1A 1AA' }));
  await acceptAlert('Home', 'Remove Home');
  expect(mockSaved).toHaveBeenCalledWith('home', null);
  await tap(/^Work/);
  expect(mockSearchOpen).toHaveBeenLastCalledWith(expect.objectContaining({ saveAs: 'work' }));
  await tap('Request search location');
  expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Rider Comms Maps (beta)' })).toBeNull();
  await map.unmount();
  jest.requireMock('../../src/tollExemptionPreference').TOLLS_EXEMPTIONS_RELEASED = true;
  const releasedMap = await openPage('mapNavigation');
  await tap('Tolls & exemptions');
  expect(mockPush).toHaveBeenLastCalledWith('SettingsPage', { page: 'tollsExemptions' });
  await releasedMap.unmount();
  await openPage('tollsExemptions');
  await setSwitch('Avoid tolls', true);
  await setSwitch('London ULEZ', false);
  expect(mockExempt).toHaveBeenLastCalledWith([]);
  await setSwitch('London Congestion Charge', true);
  expect(mockExempt).toHaveBeenLastCalledWith(['london_ulez', 'london_congestion']);
  await tap('Check London charges with TfL');
  expect(Linking.openURL).toHaveBeenLastCalledWith(expect.stringContaining('tfl.gov.uk'));
});

test('Help expands a FAQ and opens each legal document', async () => {
  await openPage('help');
  await tap('I can’t sign in');
  expect(screen.getByText(/Use Forgot password/)).toBeTruthy();
  await tap('I can’t see my location on the map');
  expect(screen.getByText(/Centre on my location on the map/)).toBeTruthy();
  expect(screen.queryByText(/Location sharing is off/)).toBeNull();
  await tap('Other riders can’t see my location');
  expect(screen.getByText(/Location sharing is off/)).toBeTruthy();
  for (const label of ['Privacy Policy', 'Terms of Service', 'Community Guidelines']) await tap(label);
  expect(Linking.openURL).toHaveBeenCalledTimes(3);
});


test('Edit profile from the iPhone Profile only goes back, and the preview pencil still changes the avatar', async () => {
  mockGetState.mockReturnValue({ index: 2, routes: [{ name: 'Menu' }, { name: 'RideHistory' },
    { name: 'SettingsPage', params: { page: 'editProfile' } }] });
  await openPage('editProfile');
  expect(screen.queryByRole('button', { name: 'Close settings' })).toBeNull();
  await tap('Change profile avatar');
  expect(screen.getByText('Choose an avatar')).toBeTruthy();
  await tap('Close avatar picker');
  await tap('Go back');
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(mockPopTo).not.toHaveBeenCalled();
});

test.each(['mapNavigation', 'voiceSound'] as const)('iPhone %s uses Back when it already returns to Settings', async (page) => {
  await openPage(page);
  expect(screen.queryByRole('button', { name: 'Close settings' })).toBeNull();
  await tap('Go back');
  expect(mockGoBack).toHaveBeenCalledTimes(1);
});

test('iPhone keeps the distinct Settings shortcut on deeper Settings pages', async () => {
  mockGetState.mockReturnValue({ index: 3, routes: [{ name: 'Menu' }, { name: 'Settings' },
    { name: 'SettingsPage', params: { page: 'mapNavigation' } },
    { name: 'SettingsPage', params: { page: 'navigationApp' } }] });
  await openPage('navigationApp');
  await tap('Close settings');
  expect(mockPopTo).toHaveBeenCalledWith('Settings');
  expect(mockGoBack).not.toHaveBeenCalled();
});

test('Android retains its Settings close control', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    await openPage('general');
    await tap('Close settings');
    expect(mockPopTo).toHaveBeenCalledWith('Settings');
    expect(mockGetState).not.toHaveBeenCalled();
  } finally {
    platform.restore();
  }
});

test('Edit profile previews the current draft without saving it or exposing connected profile fields', async () => {
  mockExisting = true;
  mockBio = 'Weekend rider';
  await openPage('editProfile');
  const preview = () => within(screen.getByTestId('edit-profile-preview'));
  expect(preview().getByText('Ali')).toBeTruthy();
  expect(preview().getByText('@ali')).toBeTruthy();
  expect(preview().getByText('Weekend rider')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Rider name'), '  Alex Rider  ');
  await fireEvent.changeText(screen.getByLabelText('Rider handle'), 'alex_rides');
  await fireEvent.changeText(screen.getByLabelText('Bio'), 'New rider bio');
  expect(preview().getByText('Alex Rider')).toBeTruthy();
  expect(preview().getByText('@alex_rides')).toBeTruthy();
  expect(preview().getByText('New rider bio')).toBeTruthy();
  expect(preview().queryByText(/rider1|rider2/)).toBeNull();
  expect(preview().getByRole('button', { name: 'Change profile avatar' })).toBeTruthy();
  expect(mockProfileSet.setDisplayName).not.toHaveBeenCalled();
  expect(mockProfileSet.setHandle).not.toHaveBeenCalled();
  expect(mockProfileSet.setBio).not.toHaveBeenCalled();
});

test.each([[undefined, 'settings-root-scroll'], ['distanceUnits', 'settings-page-scroll']] as const)(
  'settings %s scrolls only when content exceeds the measured viewport', async (page, testID) => {
    await openPage(page);
    const scroll = () => screen.getByTestId(testID);
    const layout = (height: number) => fireEvent(scroll(), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } });
    const content = (height: number) => fireEvent(scroll(), 'contentSizeChange', 390, height);

    expect(scroll().props).toMatchObject({ scrollEnabled: false, bounces: false, overScrollMode: 'never' });
    await content(579);
    expect(scroll().props.scrollEnabled).toBe(false);
    await layout(580);
    expect(scroll().props.scrollEnabled).toBe(false);
    await content(615); // larger text or a new status message
    expect(scroll().props.scrollEnabled).toBe(true);
    await content(579);
    expect(scroll().props.scrollEnabled).toBe(false);
    await layout(500); // rotation or a shorter usable viewport
    expect(scroll().props.scrollEnabled).toBe(true);
  },
);

test('edit-profile retains native keyboard-adjusted scrolling before measurement', async () => {
  await openPage('editProfile');
  const scroll = screen.getByTestId('settings-page-scroll');
  expect(scroll.props.automaticallyAdjustKeyboardInsets).toBe(true);
  expect(scroll.props.scrollEnabled).not.toBe(false);
});

test('iOS email verification waits, highlights only resend, and shows non-modal success or failure', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    let resolve!: (value: { sent: boolean }) => void;
    mockMapClient.resendVerification.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    await openPage('email');
    await tap('Resend verification email');
    await waitFor(() => expect(mockMapClient.resendVerification).toHaveBeenCalledTimes(1));
    const pendingButton = screen.getByRole('button', { name: 'Resend verification email' });
    expect(pendingButton.props.accessibilityState).toEqual({ disabled: true, busy: true });
    expect(within(pendingButton).getByTestId('verification-email-glow', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
    await act(async () => { resolve({ sent: true }); });
    expect(await screen.findByText(/Open the new verification link/)).toBeTruthy();
    expect(Alert.alert).not.toHaveBeenCalled();
    await tap('Dismiss verification message');
    expect(screen.queryByTestId('verification-email-glow', { includeHiddenElements: true })).toBeNull();
    mockMapClient.getMe.mockRejectedValueOnce(new Error('offline'));
    await tap('Resend verification email');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Check your connection/);
    expect(screen.getByRole('button', { name: 'Resend verification email' }).props.accessibilityState.disabled).toBe(false);
    expect(Alert.alert).not.toHaveBeenCalled();
  } finally {
    platform.restore();
  }
});

test('legacy Android vehicle choices still select the correct stored category', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    await openPage('vehicle');
    await fireEvent.press(screen.getByRole('radio', { name: 'Small motorcycle (up to 125cc)' }));
    expect(mockSetVehicle).toHaveBeenCalledWith('motorcycle_small');
    await fireEvent.press(screen.getByRole('radio', { name: 'Van or motorhome' }));
    expect(mockSetVehicle).toHaveBeenCalledWith('van');
  } finally {
    platform.restore();
  }
});

test('cancelled sign-out can be requested again; a lost server acknowledgement is explained', async () => {
  await openPage('account');
  await tap('Sign out');
  await acceptAlert('Sign out?', 'Cancel');
  expect(mockLogOut).not.toHaveBeenCalled();
  await tap('Sign out');
  mockLogOut.mockRejectedValueOnce(new Error('fixture server unavailable'));
  await acceptAlert('Sign out?', 'Sign out');
  expect(mockLogOut).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenLastCalledWith('Signed out on this device', expect.stringContaining('Signed-in devices'));
});

test('tapping within the avatar picker does not dismiss the selection sheet', async () => {
  await openPage('editProfile');
  await tap('Change profile avatar');
  const stopPropagation = jest.fn();
  await fireEvent.press(screen.getByText(/Scroll to browse more avatars/), { stopPropagation });
  expect(stopPropagation).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Close avatar picker' })).toBeTruthy();
});

test('privacy distinguishes a verified zero count from a failed count without changing consent', async () => {
  const good = await openPage('privacy');
  expect(await screen.findByRole('button', { name: 'Blocked riders, 0' })).toBeTruthy();
  expect(screen.getByText(/does not put you live by itself/)).toBeTruthy();
  expect(mockShare).not.toHaveBeenCalled();
  await good.unmount();
  mockMapClient.getBlockedRiders.mockRejectedValueOnce(new Error('offline'));
  await openPage('privacy');
  expect(await screen.findByRole('button', { name: 'Blocked riders, Unavailable' })).toBeTruthy();
  expect(screen.getByText(/Couldn’t refresh the blocked-rider count/)).toBeTruthy();
  await tap(/^Blocked riders/);
  expect(mockPush).toHaveBeenLastCalledWith('SettingsPage', { page: 'blockedRiders' });
  expect(mockShare).not.toHaveBeenCalled();
});

test('signed-in devices keeps the current session first and other sessions newest-first including distinct duplicate names', async () => {
  const current = { id: 'current', deviceName: 'This iPhone', current: true, createdAt: '2026-12-01T00:00:00Z', lastSeenAt: '2026-12-01T00:00:00Z' };
  const entries = [
    { id: 'old', deviceName: 'Old iPad', current: false, lastSeenAt: '2026-12-12T10:00:00Z', createdAt: '2026-12-12T09:00:00Z' },
    { id: 'same-a', deviceName: 'iPhone', current: false, lastSeenAt: '2026-12-28T12:00:00Z', createdAt: '2026-12-28T01:00:00Z' },
    current,
    { id: 'same-b', deviceName: 'iPhone', current: false, lastSeenAt: '2026-12-28T12:00:00Z', createdAt: '2026-12-28T02:00:00Z' },
    { id: 'new', deviceName: 'iPad', current: false, lastSeenAt: '2026-12-30T10:00:00Z', createdAt: '2026-12-30T09:00:00Z' },
    { id: 'unknown', deviceName: 'Historical device', current: false, lastSeenAt: 'unknown', createdAt: 'unknown' },
  ];
  mockMapClient.getSessions.mockResolvedValueOnce({ sessions: entries });
  await openPage('devices');
  const rows = () => screen.getAllByTestId('signed-in-device-row');
  await waitFor(() => expect(rows()).toHaveLength(entries.length));
  expect(within(rows()[0]).getByText('This iPhone')).toBeTruthy();
  expect(within(rows()[0]).getByText('Current')).toBeTruthy();
  expect(within(rows()[0]).queryByRole('button')).toBeNull();
  expect(within(rows()[1]).getByText('iPad')).toBeTruthy();
  expect(within(rows()[2]).getByText('iPhone')).toBeTruthy();
  expect(within(rows()[3]).getByText('iPhone')).toBeTruthy();
  expect(within(rows()[4]).getByText('Old iPad')).toBeTruthy();
  expect(within(rows()[5]).getByText('Last active time unavailable')).toBeTruthy();
  expect(within(rows()[5]).queryByText('Invalid Date')).toBeNull();
  expect(mockMapClient.revokeSession).not.toHaveBeenCalled();
  // Removing the second duplicate proves the stable order and ID scoping.
  await fireEvent.press(within(rows()[3]).getByRole('button', { name: /^Sign out iPhone/ }));
  expect(mockMapClient.revokeSession).toHaveBeenCalledWith('same-b');
  expect(mockMapClient.revokeSession).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(rows()).toHaveLength(entries.length - 1));
  expect(within(rows()[2]).getByText('iPhone')).toBeTruthy();
  expect(within(rows()[0]).getByText('Current')).toBeTruthy();
});

test('large-text settings keeps device actions and profile visibility controls reachable', async () => {
  const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 600, scale: 2, fontScale: 2 });
  try {
    mockMapClient.getSessions.mockResolvedValueOnce({ sessions: [
      { id: 'other', deviceName: 'Historic iPhone label', current: false, lastSeenAt: '2026-12-25T10:00:00Z' },
    ] });
    const devices = await openPage('devices');
    expect(await screen.findByTestId('signed-in-device-row')).toHaveStyle({ flexDirection: 'column' });
    expect(screen.getByRole('button', { name: /^Sign out Historic iPhone label/ })).toHaveStyle({ minHeight: 48 });
    expect(screen.getByRole('button', { name: 'Refresh devices' })).toBeTruthy();
    await devices.unmount();
    mockExisting = true;
    await openPage('editProfile');
    const visibility = screen.getByTestId('profile-visibility-instagram');
    expect(visibility).toHaveStyle({ flexDirection: 'column' });
    for (const label of ['Everyone', 'Friends only', 'Only me']) {
      expect(within(visibility).getByRole('radio', { name: label })).toHaveStyle({ minHeight: 48, width: '100%' });
    }
    expect(screen.getByTestId('settings-page-scroll').props.automaticallyAdjustKeyboardInsets).toBe(true);
  } finally {
    dimensions.mockRestore();
  }
});

test('edit profile locks fields while saving, preserves failed drafts and allows a retry without duplicate writes', async () => {
  mockExisting = true;
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
  const tree = () => (
    <SafeAreaProvider initialMetrics={metrics}>
      <SettingsPageScreen route={{ key: 'editProfile', name: 'SettingsPage', params: { page: 'editProfile' } }} navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} />
    </SafeAreaProvider>
  );
  try {
    const view = await render(tree());
    await fireEvent.changeText(screen.getByLabelText('Rider name'), 'Alex');
    mockProfileSet.setDisplayName.mockImplementationOnce(() => { mockSaving = true; });
    await tap('Save changes');
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Saving…', disabled: true, busy: true })).toBeTruthy();
    expect(screen.getByLabelText('Rider name').props.editable).toBe(false);
    expect(screen.getByLabelText('Rider handle').props.editable).toBe(false);
    expect(screen.getByLabelText('Bio').props.editable).toBe(false);
    expect(screen.getByLabelText('Instagram username').props.editable).toBe(false);
    expect(screen.getByRole('button', { name: 'Change profile avatar', disabled: true })).toBeTruthy();
    await tap('Saving…');
    expect(mockProfileSet.setDisplayName).toHaveBeenCalledTimes(1);
    expect(mockGoBack).not.toHaveBeenCalled();
    mockSaving = false;
    mockProfileError = 'Your profile change couldn’t be saved. Check your connection and try again.';
    await view.rerender(tree());
    expect(await screen.findByText(mockProfileError)).toBeTruthy();
    expect(screen.getByLabelText('Rider name').props.value).toBe('Alex');
    expect(screen.getByLabelText('Rider name').props.editable).toBe(true);
    expect(mockGoBack).not.toHaveBeenCalled();
    mockProfileSet.setDisplayName.mockImplementationOnce(() => { mockSaving = true; mockProfileError = undefined; });
    await tap('Save changes');
    expect(mockProfileSet.setDisplayName).toHaveBeenCalledTimes(2);
    mockSaving = false;
    await view.rerender(tree());
    await waitFor(() => expect(mockGoBack).toHaveBeenCalledTimes(1));
  } finally {
    dismiss.mockRestore();
  }
});

test('locked rider handle remains read-only with its next change date', async () => {
  mockHandleChangeAvailableAt = Date.now() + 7 * 24 * 60 * 60 * 1_000;
  await openPage('editProfile');
  expect(screen.getByLabelText('Rider handle').props.editable).toBe(false);
  expect(screen.getByLabelText('Rider handle').props.accessibilityState.disabled).toBe(true);
  expect(screen.getByText(/You can change this again on/)).toBeTruthy();
});

// RNTL 14 exposes host nodes, not composite Pressable props. Capture the
// actual owner callback before rerender to simulate a queued stale press.
function capturedDevicePress(action: ReturnType<typeof screen.getByRole>): () => void {
  let fiber = action.unstable_fiber;
  while (fiber) {
    const handler = fiber.memoizedProps?.onPress;
    if (typeof handler === 'function') return handler;
    if (typeof fiber.return?.type === 'string') break;
    fiber = fiber.return;
  }
  throw new Error('Could not capture the device action');
}

function sessionPageTree() {
  return (
    <SafeAreaProvider initialMetrics={metrics}>
      <SettingsPageScreen route={{ key: 'devices', name: 'SettingsPage', params: { page: 'devices' } }} navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} />
    </SafeAreaProvider>
  );
}

test('signed-in devices shows loading before the first receipt and ignores stale account results', async () => {
  let resolveOld!: (result: { sessions: unknown[] }) => void;
  mockMapClient.getSessions.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  const view = await render(sessionPageTree());
  expect(screen.getByText('Loading signed-in devices…')).toBeTruthy();
  expect(screen.queryByText('No signed-in devices to show.')).toBeNull();
  mockRiderId = 'other-rider';
  const otherClient = {
    ...mockMapClient,
    getSessions: jest.fn(async () => ({ sessions: [{ id: 'new-current', deviceName: 'Other rider current device', current: true, lastSeenAt: '2026-12-31T12:00:00Z' }] })),
    revokeSession: jest.fn(async (_id: string) => undefined),
  };
  mockActiveMapClient = otherClient;
  await view.rerender(sessionPageTree());
  expect(await screen.findByText('Other rider current device')).toBeTruthy();
  await act(async () => { resolveOld({ sessions: [{ id: 'old-secret', deviceName: 'Old rider device', current: false, lastSeenAt: '2026-12-01T00:00:00Z' }] }); });
  expect(screen.queryByText('Old rider device')).toBeNull();
  expect(screen.getAllByTestId('signed-in-device-row')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /^Sign out Other rider/ })).toBeNull();
});

test('replaced client ignores stale sign-out callback/result and cannot revoke the new current session', async () => {
  mockMapClient.getSessions.mockResolvedValueOnce({ sessions: [{ id: 'same-id', deviceName: 'Previous token device', current: false, lastSeenAt: '2026-12-30T00:00:00Z' }] });
  let resolveRevoke!: () => void;
  mockMapClient.revokeSession.mockImplementationOnce(() => new Promise(resolve => { resolveRevoke = () => resolve(undefined); }));
  const view = await render(sessionPageTree());
  const oldAction = await screen.findByRole('button', { name: /^Sign out Previous token device/ });
  const stalePress = capturedDevicePress(oldAction);
  expect(typeof stalePress).toBe('function');
  await fireEvent.press(oldAction);
  expect(mockMapClient.revokeSession).toHaveBeenCalledWith('same-id');
  const otherClient = {
    ...mockMapClient,
    getSessions: jest.fn(async () => ({ sessions: [{ id: 'same-id', deviceName: 'New current token device', current: true, lastSeenAt: '2026-12-31T12:00:00Z' }] })),
    revokeSession: jest.fn(async (_id: string) => undefined),
  };
  mockActiveMapClient = otherClient;
  await view.rerender(sessionPageTree());
  expect(await screen.findByText('New current token device')).toBeTruthy();
  expect(screen.queryByText('Previous token device')).toBeNull();
  await act(async () => { stalePress(); resolveRevoke(); });
  expect(mockMapClient.revokeSession).toHaveBeenCalledTimes(1);
  expect(otherClient.revokeSession).not.toHaveBeenCalled();
  expect(screen.getByText('New current token device')).toBeTruthy();
  expect(screen.getByText('Current')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Sign out New current token/ })).toBeNull();
});

test('a stale device action rechecks its distinct ID against the refreshed non-current session list', async () => {
  mockMapClient.getSessions.mockResolvedValueOnce({ sessions: [{ id: 'same-id', deviceName: 'Session before refresh', current: false, lastSeenAt: '2026-12-30T00:00:00Z' }] });
  await render(sessionPageTree());
  const stalePress = capturedDevicePress(await screen.findByRole('button', { name: /^Sign out Session before refresh/ }));
  expect(typeof stalePress).toBe('function');
  mockMapClient.getSessions.mockResolvedValueOnce({ sessions: [{ id: 'same-id', deviceName: 'Session after refresh', current: true, lastSeenAt: '2026-12-31T00:00:00Z' }] });
  await tap('Refresh devices');
  expect(await screen.findByText('Session after refresh')).toBeTruthy();
  await act(async () => { stalePress(); });
  expect(mockMapClient.revokeSession).not.toHaveBeenCalled();
  expect(screen.getByText('Current')).toBeTruthy();
});
