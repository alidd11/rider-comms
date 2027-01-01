import * as React from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { ApiError } from '../../src/api/client';
import type { NavigationProvider } from '../../src/navigationPreference';
import * as Clipboard from 'expo-clipboard';
import { FriendChatScreen } from '../../src/screens/FriendChatScreen';

const mockClient = {
  getMessages: jest.fn(async () => ({
    messages: [{ id: 'msg', fromRiderId: 'friend', toRiderId: 'self', text: 'See you there', createdAt: 1 }],
    nextCursor: null as string | null, peerReadThroughMessageId: null as string | null,
  })),
  getHideouts: jest.fn(async () => ({ hideouts: [
    { id: 'good', name: 'Cafe', createdBy: 'friend', participantIds: ['self'], lat: 51.51, lon: -0.1 },
    { id: 'bad', name: 'Old stop', createdBy: 'friend', participantIds: ['self'], lat: 91, lon: -0.1 },
  ] })),
  sendTyping: jest.fn(async (_rider: string) => undefined),
  sendMessage: jest.fn(async (_rider: string, text: string, clientId: string) => ({ id: clientId + '-server', fromRiderId: 'self', toRiderId: 'friend', text, createdAt: Date.now() })),
  deleteMessage: jest.fn(async (_id: string) => undefined),
  deleteHideout: jest.fn(async (_id: string) => undefined),
  createHideout: jest.fn(async (name: string, lat: number, lon: number, participantIds: string[]) => ({ id: 'new', name, lat, lon, participantIds, createdBy: 'self' })),
  markMessagesRead: jest.fn(async () => undefined),
  reportRider: jest.fn(async () => undefined),
  blockRider: jest.fn(async () => undefined),
};
const mockFriends = {
  refresh: jest.fn(async () => undefined), refreshMessages: jest.fn(async () => undefined),
  socialRevision: 0, typingAtByRider: {} as Record<string, number>,
};
const mockNavigation = { navigate: jest.fn(), goBack: jest.fn() };
let mockProvider: NavigationProvider = 'apple_maps';

jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: 'self', client: mockClient }) }));
jest.mock('../../src/friends/FriendsContext', () => ({ useFriends: () => mockFriends }));
jest.mock('../../src/settings/SettingsContext', () => ({ useSettings: () => ({ navigationProvider: mockProvider }) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: React.EffectCallback) => jest.requireActual<typeof React>('react').useEffect(effect, [effect]),
}));
jest.mock('react-native-maps', () => {
  const ReactActual = jest.requireActual<typeof React>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => ReactActual.createElement(View, { ...props, testID: 'meeting-point-map' }),
    Marker: () => null,
  };
});

const props = {
  route: { params: { riderId: 'friend', displayName: 'Jamie', avatarId: null } }, navigation: mockNavigation,
} as unknown as React.ComponentProps<typeof FriendChatScreen>;

beforeEach(() => {
  jest.clearAllMocks();
  mockProvider = 'apple_maps';
  mockFriends.socialRevision = 0;
  mockFriends.typingAtByRider = {};
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  jest.spyOn(Linking, 'canOpenURL').mockResolvedValue(true);
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('unsupported'));
  jest.spyOn(Clipboard, 'setStringAsync').mockResolvedValue(false);
});
afterEach(() => jest.restoreAllMocks());

async function choose(title: string, name: string) {
  const choice = jest.mocked(Alert.alert).mock.calls.slice().reverse().find(([heading]) => heading === title)?.[2]?.find(({ text }) => text === name);
  expect(choice?.onPress).toBeDefined();
  await act(async () => { choice?.onPress?.(); });
}

test('iOS shared meeting-point failures use one inline banner and only the affected link glows', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await render(<FriendChatScreen {...props} />);
  const cafe = await screen.findByRole('link', { name: 'Open directions to Cafe' });
  const oldStop = await screen.findByRole('link', { name: 'Open directions to Old stop' });
  await fireEvent.press(oldStop);
  expect(await screen.findByRole('alert')).toHaveTextContent(/shared location can’t be opened/);
  const hidden = { includeHiddenElements: true };
  expect(within(oldStop).getByTestId('chat-directions-glow', hidden)).toBeTruthy();
  expect(Linking.openURL).not.toHaveBeenCalled();
  await fireEvent.press(cafe);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t open Apple Maps/);
  expect(screen.getAllByTestId('chat-directions-glow', hidden)).toHaveLength(1);
  expect(within(cafe).getByTestId('chat-directions-glow', hidden)).toBeTruthy();
  expect(Alert.alert).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: 'Dismiss chat message' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByTestId('chat-directions-glow', hidden)).toBeNull();
});

test('iOS message and safety choices stay native but their results use shared banners', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  await render(<FriendChatScreen {...props} />);
  await fireEvent(await screen.findByText('See you there'), 'longPress');
  await choose('Message', 'Copy');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t copy the message/);
  const safety = screen.getByRole('button', { name: 'Report or block rider' });
  await fireEvent.press(safety);
  await choose('Safety options', 'Report harassment');
  expect(await screen.findByText(/Report received/)).toBeTruthy();
  expect(mockClient.reportRider).toHaveBeenCalledWith('friend', 'harassment', expect.any(String));
  mockClient.reportRider.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(safety);
  await choose('Safety options', 'Report harassment');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t send report/);
  mockClient.blockRider.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(safety);
  await choose('Safety options', 'Block rider');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn’t block rider/);
  expect(mockNavigation.goBack).not.toHaveBeenCalled();
  expect(jest.mocked(Alert.alert).mock.calls.map(([heading]) => heading)).toEqual([
    'Message', 'Safety options', 'Safety options', 'Safety options',
  ]);
});

test('Android still uses its existing native meeting point alert', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  await render(<FriendChatScreen {...props} />);
  await fireEvent.press(await screen.findByRole('link', { name: 'Open directions to Old stop' }));
  expect(Alert.alert).toHaveBeenCalledWith('Location unavailable', 'That shared location can’t be opened.');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a late directions failure does not replace a newer chat action result', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  let failDirections!: (error: Error) => void;
  jest.mocked(Linking.openURL).mockImplementationOnce(() => new Promise((_, reject) => { failDirections = reject; }));
  await render(<FriendChatScreen {...props} />);
  await fireEvent.press(await screen.findByRole('link', { name: 'Open directions to Cafe' }));
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  await fireEvent.press(await screen.findByRole('link', { name: 'Open directions to Old stop' }));
  await act(async () => failDirections(new Error('unsupported')));
  expect(await screen.findByRole('alert')).toHaveTextContent(/shared location can’t be opened/);
  expect(screen.queryByText(/Couldn’t open Apple Maps/)).toBeNull();
});

async function openThread() {
  const view = await render(<FriendChatScreen {...props} />);
  await screen.findByText('See you there');
  return view;
}

const messageFromMe = { id: 'mine', fromRiderId: 'self', toRiderId: 'friend', text: 'Meet at six', createdAt: 2 };
const peerMessage = { id: 'msg', fromRiderId: 'friend', toRiderId: 'self', text: 'See you there', createdAt: 1 };

test('optimistic message retries reuse the same client ID until acknowledged', async () => {
  await openThread();
  mockClient.sendMessage.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline again'));
  await fireEvent.changeText(screen.getByLabelText('Message Jamie'), '  See you at six  ');
  expect(mockClient.sendTyping).toHaveBeenCalledWith('friend');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  const retry = () => within(screen.getByText('See you at six').parent!.parent!.parent!).getByRole('button');
  await fireEvent.press(retry());
  await fireEvent.press(retry());
  const [, , localId] = mockClient.sendMessage.mock.calls[0]!;
  expect(mockClient.sendMessage.mock.calls).toEqual(Array.from({ length: 3 }, () => ['friend', 'See you at six', localId]));
  expect(screen.getByText('See you at six')).toBeTruthy();
  expect(screen.getByLabelText('Message Jamie').props.value).toBe('');
  await fireEvent.changeText(screen.getByLabelText('Message Jamie'), 'Another message');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  expect(mockClient.sendMessage).toHaveBeenLastCalledWith('friend', 'Another message', expect.any(String));
});

test('retries initial refresh and reports a meeting-point refresh failure', async () => {
  mockClient.getMessages.mockRejectedValueOnce(new Error('offline'));
  await render(<FriendChatScreen {...props} />);
  expect(await screen.findByText(/Couldn’t refresh messages/)).toBeTruthy();
  mockClient.getMessages.mockResolvedValueOnce({ messages: [peerMessage], nextCursor: 'older', peerReadThroughMessageId: null });
  mockClient.getHideouts.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(screen.getByRole('button', { name: 'Retry loading conversation' }));
  expect(await screen.findByText(/Couldn’t refresh meeting points/)).toBeTruthy();
  expect(screen.getByText('See you there')).toBeTruthy();
});

test('retries older messages and merges them without dropping the newest message', async () => {
  mockClient.getMessages.mockResolvedValueOnce({ messages: [peerMessage], nextCursor: 'older', peerReadThroughMessageId: null });
  await render(<FriendChatScreen {...props} />);
  const older = () => screen.getByRole('button', { name: 'Load older messages' });
  mockClient.getMessages.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(older());
  expect(await screen.findByText(/Couldn’t load older messages/)).toBeTruthy();
  mockClient.getMessages.mockResolvedValueOnce({ messages: [messageFromMe], nextCursor: 'last', peerReadThroughMessageId: 'mine' });
  await fireEvent.press(older());
  expect(await screen.findByText('Meet at six')).toBeTruthy();
  expect(screen.getByText('See you there')).toBeTruthy();
  const messages = screen.getByTestId('friend-chat-thread');
  await fireEvent(messages, 'contentSizeChange', 10, 100);
  await fireEvent(messages, 'contentSizeChange', 10, 110);
});

test('a lost conversation disables sending, can refresh, and stays clear on another access loss', async () => {
  mockClient.getMessages.mockResolvedValueOnce({ messages: [peerMessage], nextCursor: 'older', peerReadThroughMessageId: null });
  await render(<FriendChatScreen {...props} />);
  const older = () => screen.getByRole('button', { name: 'Load older messages' });
  mockClient.getMessages.mockResolvedValueOnce({ messages: [messageFromMe], nextCursor: 'last', peerReadThroughMessageId: 'mine' });
  await fireEvent.press(older());
  const messages = screen.getByTestId('friend-chat-thread');
  mockClient.getMessages.mockRejectedValueOnce(new ApiError(403, {}));
  await fireEvent.press(older());
  expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Send message' }).props.accessibilityState.disabled).toBe(true);
  expect(screen.queryByText('Meet at six')).toBeNull();
  expect(screen.queryByText('See you there')).toBeNull();
  mockClient.getMessages.mockResolvedValueOnce({ messages: [peerMessage], nextCursor: null, peerReadThroughMessageId: null });
  await fireEvent(messages, 'refresh');
  expect(screen.queryByText('Meet at six')).toBeNull();
  expect(screen.getByText('See you there')).toBeTruthy();
  mockClient.getMessages.mockRejectedValueOnce(new ApiError(403, {}));
  await fireEvent(messages, 'refresh');
  expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
});

test('own message can be copied or deleted and choosing block only leaves after success', async () => {
  mockClient.getMessages.mockResolvedValueOnce({ messages: [peerMessage, messageFromMe], nextCursor: null, peerReadThroughMessageId: null });
  await openThread();
  jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(true);
  await fireEvent(screen.getByText('Meet at six'), 'longPress');
  await choose('Message', 'Copy');
  expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Meet at six');
  expect(screen.queryByRole('alert')).toBeNull();
  mockClient.deleteMessage.mockRejectedValueOnce(new Error('offline'));
  await fireEvent(screen.getByText('Meet at six'), 'longPress');
  await choose('Message', 'Delete');
  expect(await screen.findByText(/Couldn’t delete the message/)).toBeTruthy();
  expect(screen.getByText('Meet at six')).toBeTruthy();
  await fireEvent(screen.getByText('Meet at six'), 'longPress');
  await choose('Message', 'Delete');
  expect(mockClient.deleteMessage).toHaveBeenCalledWith('mine');
  expect(screen.queryByText('Meet at six')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Report or block rider' }));
  await choose('Safety options', 'Report unsafe behaviour');
  expect(mockClient.reportRider).toHaveBeenCalledWith('friend', 'unsafe', expect.any(String));
  await fireEvent.press(screen.getByRole('button', { name: 'Report or block rider' }));
  await choose('Safety options', 'Block rider');
  await waitFor(() => expect(mockNavigation.goBack).toHaveBeenCalledTimes(1));
  expect(mockFriends.refresh).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Back to friends' }));
  expect(mockNavigation.goBack).toHaveBeenCalledTimes(2);
});

test('sharing a meeting point can be dismissed, opened on the in-app map and deleted', async () => {
  mockProvider = 'in_app';
  await openThread();
  await fireEvent.press(await screen.findByRole('link', { name: 'Open directions to Cafe' }));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Map', params: expect.objectContaining({ label: 'Cafe', lat: 51.51 }) });
  const share = screen.getByRole('button', { name: 'Share a meeting point' });
  await fireEvent.press(share);
  await fireEvent.press(screen.getByRole('button', { name: 'Close meeting point planner' }));
  await fireEvent.press(share);
  await fireEvent.changeText(screen.getByPlaceholderText(/Name/), 'New meetup');
  await fireEvent(screen.getByTestId('meeting-point-map'), 'press', { nativeEvent: { coordinate: { latitude: 52.1, longitude: -1.2 } } });
  await fireEvent.press(screen.getByRole('button', { name: /share meeting point/i }));
  expect(mockClient.createHideout).toHaveBeenCalledWith('New meetup', 52.1, -1.2, ['friend']);
  const remove = await screen.findByRole('button', { name: 'Delete meeting point New meetup' });
  mockClient.deleteHideout.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.press(remove);
  expect(await screen.findByText(/Couldn’t delete that meeting point/)).toBeTruthy();
  await fireEvent.press(remove);
  expect(screen.queryByText('New meetup')).toBeNull();
});

test('a new social revision refreshes the visible conversation', async () => {
  const view = await openThread();
  mockFriends.socialRevision = 1;
  await view.rerender(<FriendChatScreen {...props} />);
  expect(mockClient.getMessages).toHaveBeenCalledTimes(2);
});

function deferThreadPage() {
  type Page = Awaited<ReturnType<typeof mockClient.getMessages>>;
  let finish!: (page: Page) => void;
  mockClient.getMessages.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  return (messages: Page['messages'], nextCursor: string | null = null) => {
    finish({ messages, nextCursor, peerReadThroughMessageId: null });
  };
}

test('a thread refresh started before acknowledgement cannot erase a sent bubble', async () => {
  const view = await openThread();
  const finishOld = deferThreadPage();
  mockFriends.socialRevision = 1;
  await view.rerender(<FriendChatScreen {...props} />);
  await fireEvent.changeText(screen.getByLabelText('Message Jamie'), 'Still here');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  expect(mockClient.sendMessage).toHaveBeenCalledTimes(1);
  await act(async () => { finishOld([peerMessage]); });
  expect(screen.getAllByText('Still here')).toHaveLength(1);
});

test('access loss clears optimistic content and a late acknowledgement cannot revive it', async () => {
  const view = await openThread();
  let finish!: (value: Awaited<ReturnType<typeof mockClient.sendMessage>>) => void;
  mockClient.sendMessage.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await fireEvent.changeText(screen.getByLabelText('Message Jamie'), 'Private pending');
  // RNTL fireEvent awaits the async handler, so keep its promise pending
  // until the simulated network acknowledgement is deliberately released.
  const pendingPress = fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  await waitFor(() => expect(mockClient.sendMessage).toHaveBeenCalledTimes(1));
  expect(screen.getByText('Private pending')).toBeTruthy();
  mockClient.getMessages.mockRejectedValueOnce(new ApiError(403, {}));
  mockFriends.socialRevision = 1;
  await view.rerender(<FriendChatScreen {...props} />);
  expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
  expect(screen.queryByText('Private pending')).toBeNull();
  await act(async () => finish({ ...messageFromMe, text: 'Private pending' }));
  await pendingPress;
  expect(screen.queryByText('Private pending')).toBeNull();
  expect(screen.queryByText('See you there')).toBeNull();
});

test('thread refresh and pagination from before delete cannot restore the deleted bubble', async () => {
  mockClient.getMessages.mockResolvedValueOnce({ messages: [peerMessage, messageFromMe], nextCursor: 'older', peerReadThroughMessageId: null });
  const view = await openThread();
  const finishHead = deferThreadPage();
  mockFriends.socialRevision = 1;
  await view.rerender(<FriendChatScreen {...props} />);
  const finishOlder = deferThreadPage();
  await fireEvent.press(screen.getByRole('button', { name: 'Load older messages' }));
  await fireEvent(screen.getByText('Meet at six'), 'longPress');
  await choose('Message', 'Delete');
  expect(screen.queryByText('Meet at six')).toBeNull();
  await act(async () => { finishOlder([messageFromMe]); finishHead([peerMessage, messageFromMe]); });
  expect(screen.queryByText('Meet at six')).toBeNull();
  expect(screen.getByRole('button', { name: 'Load older messages' })).toBeEnabled();
});

test('switching chats drops deferred results from the previous thread', async () => {
  const view = await openThread();
  const finishOld = deferThreadPage();
  mockFriends.socialRevision = 1;
  await view.rerender(<FriendChatScreen {...props} />);
  mockClient.getMessages.mockResolvedValue({
    messages: [{ ...peerMessage, id: 'other-message', fromRiderId: 'other', text: 'New thread' }],
    nextCursor: null, peerReadThroughMessageId: null,
  });
  try {
    await view.rerender(<FriendChatScreen {...props} route={{ ...props.route,
      params: { ...props.route.params, riderId: 'other', displayName: 'Alex' } }} />);
    expect(await screen.findByText('New thread')).toBeTruthy();
    await act(async () => { finishOld([peerMessage]); });
    expect(screen.queryByText('See you there')).toBeNull();
    expect(mockClient.markMessagesRead).toHaveBeenLastCalledWith('other');
  } finally {
    mockClient.getMessages.mockResolvedValue({ messages: [peerMessage], nextCursor: null, peerReadThroughMessageId: null });
  }
});

test('a rejected send immediately clears private content and disables the old clipboard action', async () => {
  await openThread();
  await fireEvent(screen.getByText('See you there'), 'longPress');
  const copy = jest.mocked(Alert.alert).mock.calls.slice().reverse().find(([heading]) => heading === 'Message')?.[2]?.find(({ text }) => text === 'Copy');
  expect(copy?.onPress).toBeDefined();
  mockClient.sendMessage.mockRejectedValueOnce(new ApiError(403, {}));
  await fireEvent.changeText(screen.getByLabelText('Message Jamie'), 'private draft');
  await fireEvent.press(screen.getByRole('button', { name: 'Send message' }));
  expect(await screen.findByText('This conversation is no longer available.')).toBeTruthy();
  expect(screen.queryByText('See you there')).toBeNull();
  expect(screen.queryByText('private draft')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Open directions to Cafe' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Share a meeting point' }).props.accessibilityState.disabled).toBe(true);
  await act(async () => copy?.onPress?.());
  expect(Clipboard.setStringAsync).not.toHaveBeenCalled();
});


test('a peer typing indicator expires without another network event', async () => {
  jest.useFakeTimers();
  try {
    mockFriends.typingAtByRider = { friend: Date.now() };
    const view = await render(<FriendChatScreen {...props} />);
    expect(screen.getByText('Jamie is typing…')).toBeTruthy();
    await act(async () => { await jest.advanceTimersByTimeAsync(30_000); });
    expect(screen.queryByText('Jamie is typing…')).toBeNull();
    await view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test('a forbidden read receipt locks the conversation instead of continuing to display it', async () => {
  mockClient.markMessagesRead.mockRejectedValueOnce(new ApiError(403, {}));
  await render(<FriendChatScreen {...props} />);
  await waitFor(() => expect(screen.queryByText('See you there')).toBeNull());
  expect(mockClient.markMessagesRead).toHaveBeenCalledWith('friend');
  expect(screen.queryByText('See you there')).toBeNull();
});
