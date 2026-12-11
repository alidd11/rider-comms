import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { FriendsScreen } from '../../src/screens/FriendsScreen';

const mockSendRequest = jest.fn(async (_target: string) => undefined);
const mockRefresh = jest.fn();
const mockPresence = jest.fn();
const mockNavigation = { navigate: jest.fn(), dispatch: jest.fn() };
const mockRide = { roster: [], rideLocations: [], shareRideLocation: false, setRideLocationSharing: jest.fn() };

jest.mock('../../src/friends/FriendsContext', () => ({
  useFriends: () => ({
    friends: [], incomingRequests: [], outgoingRequests: [], requestProfiles: {}, activityByRider: {},
    conversations: [], friendProfileRevision: 0, loading: false, refresh: mockRefresh,
    setPresenceScreenVisible: mockPresence, sendRequest: mockSendRequest,
  }),
}));
jest.mock('../../src/ride/RideBar', () => ({ RideBar: () => null }));
jest.mock('../../src/ride/RideContext', () => ({ useRide: () => mockRide }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ handle: '@me' }) }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: 'rider_fixture' }) }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ key: 'friends' }),
  useFocusEffect: (callback: () => void) => jest.requireActual('react').useEffect(callback, [callback]),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34 }) }));

beforeEach(() => mockSendRequest.mockClear());

test.each([
  [' @rider_parked ', '@rider_parked'],
  [' @@rider_parked ', '@rider_parked'],
  [' rider_fixture ', 'rider_fixture'],
  [' alirides ', '@alirides'],
])('the Add Friend field sends %s to the intended target', async (text, target) => {
  await render(<FriendsScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Add friend' }));
  await fireEvent.changeText(screen.getByLabelText('Friend handle or Rider ID'), text);
  await fireEvent.press(screen.getByRole('button', { name: 'Send friend request' }));
  expect(mockSendRequest).toHaveBeenCalledTimes(1);
  expect(mockSendRequest).toHaveBeenCalledWith(target);
  expect(await screen.findByText('Request sent')).toBeTruthy();
});

test('Friends keeps Back, search and Add reachable outside the scrolling list', async () => {
  await render(<FriendsScreen />);
  const list = within(screen.getByTestId('friends-list-scroll'));
  expect(screen.getByRole('header', { name: 'Friends' })).toBeTruthy();
  expect(screen.getByLabelText('Search friends')).toBeTruthy();
  expect(list.queryByRole('button', { name: 'Back to map' })).toBeNull();
  expect(list.queryByLabelText('Search friends')).toBeNull();
  expect(list.queryByRole('button', { name: 'Add friend' })).toBeNull();
});
