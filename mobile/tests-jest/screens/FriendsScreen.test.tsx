import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { Alert, Linking, Platform } from 'react-native';
import { FriendsScreen } from '../../src/screens/FriendsScreen';

const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
const mockRefresh = jest.fn(async () => {});
const mockPresence = jest.fn();
const mockRemove = jest.fn(async (_riderId: string) => {});
const mockAccept = jest.fn(async (_id: string) => {});
const mockDecline = jest.fn(async (_id: string) => {});
const mockCancel = jest.fn(async (_id: string) => {});
const mockSend = jest.fn(async (_id: string) => {});
const mockCopy = jest.fn(async (_value: string) => true);
const mockBlock = jest.fn(async (_id: string) => {});
const mockReport = jest.fn(async (_id: string, _reason: string, _message: string) => {});
const mockSharing = jest.fn(async (_value: boolean) => true);
const mockShareId = jest.fn(async (_name: string, _id: string) => {});
const mockToggleLocation = jest.fn(async (sharing: boolean, setter: (value: boolean) => Promise<boolean>) => setter(!sharing));
const mockOpenSafety = jest.fn();
const friend = { riderId: 'rider_ivy', displayName: 'Ivy Lane', handle: '@ivy', avatarId: 'default' };
const other = { riderId: 'rider_jo', displayName: 'Jo Hill', handle: '@hill', avatarId: 'default' };
type Profile = typeof friend & { bio?: string; instagramUsername?: string; tiktokUsername?: string };
const fullProfile: Profile = { ...friend, displayName: 'Ivy', bio: 'Weekend rider', instagramUsername: 'ivy_ride', tiktokUsername: 'ivy-ride' };
const mockGetProfile = jest.fn(async (_riderId: string) => fullProfile);
const mockClient = { getPublicProfile: mockGetProfile, blockRider: mockBlock, reportRider: mockReport };
const mockModel = {
  friends: [friend, other], incomingRequests: [] as Array<{ id: string; fromRiderId: string }>,
  outgoingRequests: [] as Array<{ id: string; toRiderId: string }>, requestProfiles: {} as Record<string, typeof friend>,
  activityByRider: {} as Record<string, { online: boolean; lastSeenAt?: number }>,
  conversations: [] as Array<{ friend: typeof friend; unreadCount: number }>,
  friendProfileRevision: 0, loading: false, error: null as string | null,
  refresh: mockRefresh, setPresenceScreenVisible: mockPresence, remove: mockRemove,
  accept: mockAccept, decline: mockDecline, cancel: mockCancel, sendRequest: mockSend,
};
const mockRide = { roster: [] as string[], rideLocations: [] as Array<{ riderId: string; lat: number; lon: number; updatedAt: number }>,
  shareRideLocation: false, setRideLocationSharing: mockSharing };
let mockFromMenu = false;
jest.mock('../../src/friends/FriendsContext', () => ({ useFriends: () => mockModel }));
jest.mock('../../src/ride/RideBar', () => ({ RideBar: () => null }));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => mockRide }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ handle: '@fixture' }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: 'rider_fixture', client: mockClient }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: (...args: Parameters<typeof mockCopy>) => mockCopy(...args) }));
jest.mock('../../src/friends/profileActions', () => ({
  shareRiderId: (...args: Parameters<typeof mockShareId>) => mockShareId(...args),
  toggleRideLocationSharing: (...args: Parameters<typeof mockToggleLocation>) => mockToggleLocation(...args),
}));
jest.mock('../../src/safety/riderSafetyActions', () => ({ openRiderSafetyMenu: (...args: unknown[]) => mockOpenSafety(...args) }));
const mockNavigation = { navigate: mockNavigate, dispatch: mockDispatch };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: 'friends-key', params: { fromMenu: mockFromMenu } }),
  useFocusEffect: (callback: () => void) => jest.requireActual('react').useEffect(callback, [callback]),
  CommonActions: { setParams: (params: object) => ({ type: 'SET_PARAMS', payload: { params } }) },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));

let alert: jest.SpiedFunction<typeof Alert.alert>;
let openLink: jest.SpiedFunction<typeof Linking.openURL>;
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = async (text: string) => {
  const actions = alert.mock.calls.at(-1)?.[2];
  const selected = actions?.find((action) => action.text === text);
  expect(selected).toBeDefined();
  await act(async () => { selected?.onPress?.(); });
};
const openProfile = () => fireEvent.press(button(/Ivy Lane.*open rider profile/i));

beforeEach(() => {
  jest.clearAllMocks();
  mockGetProfile.mockReset().mockResolvedValue(fullProfile);
  mockCopy.mockReset().mockResolvedValue(true);
  mockSend.mockReset().mockResolvedValue(undefined);
  mockReport.mockReset().mockResolvedValue(undefined);
  mockBlock.mockReset().mockResolvedValue(undefined);
  mockRemove.mockReset().mockResolvedValue(undefined);
  Object.assign(mockModel, {
    friends: [friend, other], incomingRequests: [], outgoingRequests: [], requestProfiles: {},
    activityByRider: {}, conversations: [], friendProfileRevision: 0, loading: false, error: null,
  });
  Object.assign(mockRide, { roster: [], rideLocations: [], shareRideLocation: false });
  mockFromMenu = false;
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  openLink = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});
afterEach(() => { alert.mockRestore(); openLink.mockRestore(); });

test('finds a rider by exact visible identity, keeps presence current, and opens the chat from their profile', async () => {
  mockModel.activityByRider = {
    [friend.riderId]: { online: true },
    [other.riderId]: { online: false, lastSeenAt: Date.now() - 65 * 60 * 60 * 1000 },
  };
  mockModel.conversations = [{ friend, unreadCount: 101 }, { friend: other, unreadCount: 4 }];
  const view = await render(<FriendsScreen />);
  expect(mockPresence).toHaveBeenCalledWith(true);
  expect(screen.getByText('Online (1)')).toBeTruthy();
  expect(screen.getByText('Last seen 2d ago')).toBeTruthy();
  expect(screen.getByText('99+')).toBeTruthy();
  expect(screen.getByText('4')).toBeTruthy();
  const search = screen.getByLabelText('Search friends');
  await fireEvent.changeText(search, ' nobody ');
  expect(screen.getByText('No matching friends')).toBeTruthy();
  await fireEvent.changeText(search, '  @IVY ');
  expect(screen.queryByText('Jo Hill')).toBeNull();
  await openProfile();
  expect(await screen.findByText('Weekend rider')).toBeTruthy();
  expect(mockGetProfile).toHaveBeenCalledWith(friend.riderId);
  expect(screen.queryByRole('button', { name: 'Share location unavailable outside a shared group ride' })).toBeNull();
  expect(button('Rider location not shared')).toBeDisabled();
  await fireEvent.press(button('Message rider'));
  expect(mockNavigate).toHaveBeenCalledWith('FriendChat', {
    riderId: friend.riderId, displayName: friend.displayName, avatarId: friend.avatarId,
  });
  expect(screen.queryByLabelText('Close profile')).toBeNull();
  await view.unmount();
  expect(mockPresence).toHaveBeenLastCalledWith(false);
});

test('loads pending requests even without friends and acts on the correct incoming/outgoing request IDs', async () => {
  Object.assign(mockModel, {
    friends: [], incomingRequests: [{ id: 'request-1', fromRiderId: friend.riderId }, { id: 'request-2', fromRiderId: other.riderId }],
    outgoingRequests: [{ id: 'request-3', toRiderId: 'rider_pending' }],
    requestProfiles: { [friend.riderId]: friend },
  });
  await render(<FriendsScreen />);
  expect(screen.getByText('Requests (2)')).toBeTruthy();
  expect(screen.getByText('Sent (1)')).toBeTruthy();
  expect(screen.getByText('Pending request')).toBeTruthy();
  expect(screen.queryByText('No friends yet')).toBeNull();
  await fireEvent.press(button('Report or block Ivy Lane'));
  expect(mockOpenSafety).toHaveBeenCalledWith(mockClient, { riderId: friend.riderId, name: friend.displayName, source: 'an incoming friend request' }, expect.any(Function));
  mockOpenSafety.mock.calls[0]?.[2]();
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  await fireEvent.press(button('Accept request from Ivy Lane'));
  await fireEvent.press(button('Decline request from rider'));
  await fireEvent.press(button('Cancel request to rider'));
  expect(mockAccept).toHaveBeenCalledWith('request-1');
  expect(mockDecline).toHaveBeenCalledWith('request-2');
  expect(mockCancel).toHaveBeenCalledWith('request-3');
});

test('shows initial loading, retries a failed friends fetch, and returns to the menu entry point', async () => {
  mockFromMenu = true;
  mockModel.friends = [];
  mockModel.loading = true;
  const view = await render(<FriendsScreen />);
  expect(screen.getByLabelText('Loading friends')).toBeTruthy();
  mockModel.loading = false;
  mockModel.error = 'Couldn’t load friends';
  await view.rerender(<FriendsScreen />);
  expect(screen.getByText('Couldn’t load friends')).toBeTruthy();
  await fireEvent.press(button('Retry loading friends'));
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  await fireEvent.press(button('Back to menu'));
  expect(mockNavigate).toHaveBeenCalledWith('Tabs', { screen: 'Map', params: { segment: 'public', at: expect.any(Number) } });
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'SET_PARAMS', source: 'friends-key' }));
  expect(mockNavigate).toHaveBeenLastCalledWith('Menu');
});

test('handles profile refresh failure without retaining links that were previously shared', async () => {
  const view = await render(<FriendsScreen />);
  await openProfile();
  expect(await screen.findByText('@ivy_ride')).toBeTruthy();
  expect(screen.getByText('2 profiles shared with you')).toBeTruthy();
  await fireEvent.press(screen.getByText('@ivy_ride'));
  expect(openLink).toHaveBeenCalledWith('https://www.instagram.com/ivy_ride/');
  openLink.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(screen.getByText('@ivy-ride'));
  expect(openLink).toHaveBeenCalledWith('https://www.tiktok.com/@ivy-ride');
  expect(await screen.findByRole('alert')).toHaveTextContent('This profile link couldn’t be opened.');
  mockModel.friendProfileRevision++;
  mockGetProfile.mockRejectedValueOnce(new Error('offline'));
  await view.rerender(<FriendsScreen />);
  expect(await screen.findByText('Couldn’t refresh this profile.')).toBeTruthy();
  expect(screen.queryByText('@ivy_ride')).toBeNull();
  expect(screen.queryByText('@ivy-ride')).toBeNull();
  mockModel.friends = [other];
  await view.rerender(<FriendsScreen />);
  expect(screen.queryByLabelText('Close profile')).toBeNull();
});

test('Android uses recent ride-only location, respects expiry, and toggles the consent of the current group ride', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    mockRide.roster = ['rider_fixture', friend.riderId];
    mockRide.rideLocations = [{ riderId: friend.riderId, lat: 51.5, lon: -0.1, updatedAt: Date.now() - 25_000 }];
    const view = await render(<FriendsScreen />);
    expect(screen.getByText('In your group ride')).toBeTruthy();
    await openProfile();
    expect(screen.getByText('2 riders · riding together')).toBeTruthy();
    expect(button('Rider location not shared')).toBeDisabled();
    await fireEvent.press(button('Share your location with the group ride'));
    expect(mockSharing).toHaveBeenCalledWith(true);
    mockRide.shareRideLocation = true;
    mockRide.rideLocations[0]!.updatedAt = Date.now();
    await view.rerender(<FriendsScreen />);
    expect(screen.getByText('Shared in your current ride · updated recently')).toBeTruthy();
    await fireEvent.press(button('Stop sharing your location with the group ride'));
    expect(mockSharing).toHaveBeenLastCalledWith(false);
    await fireEvent.press(screen.getAllByRole('button', { name: 'View rider on map' })[0]!);
    expect(mockNavigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Map', params: {
      segment: 'public', at: expect.any(Number), lat: 51.5, lon: -0.1, label: 'Ivy Lane · live ride location',
    }});
  } finally {
    platform.restore();
  }
});

test('uses the safety menu and confirmation for rider-data actions; failures never imply a successful report or block', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    await render(<FriendsScreen />);
    await openProfile();
    const more = () => fireEvent.press(button('More rider actions'));
    await more();
    await dialog('Share Rider ID');
    expect(mockShareId).toHaveBeenCalledWith('Ivy', friend.riderId);
    await more();
    await dialog('Report rider');
    await dialog('Harassment');
    expect(mockReport).toHaveBeenCalledWith(friend.riderId, 'harassment', 'Reported from the friend profile');
    expect(alert).toHaveBeenLastCalledWith('Report received', expect.any(String));
    await more();
    await dialog('Report rider');
    mockReport.mockRejectedValueOnce(new Error('offline'));
    await dialog('Unsafe behaviour');
    expect(alert).toHaveBeenLastCalledWith('Couldn’t send report', expect.any(String));
    await more();
    await dialog('Report rider');
    await dialog('Spam or scam');
    expect(mockReport).toHaveBeenLastCalledWith(friend.riderId, 'spam', expect.any(String));
    await more();
    await dialog('Remove friend');
    expect(alert.mock.calls.at(-1)?.[0]).toBe('Remove friend?');
    expect(mockRemove).not.toHaveBeenCalled();
    mockRemove.mockRejectedValueOnce(new Error('offline'));
    await dialog('Remove');
    expect(alert).toHaveBeenLastCalledWith('Couldn’t remove friend', expect.any(String));
    mockBlock.mockRejectedValueOnce(new Error('offline'));
    await more();
    await dialog('Block rider');
    expect(alert).toHaveBeenLastCalledWith('Couldn’t block rider', expect.any(String));
    await more();
    await dialog('Block rider');
    expect(mockBlock).toHaveBeenLastCalledWith(friend.riderId);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('Close profile')).toBeNull();
  } finally {
    platform.restore();
  }
});

test('lets a rider recover after clipboard and request errors without retyping the target', async () => {
  await render(<FriendsScreen />);
  await fireEvent.press(button('Add Rider'));
  mockCopy.mockRejectedValueOnce(new Error('clipboard denied'));
  await fireEvent.press(button('Copy handle'));
  expect(await screen.findByText('Couldn’t copy your handle. The text can still be selected.')).toBeTruthy();
  expect(screen.getByTestId('friend-copy-handle-glow', { includeHiddenElements: true })).toHaveProp('pointerEvents', 'none');
  expect(screen.queryByTestId('friend-copy-rider-id-glow', { includeHiddenElements: true })).toBeNull();
  mockCopy.mockResolvedValueOnce(false);
  await fireEvent.press(button('Copy rider ID'));
  expect(await screen.findByText('Couldn’t copy your rider ID. The text can still be selected.')).toBeTruthy();
  await fireEvent.press(button('Copy rider ID'));
  expect(await screen.findByText('Copied your rider ID')).toBeTruthy();
  expect(screen.getByTestId('friend-copy-rider-id-glow', { includeHiddenElements: true })).toHaveProp('accessibilityElementsHidden', true);
  expect(screen.queryByTestId('friend-copy-handle-glow', { includeHiddenElements: true })).toBeNull();
  expect(mockCopy).toHaveBeenLastCalledWith('rider_fixture');
  const target = screen.getByLabelText('Friend handle or Rider ID');
  await fireEvent.changeText(target, '@retry');
  mockSend.mockRejectedValueOnce(new Error('Request could not be sent'));
  await fireEvent.press(button('Send friend request'));
  expect(await screen.findByText('Request could not be sent')).toBeTruthy();
  expect(screen.getByDisplayValue('@retry')).toBeTruthy();
  await fireEvent.press(button('Send friend request'));
  expect(await screen.findByText('Request sent')).toBeTruthy();
  expect(mockSend).toHaveBeenLastCalledWith('@retry');
  await fireEvent.press(button('Close Add Rider'));
  expect(screen.queryByLabelText('Friend handle or Rider ID')).toBeNull();
});

test('iPhone profile link and report feedback stays on the owning control without status alerts', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    await render(<FriendsScreen />);
    await openProfile();
    openLink.mockRejectedValueOnce(new Error('not supported'));
    const instagram = await screen.findByRole('link', { name: 'Instagram profile @ivy_ride' });
    await fireEvent.press(instagram);
    expect(await screen.findByRole('alert')).toHaveTextContent('This profile link couldn’t be opened.');
    expect(within(instagram).getByTestId('friend-profile-instagram-glow', { includeHiddenElements: true })).toHaveProp('pointerEvents', 'none');
    expect(screen.queryByTestId('friend-profile-tiktok-glow', { includeHiddenElements: true })).toBeNull();
    expect(alert).not.toHaveBeenCalled();
    await fireEvent.press(button('Dismiss profile message'));

    const more = button('More rider actions');
    await fireEvent.press(more);
    await dialog('Report rider');
    expect(alert).toHaveBeenLastCalledWith('Report rider', expect.any(String), expect.any(Array));
    await dialog('Harassment');
    expect(await screen.findByText(/Our team reviews reports/)).toBeTruthy();
    expect(within(more).getByTestId('friend-profile-report-glow', { includeHiddenElements: true })).toHaveProp('pointerEvents', 'none');
    expect(alert).toHaveBeenLastCalledWith('Report rider', expect.any(String), expect.any(Array));
    await fireEvent.press(more);
    await dialog('Report rider');
    mockReport.mockRejectedValueOnce(new Error('offline'));
    await dialog('Unsafe behaviour');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t send your report/);
    expect(screen.queryByText(/Our team reviews reports/)).toBeNull();
    expect(alert).toHaveBeenLastCalledWith('Report rider', expect.any(String), expect.any(Array));
  } finally {
    platform.restore();
  }
});

test('iPhone keeps requests visible and puts copy and share in the single Add Rider surface', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'ios');
  try {
    mockModel.incomingRequests = [{ id: 'pending', fromRiderId: other.riderId }];
    mockModel.requestProfiles = { [other.riderId]: other };
    mockRide.roster = ['rider_fixture', friend.riderId];
    mockRide.rideLocations = [{ riderId: friend.riderId, lat: 51.5, lon: -0.1, updatedAt: Date.now() }];
    await render(<FriendsScreen />);
    await fireEvent.changeText(screen.getByLabelText('Search friends'), 'Ivy');
    expect(screen.getByText('Requests (1)')).toBeTruthy();
    expect(screen.queryByLabelText('Friend handle or Rider ID')).toBeNull();
    await fireEvent.press(button('Add Rider'));
    expect(screen.getByLabelText('Friend handle or Rider ID')).toBeTruthy();
    await fireEvent.press(button('Copy rider ID'));
    await fireEvent.press(button('Share my Rider ID'));
    expect(mockCopy).toHaveBeenCalledWith('rider_fixture');
    expect(mockShareId).toHaveBeenCalledWith('Rider', 'rider_fixture');
    await fireEvent.press(button('Close Add Rider'));
    await openProfile();
    expect(screen.queryByRole('button', { name: 'Share your location with the group ride' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'View rider on map' })[0]).toBeEnabled();
  } finally {
    platform.restore();
  }
});
