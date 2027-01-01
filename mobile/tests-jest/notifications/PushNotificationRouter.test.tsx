import * as React from 'react';
import { act, render } from '@testing-library/react-native';
import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';
import { PushNotificationRouter } from '../../src/notifications/PushNotificationRouter';

const mockSyncPush = jest.fn(async () => undefined);
jest.mock('../../src/notifications/pushNotifications', () => ({
  ...jest.requireActual('../../src/notifications/pushNotifications'),
  syncPush: (...args: unknown[]) => mockSyncPush(...(args as [])),
}));
const mockClient = {
  sendMessage: jest.fn(async () => ({})),
  acceptFriendRequest: jest.fn(async () => ({})),
  declineFriendRequest: jest.fn(async () => ({})),
};
const mockRefresh = jest.fn(async () => undefined);
const mockRefreshMessages = jest.fn(async () => undefined);
let mockRiderId = 'me';
let mockFriends = [{ riderId: 'sam', displayName: 'Sam', avatarId: 'ember' }];
let mockLoading = false;
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ client: mockClient, riderId: mockRiderId }) }));
jest.mock('../../src/friends/FriendsContext', () => ({
  useFriends: () => ({ friends: mockFriends, loading: mockLoading, error: null, refresh: mockRefresh, refreshMessages: mockRefreshMessages }),
}));

const mocked = Notifications as jest.Mocked<typeof Notifications>;

function fakeNavigation(ready = true) {
  return { isReady: jest.fn(() => ready), navigate: jest.fn() };
}

let notificationIndex = 0;
function tapResponse(route: unknown) {
  return { actionIdentifier: 'expo.modules.notifications.actions.DEFAULT', notification: { request: { identifier: `n-${++notificationIndex}`, content: { data: { route, recipientRiderId: 'me' } } } } } as never;
}

function actionResponse(actionIdentifier: string, data: Record<string, string>, userText?: string, recipientRiderId: string | null = 'me') {
  return { actionIdentifier, userText, notification: { request: { identifier: `n-${++notificationIndex}`, content: { data: { ...data, ...(recipientRiderId === null ? {} : { recipientRiderId }) } } } } } as never;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRiderId = 'me';
  mockFriends = [{ riderId: 'sam', displayName: 'Sam', avatarId: 'ember' }];
  mockLoading = false;
  mocked.getLastNotificationResponseAsync.mockResolvedValue(null);
});

test('a tapped message opens that chat; a friend request opens Friends', async () => {
  let onTap: ((response: never) => void) | undefined;
  const remove = jest.fn();
  mocked.addNotificationResponseReceivedListener.mockImplementation((listener) => {
    onTap = listener as never;
    return { remove } as never;
  });
  const navigation = fakeNavigation();
  const view = await render(<PushNotificationRouter navigationRef={navigation as never} />);
  expect(mockSyncPush).toHaveBeenCalledWith(mockClient, 'me');

  await act(async () => { onTap?.(tapResponse('#chat:sam')); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('FriendChat', { riderId: 'sam', displayName: 'Sam', avatarId: 'ember' });

  await act(async () => { onTap?.(tapResponse('#friends')); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Friends' });

  // A regroup point from the ride's host opens the map.
  await act(async () => { onTap?.(tapResponse('#map')); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Map' });

  // Staff can explicitly target Settings, not just Map and Friends.
  await act(async () => { onTap?.(tapResponse('#settings')); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('Settings');

  // A chat with someone no longer a friend falls back to Friends.
  await act(async () => { onTap?.(tapResponse('#chat:gone')); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Friends' });

  // Anything else is ignored.
  navigation.navigate.mockClear();
  await act(async () => { onTap?.(tapResponse('https://example.com')); });
  expect(navigation.navigate).not.toHaveBeenCalled();

  await view.unmount();
  expect(remove).toHaveBeenCalled();
});

test('the tap that launched the app is opened once navigation is ready, then cleared', async () => {
  mocked.getLastNotificationResponseAsync.mockResolvedValue(tapResponse('#chat:sam'));
  mocked.addNotificationResponseReceivedListener.mockReturnValue({ remove: jest.fn() } as never);
  const navigation = fakeNavigation();
  await render(<PushNotificationRouter navigationRef={navigation as never} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(navigation.navigate).toHaveBeenCalledWith('FriendChat', { riderId: 'sam', displayName: 'Sam', avatarId: 'ember' });
  expect(mocked.clearLastNotificationResponseAsync).toHaveBeenCalled();
});

test('nothing opens until navigation is ready', async () => {
  let onTap: ((response: never) => void) | undefined;
  mocked.addNotificationResponseReceivedListener.mockImplementation((listener) => {
    onTap = listener as never;
    return { remove: jest.fn() } as never;
  });
  const navigation = fakeNavigation(false);
  await render(<PushNotificationRouter navigationRef={navigation as never} />);
  await act(async () => { onTap?.(tapResponse('#friends')); });
  expect(navigation.navigate).not.toHaveBeenCalled();
});

test('a launching tap waits for navigation to become ready', async () => {
  jest.useFakeTimers();
  try {
    mocked.getLastNotificationResponseAsync.mockResolvedValue(tapResponse('#friends'));
    mocked.addNotificationResponseReceivedListener.mockReturnValue({ remove: jest.fn() } as never);
    let ready = false;
    const navigation = { isReady: jest.fn(() => ready), navigate: jest.fn() };
    await render(<PushNotificationRouter navigationRef={navigation as never} />);
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(navigation.navigate).not.toHaveBeenCalled();
    ready = true;
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(navigation.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Friends' });
  } finally {
    jest.useRealTimers();
  }
});

test('Reply, Accept and Decline on a notification act without opening the app', async () => {
  let onTap: ((response: never) => void) | undefined;
  mocked.addNotificationResponseReceivedListener.mockImplementation((listener) => {
    onTap = listener as never;
    return { remove: jest.fn() } as never;
  });
  const navigation = fakeNavigation();
  await render(<PushNotificationRouter navigationRef={navigation as never} />);

  const reply = actionResponse('reply', { route: '#chat:sam' }, ' On my way ');
  const replyId = (reply as Notifications.NotificationResponse).notification.request.identifier;
  await act(async () => { onTap?.(reply); });
  expect(mockClient.sendMessage).toHaveBeenCalledWith('sam', 'On my way', `reply-${replyId}`);
  expect(mockRefreshMessages).toHaveBeenCalled();
  expect(mocked.dismissNotificationAsync).toHaveBeenCalledWith(replyId);

  await act(async () => { onTap?.(actionResponse('accept', { route: '#friends', requestId: 'req-1' })); });
  expect(mockClient.acceptFriendRequest).toHaveBeenCalledWith('req-1');
  await act(async () => { onTap?.(actionResponse('decline', { route: '#friends', requestId: 'req-2' })); });
  expect(mockClient.declineFriendRequest).toHaveBeenCalledWith('req-2');
  expect(mockRefresh).toHaveBeenCalledTimes(2);
  expect(navigation.navigate).not.toHaveBeenCalled();

  // If the action fails, it opens what it was about instead.
  mockClient.acceptFriendRequest.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { onTap?.(actionResponse('accept', { route: '#friends', requestId: 'req-3' })); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('Tabs', { screen: 'Friends' });

  // An empty reply is a plain open.
  await act(async () => { onTap?.(actionResponse('reply', { route: '#chat:sam' }, '  ')); });
  expect(navigation.navigate).toHaveBeenLastCalledWith('FriendChat', { riderId: 'sam', displayName: 'Sam', avatarId: 'ember' });
});

test('a button pressed while the app was closed is acted on at launch', async () => {
  mocked.getLastNotificationResponseAsync.mockResolvedValue(actionResponse('accept', { route: '#friends', requestId: 'req-9' }));
  mocked.addNotificationResponseReceivedListener.mockReturnValue({ remove: jest.fn() } as never);
  const navigation = fakeNavigation();
  await render(<PushNotificationRouter navigationRef={navigation as never} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(mockClient.acceptFriendRequest).toHaveBeenCalledWith('req-9');
  expect(navigation.navigate).not.toHaveBeenCalled();
});

test('duplicate cold and listener taps wait beyond five seconds for navigation and friend hydration', async () => {
  jest.useFakeTimers();
  try {
    const response = tapResponse('#chat:sam');
    mockFriends = [];
    mockLoading = true;
    mocked.getLastNotificationResponseAsync.mockResolvedValue(response);
    let tap: ((response: never) => void) | undefined;
    mocked.addNotificationResponseReceivedListener.mockImplementation((listener) => {
      tap = listener as never;
      return { remove: jest.fn() } as never;
    });
    const navigation = fakeNavigation(false);
    const renderRouter = () => <PushNotificationRouter navigationRef={navigation as never} />;
    const view = await render(renderRouter());
    await act(async () => { tap?.(response); await jest.advanceTimersByTimeAsync(6000); });
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(mocked.clearLastNotificationResponseAsync).not.toHaveBeenCalled();
    navigation.isReady.mockReturnValue(true);
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(navigation.navigate).not.toHaveBeenCalled();
    mockFriends = [{ riderId: 'sam', displayName: 'Sam', avatarId: 'ember' }];
    mockLoading = false;
    await view.rerender(renderRouter());
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
    expect(navigation.navigate).toHaveBeenCalledWith('FriendChat', { riderId: 'sam', displayName: 'Sam', avatarId: 'ember' });
    expect(mocked.clearLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('a queued tap does not open or mark the old response consumed after switching accounts', async () => {
  jest.useFakeTimers();
  try {
    const response = tapResponse('#chat:sam');
    mocked.getLastNotificationResponseAsync.mockResolvedValue(response);
    const navigation = fakeNavigation(false);
    const renderRouter = () => <PushNotificationRouter navigationRef={navigation as never} />;
    const view = await render(renderRouter());
    await act(async () => { await jest.advanceTimersByTimeAsync(200); });
    mockRiderId = 'new-rider';
    await view.rerender(renderRouter());
    navigation.isReady.mockReturnValue(true);
    await act(async () => { await jest.advanceTimersByTimeAsync(400); });
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(mocked.clearLastNotificationResponseAsync).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('a notification retained from the previous account cannot open a chat or send a reply', async () => {
  mockRiderId = 'new-rider';
  mocked.getLastNotificationResponseAsync.mockResolvedValue(actionResponse('reply', { route: '#chat:sam' }, 'On my way'));
  let onTap: ((response: never) => void) | undefined;
  mocked.addNotificationResponseReceivedListener.mockImplementation((listener) => {
    onTap = listener as never;
    return { remove: jest.fn() } as never;
  });
  const navigation = fakeNavigation();
  await render(<PushNotificationRouter navigationRef={navigation as never} />);
  await act(async () => { onTap?.(tapResponse('#chat:sam')); });
  expect(mockClient.sendMessage).not.toHaveBeenCalled();
  expect(navigation.navigate).not.toHaveBeenCalled();
});

test('old notifications without a recipient do not route or take action', async () => {
  mocked.getLastNotificationResponseAsync.mockResolvedValue(actionResponse('accept', { route: '#friends', requestId: 'req-9' }, undefined, null));
  mocked.addNotificationResponseReceivedListener.mockReturnValue({ remove: jest.fn() } as never);
  const navigation = fakeNavigation();
  await render(<PushNotificationRouter navigationRef={navigation as never} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(mockClient.acceptFriendRequest).not.toHaveBeenCalled();
  expect(navigation.navigate).not.toHaveBeenCalled();
});

test('recovers push registration after an offline launch without retrying after success', async () => {
  let change: ((state: 'active' | 'background') => void) | undefined;
  const remove = jest.fn();
  const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
    change = handler;
    return { remove };
  });
  try {
    mockSyncPush.mockRejectedValueOnce(new Error('no signal'));
    mocked.addNotificationResponseReceivedListener.mockReturnValue({ remove: jest.fn() } as never);
    const view = await render(<PushNotificationRouter navigationRef={fakeNavigation() as never} />);
    expect(mockSyncPush).toHaveBeenCalledTimes(1);
    await act(async () => { change?.('background'); });
    expect(mockSyncPush).toHaveBeenCalledTimes(1);
    await act(async () => { change?.('active'); change?.('active'); });
    expect(mockSyncPush).toHaveBeenCalledTimes(2);
    expect(mockSyncPush).toHaveBeenLastCalledWith(mockClient, 'me');
    await act(async () => { change?.('active'); });
    expect(mockSyncPush).toHaveBeenCalledTimes(2);
    await view.unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    listener.mockRestore();
  }
});

test('a failed initial notification read leaves live notification routing operational', async () => {
  let onTap: ((response: never) => void) | undefined;
  const appState = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>);
  mocked.getLastNotificationResponseAsync.mockRejectedValueOnce(new Error('fixture notification history unavailable'));
  mocked.addNotificationResponseReceivedListener.mockImplementation((listener) => {
    onTap = listener as never;
    return { remove: jest.fn() } as never;
  });
  const navigation = fakeNavigation();
  const view = await render(<PushNotificationRouter navigationRef={navigation as never} />);
  expect(navigation.navigate).not.toHaveBeenCalled();
  await act(async () => { onTap?.(tapResponse('#friends')); });
  expect(navigation.navigate).toHaveBeenCalledWith('Tabs', { screen: 'Friends' });
  await view.unmount();
  appState.mockRestore();
});
