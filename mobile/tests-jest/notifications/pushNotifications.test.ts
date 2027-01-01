import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';
import {
  disablePush,
  enablePush,
  notificationRoute,
  pushEnabledOnDevice,
  pushPermission,
  PushNotConfiguredError,
  syncPush,
  watchPushDeviceStatus,
} from '../../src/notifications/pushNotifications';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: null, easConfig: null } }));
// The mock above is a plain object, so each test can set the project id.
const mockConstants = Constants as unknown as { expoConfig: unknown };

const mocked = Notifications as jest.Mocked<typeof Notifications>;
// Captured before beforeEach clears mock calls: set once at import.
const notificationHandler = mocked.setNotificationHandler.mock.calls[0]?.[0];

function fakeClient() {
  return { registerPushToken: jest.fn(async () => ({})), unregisterPushToken: jest.fn(async () => ({})) };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  // Each test starts with a phone that hasn't been asked (mocks persist otherwise).
  mocked.getPermissionsAsync.mockReset().mockResolvedValue({ status: 'undetermined' } as never);
  mocked.requestPermissionsAsync.mockReset().mockResolvedValue({ status: 'denied' } as never);
  mockConstants.expoConfig = { extra: { eas: { projectId: 'project-1' } } };
});

test('turning notifications on asks once, registers the phone and remembers it', async () => {
  mocked.getPermissionsAsync.mockResolvedValueOnce({ status: 'undetermined' } as never);
  mocked.requestPermissionsAsync.mockResolvedValueOnce({ status: 'granted' } as never);
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  expect(await enablePush(client, 'r1')).toBe(true);
  expect(mocked.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: 'project-1' });
  expect(client.registerPushToken).toHaveBeenCalledWith('ExponentPushToken[test-token-000]');
  expect(await pushEnabledOnDevice('r1')).toBe(true);
  // Another account on the same phone hasn't turned them on.
  expect(await pushEnabledOnDevice('r2')).toBe(false);

  await disablePush(client, 'r1');
  expect(client.unregisterPushToken).toHaveBeenCalledWith('ExponentPushToken[test-token-000]');
  expect(await pushEnabledOnDevice('r1')).toBe(false);
});

test('declining the prompt registers nothing', async () => {
  const client = fakeClient();
  expect(await enablePush(client, 'r1')).toBe(false);
  expect(client.registerPushToken).not.toHaveBeenCalled();
});

test('a build without an Expo project id says so instead of failing silently', async () => {
  mockConstants.expoConfig = { extra: {} };
  mocked.getPermissionsAsync.mockResolvedValueOnce({ status: 'granted' } as never);
  await expect(enablePush(fakeClient(), 'r1')).rejects.toBeInstanceOf(PushNotConfiguredError);
});

test('notification routes open Friends or a chat, and nothing else', () => {
  expect(notificationRoute({ route: '#friends' })).toEqual({ screen: 'friends' });
  expect(notificationRoute({ route: '#map' })).toEqual({ screen: 'map' });
  expect(notificationRoute({ route: '#settings' })).toEqual({ screen: 'settings' });
  expect(notificationRoute({ route: '#chat:rider_abc-1' })).toEqual({ screen: 'chat', riderId: 'rider_abc-1' });
  expect(notificationRoute({ route: 'https://evil.example' })).toBeNull();
  expect(notificationRoute(null)).toBeNull();
});

test('notifications show as a banner while the app is open too', async () => {
  const behaviour = await notificationHandler?.handleNotification({} as never);
  expect(behaviour).toEqual({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false });
});

test('permission reads as granted, denied or not asked yet', async () => {
  mocked.getPermissionsAsync.mockResolvedValueOnce({ status: 'granted' } as never);
  expect(await pushPermission()).toBe('granted');
  mocked.getPermissionsAsync.mockResolvedValueOnce({ status: 'denied' } as never);
  expect(await pushPermission()).toBe('denied');
  expect(await pushPermission()).toBe('undetermined');
});

test('startup re-registers a phone that has notifications on, and nothing else', async () => {
  const client = fakeClient();
  await syncPush(client, 'r1');
  expect(client.registerPushToken).not.toHaveBeenCalled();

  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  await enablePush(client, 'r1');
  client.registerPushToken.mockClear();
  await syncPush(client, 'r1');
  expect(client.registerPushToken).toHaveBeenCalledWith('ExponentPushToken[test-token-000]');
  // Signing out of an account that never registered is a no-op.
  await disablePush(client, 'someone-else');
  expect(client.unregisterPushToken).not.toHaveBeenCalled();
});

test('Android phones get a notification channel before the token', async () => {
  const restore = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
    expect(await enablePush(fakeClient(), 'r1')).toBe(true);
    expect(mocked.setNotificationChannelAsync).toHaveBeenCalledWith('default', expect.objectContaining({ name: 'Friend requests and messages' }));
  } finally {
    restore.restore();
  }
});

test('notification buttons: the categories register, and each press maps to an action', async () => {
  const { NOTIFICATION_CATEGORIES, notificationQuickAction, registerNotificationCategories } = jest.requireActual('../../src/notifications/pushNotifications') as typeof import('../../src/notifications/pushNotifications');
  const Notifications = jest.requireMock('expo-notifications') as { setNotificationCategoryAsync: jest.Mock };
  Notifications.setNotificationCategoryAsync.mockClear();
  Notifications.setNotificationCategoryAsync.mockRejectedValueOnce(new Error('unsupported'));
  await registerNotificationCategories();
  expect(Notifications.setNotificationCategoryAsync).toHaveBeenCalledWith('message', NOTIFICATION_CATEGORIES.message);
  expect(Notifications.setNotificationCategoryAsync).toHaveBeenCalledWith('friend_request', NOTIFICATION_CATEGORIES.friend_request);

  expect(notificationQuickAction('reply', { route: '#chat:sam' }, 'Hi')).toEqual({ kind: 'reply', riderId: 'sam', text: 'Hi' });
  expect(notificationQuickAction('reply', { route: '#friends' }, 'Hi')).toBeNull();
  expect(notificationQuickAction('reply', { route: '#chat:sam' })).toBeNull();
  expect(notificationQuickAction('reply', { route: '#chat:sam' }, 'x'.repeat(1200))).toEqual({ kind: 'reply', riderId: 'sam', text: 'x'.repeat(1000) });
  expect(notificationQuickAction('accept', { requestId: 'r1' })).toEqual({ kind: 'accept', requestId: 'r1' });
  expect(notificationQuickAction('decline', { requestId: 'r1' })).toEqual({ kind: 'decline', requestId: 'r1' });
  expect(notificationQuickAction('accept', {})).toBeNull();
  expect(notificationQuickAction('accept', null)).toBeNull();
  expect(notificationQuickAction('expo.modules.notifications.actions.DEFAULT', { route: '#friends' })).toBeNull();
});

test('the signed-in Off toggle retains the registered token until the server acknowledges', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  client.unregisterPushToken.mockRejectedValueOnce(new Error('offline'));
  await enablePush(client, 'r1');

  await expect(disablePush(client, 'r1', { requireServerAck: true })).rejects.toThrow('offline');
  expect(await pushEnabledOnDevice('r1')).toBe(true);
  await expect(disablePush(client, 'r1', { requireServerAck: true })).resolves.toBeUndefined();
  expect(client.unregisterPushToken.mock.calls).toEqual([
    ['ExponentPushToken[test-token-000]'],
    ['ExponentPushToken[test-token-000]'],
  ]);
  expect(await pushEnabledOnDevice('r1')).toBe(false);
});

test('best-effort sign-out cleanup still removes the local registration when offline', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  client.unregisterPushToken.mockRejectedValueOnce(new Error('offline'));
  await enablePush(client, 'r1');
  await expect(disablePush(client, 'r1')).resolves.toBeUndefined();
  expect(await pushEnabledOnDevice('r1')).toBe(false);
});

test('turning notifications off wins over a startup refresh already registering this phone', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  await enablePush(client, 'r1');
  let releaseRegister!: (value: object) => void;
  let markRegisterStarted!: () => void;
  const registerStarted = new Promise<void>((resolve) => { markRegisterStarted = resolve; });
  client.registerPushToken.mockImplementationOnce(() => {
    markRegisterStarted();
    return new Promise<object>((resolve) => { releaseRegister = resolve; });
  });

  const startup = syncPush(client, 'r1');
  await registerStarted;
  const off = disablePush(client, 'r1', { requireServerAck: true });
  // Let Off reach storage/network before completing the background request.
  const initialOff = await Promise.race([off.then(() => 'complete'), new Promise<string>((resolve) => setTimeout(() => resolve('waiting'), 0))]);
  releaseRegister({});
  await Promise.all([startup, off]);

  expect(initialOff).toBe('waiting');
  expect(client.unregisterPushToken).toHaveBeenCalledWith('ExponentPushToken[test-token-000]');
  expect(await pushEnabledOnDevice('r1')).toBe(false);
});

test('sign-out unregisters a token when explicit enable is still in flight', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  let releaseRegister!: (value: object) => void;
  let markRegisterStarted!: () => void;
  const registerStarted = new Promise<void>((resolve) => { markRegisterStarted = resolve; });
  client.registerPushToken.mockImplementationOnce(() => {
    markRegisterStarted();
    return new Promise<object>((resolve) => { releaseRegister = resolve; });
  });

  const enable = enablePush(client, 'r1');
  await registerStarted;
  const signOut = disablePush(client, 'r1');
  releaseRegister({});
  await Promise.all([enable, signOut]);

  expect(client.unregisterPushToken).toHaveBeenCalledWith('ExponentPushToken[test-token-000]');
  expect(await pushEnabledOnDevice('r1')).toBe(false);
});

test('a token lookup started before Off does not register afterwards', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  await enablePush(client, 'r1');
  client.registerPushToken.mockClear();
  let releaseToken!: (value: Awaited<ReturnType<typeof Notifications.getExpoPushTokenAsync>>) => void;
  let markLookupStarted!: () => void;
  const lookupStarted = new Promise<void>((resolve) => { markLookupStarted = resolve; });
  mocked.getExpoPushTokenAsync.mockImplementationOnce(() => {
    markLookupStarted();
    return new Promise((resolve) => { releaseToken = resolve; });
  });

  const startup = syncPush(client, 'r1');
  await lookupStarted;
  await disablePush(client, 'r1', { requireServerAck: true });
  releaseToken({ type: 'expo', data: 'ExponentPushToken[rotated-token-000]' });
  await startup;

  expect(client.registerPushToken).not.toHaveBeenCalled();
  expect(await pushEnabledOnDevice('r1')).toBe(false);
});


test('overlapping same-rider refreshes share a pending native token lookup and subsequent refresh reads anew', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const initialClient = fakeClient();
  const refreshedClient = fakeClient();
  await enablePush(initialClient, 'r1');
  mocked.getExpoPushTokenAsync.mockClear();
  let release!: (value: Awaited<ReturnType<typeof Notifications.getExpoPushTokenAsync>>) => void;
  mocked.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const initial = syncPush(initialClient, 'r1');
  await new Promise(resolve => setTimeout(resolve, 0));
  const refresh = syncPush(refreshedClient, 'r1');
  await new Promise(resolve => setTimeout(resolve, 0));
  const callsWhilePending = mocked.getExpoPushTokenAsync.mock.calls.length;
  release({ type: 'expo', data: 'ExponentPushToken[rotated-test]' });
  await Promise.all([initial, refresh]);
  expect(callsWhilePending).toBe(1);
  expect(refreshedClient.registerPushToken).toHaveBeenCalledWith('ExponentPushToken[rotated-test]');
  await syncPush(refreshedClient, 'r1');
  expect(mocked.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
});

test('Off followed by explicit On never revives a token acquired before Off', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  await enablePush(client, 'r1');
  client.registerPushToken.mockClear();
  let release!: (value: Awaited<ReturnType<typeof Notifications.getExpoPushTokenAsync>>) => void;
  mocked.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const old = syncPush(client, 'r1');
  await new Promise(resolve => setTimeout(resolve, 0));
  await disablePush(client, 'r1', { requireServerAck: true });
  mocked.getExpoPushTokenAsync.mockResolvedValueOnce({ type: 'expo', data: 'ExponentPushToken[new-test]' });
  await enablePush(client, 'r1');
  release({ type: 'expo', data: 'ExponentPushToken[old-test]' });
  await old;
  expect(client.registerPushToken.mock.calls).toEqual([['ExponentPushToken[new-test]']]);
  expect(await AsyncStorage.getItem('@rider-comms/push-token/r1')).toBe('ExponentPushToken[new-test]');
});

test('a shared token acquisition failure releases the pending lookup for a fresh retry', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const first = fakeClient();
  const second = fakeClient();
  await enablePush(first, 'r1');
  mocked.getExpoPushTokenAsync.mockClear();
  first.registerPushToken.mockClear();
  let rejectLookup!: (reason: Error) => void;
  mocked.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectLookup = reject; }));
  const one = syncPush(first, 'r1');
  await new Promise(resolve => setTimeout(resolve, 0));
  const two = syncPush(second, 'r1');
  const results = Promise.allSettled([one, two]);
  await new Promise(resolve => setTimeout(resolve, 0));
  rejectLookup(new Error('offline fixture'));
  expect((await results).map(result => result.status)).toEqual(['rejected', 'rejected']);
  expect(first.registerPushToken).not.toHaveBeenCalled();
  expect(second.registerPushToken).not.toHaveBeenCalled();
  expect(mocked.getExpoPushTokenAsync).toHaveBeenCalledTimes(1);
  await syncPush(second, 'r1');
  expect(second.registerPushToken).toHaveBeenCalledTimes(1);
  expect(mocked.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
});

test('a pending lookup is not shared across rider accounts', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const first = fakeClient();
  const second = fakeClient();
  await enablePush(first, 'r1');
  mocked.getExpoPushTokenAsync.mockClear();
  first.registerPushToken.mockClear();
  let release!: (value: Awaited<ReturnType<typeof Notifications.getExpoPushTokenAsync>>) => void;
  mocked.getExpoPushTokenAsync.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const previous = syncPush(first, 'r1');
  await new Promise(resolve => setTimeout(resolve, 0));
  await disablePush(first, 'r1');
  await enablePush(second, 'r2');
  release({ type: 'expo', data: 'ExponentPushToken[old-test]' });
  await previous;
  expect(mocked.getExpoPushTokenAsync).toHaveBeenCalledTimes(2);
  expect(first.registerPushToken).not.toHaveBeenCalled();
  expect(second.registerPushToken).toHaveBeenCalledWith('ExponentPushToken[test-token-000]');
});

test('when the OS blocked notifications, the app does not request an impossible prompt', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'denied', canAskAgain: false } as never);
  const client = fakeClient();
  expect(await enablePush(client, 'r1')).toBe(false);
  expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(client.registerPushToken).not.toHaveBeenCalled();
});

test('notification settings follows OS changes on resume without asking again', async () => {
  const stateMock = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>);
  const publish = jest.fn();
  const client = fakeClient();
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  await enablePush(client, 'r1');
  const observer = watchPushDeviceStatus('r1', publish);
  try {
    await observer.refresh();
    expect(publish).toHaveBeenLastCalledWith({ on: true, permission: 'granted' });
    const handler = stateMock.mock.calls.at(-1)?.[1];
    expect(handler).toBeDefined();
    mocked.getPermissionsAsync.mockResolvedValue({ status: 'denied' } as never);
    handler?.('background');
    expect(publish).toHaveBeenLastCalledWith({ on: true, permission: 'granted' });
    handler?.('active');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(publish).toHaveBeenLastCalledWith({ on: false, permission: 'denied' });
    expect(mocked.requestPermissionsAsync).not.toHaveBeenCalled();
    mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
    handler?.('active');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(publish).toHaveBeenLastCalledWith({ on: true, permission: 'granted' });
  } finally {
    observer.stop();
    stateMock.mockRestore();
  }
});

test('ignores earlier or unfocused notification permission results', async () => {
  type Response = Awaited<ReturnType<typeof Notifications.getPermissionsAsync>>;
  let releaseOld!: (response: Response) => void;
  let releaseLate!: (response: Response) => void;
  mocked.getPermissionsAsync
    .mockImplementationOnce(() => new Promise(resolve => { releaseOld = resolve; }))
    .mockResolvedValueOnce({ status: 'denied' } as never)
    .mockImplementationOnce(() => new Promise(resolve => { releaseLate = resolve; }));
  const remove = jest.fn();
  const stateMock = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove } as ReturnType<typeof AppState.addEventListener>);
  const publish = jest.fn();
  const observer = watchPushDeviceStatus('r1', publish);
  await observer.refresh();
  releaseOld({ status: 'granted' } as Response);
  await new Promise(resolve => setTimeout(resolve, 0));
  const late = observer.refresh();
  observer.stop();
  releaseLate({ status: 'granted' } as Response);
  await late;
  expect(publish.mock.calls).toEqual([[{ on: false, permission: 'denied' }]]);
  expect(remove).toHaveBeenCalledTimes(1);
  stateMock.mockRestore();
});

test('a failed permission refresh reports the read error without publishing a false Off state', async () => {
  mocked.getPermissionsAsync.mockResolvedValue({ status: 'granted' } as never);
  const client = fakeClient();
  await enablePush(client, 'r1');
  const publish = jest.fn();
  const onReadError = jest.fn();
  const stateMock = jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() } as ReturnType<typeof AppState.addEventListener>);
  const observer = watchPushDeviceStatus('r1', publish, onReadError);
  try {
    await observer.refresh();
    expect(publish).toHaveBeenLastCalledWith({ on: true, permission: 'granted' });
    publish.mockClear();
    mocked.getPermissionsAsync.mockRejectedValueOnce(new Error('fixture permission unavailable'));
    await observer.refresh();
    expect(onReadError).toHaveBeenCalledTimes(1);
    expect(publish).not.toHaveBeenCalled();
  } finally {
    observer.stop();
    stateMock.mockRestore();
  }
});
