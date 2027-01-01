import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

/**
 * Push notifications on this phone. The server sends through Expo's push
 * service (backend/src/expoPush.ts), which needs this app's Expo project id:
 * EAS_PROJECT_ID in app.config.js.
 */

// Shown while Rider Comms is open too (as a banner).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export type PushPermission = 'granted' | 'denied' | 'undetermined';

export class PushNotConfiguredError extends Error {
  constructor() {
    super('This build of Rider Comms isn’t set up for notifications yet.');
    this.name = 'PushNotConfiguredError';
  }
}

interface PushClient {
  registerPushToken(token: string): Promise<unknown>;
  unregisterPushToken(token: string): Promise<unknown>;
}

const tokenKey = (riderId: string): string => `@rider-comms/push-token/${riderId}`;

const backgroundRegistration = new Map<string, Promise<void>>();

// Share only active token acquisition within the same rider's registration
// lifetime. Off must not wait for Expo's network request, and a later On
// cannot reuse (or be overwritten by) a request from before Off.
type TokenScope = { users: number; retired: boolean; pending?: { project: string; lookup: Promise<string> } };
const tokenScopes = new Map<string, TokenScope>();

function retainTokenScope(riderId: string): TokenScope {
  const scope = tokenScopes.get(riderId) ?? { users: 0, retired: false };
  tokenScopes.set(riderId, scope);
  scope.users += 1;
  return scope;
}

function releaseTokenScope(riderId: string, scope: TokenScope): void {
  scope.users -= 1;
  if (!scope.users && tokenScopes.get(riderId) === scope) tokenScopes.delete(riderId);
}

function retireTokenScope(riderId: string): void {
  const scope = tokenScopes.get(riderId);
  if (scope) scope.retired = true;
  tokenScopes.delete(riderId);
}

function withPushRegistration<T>(riderId: string, run: () => Promise<T>): Promise<T> {
  const result = (backgroundRegistration.get(riderId) ?? Promise.resolve()).then(run);
  const tail = result.then(() => undefined, () => undefined);
  backgroundRegistration.set(riderId, tail);
  void tail.then(() => {
    if (backgroundRegistration.get(riderId) === tail) backgroundRegistration.delete(riderId);
  });
  return result;
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? undefined;
}

export async function pushPermission(): Promise<PushPermission> {
  const { status } = await Notifications.getPermissionsAsync();
  return status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'undetermined';
}

/** Whether this phone currently has notifications on for this account. */
export async function pushEnabledOnDevice(riderId: string): Promise<boolean> {
  return (await pushPermission()) === 'granted' && Boolean(await AsyncStorage.getItem(tokenKey(riderId)));
}

type PushDeviceStatus = { on: boolean; permission: PushPermission };

/** Re-read both settings after leaving iOS Settings. Never ask during a refresh. */
export function watchPushDeviceStatus(riderId: string, publish: (value: PushDeviceStatus) => void, onReadError?: () => void) {
  let generation = 0;
  let stopped = false;
  const refresh = async () => {
    const request = ++generation;
    try {
      const permission = await pushPermission();
      const on = permission === 'granted' && Boolean(await AsyncStorage.getItem(tokenKey(riderId)));
      if (!stopped && generation === request) publish({ on, permission });
    } catch {
      // A failed read is not an Off setting. Retain the last known value.
      if (!stopped && generation === request) onReadError?.();
    }
  };
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') void refresh();
  });
  void refresh();
  return {
    refresh,
    stop: () => {
      stopped = true;
      subscription.remove();
    },
  };
}


/**
 * The buttons on a notification, by the category the server sends
 * (backend/src/pushNotifier.ts PUSH_CATEGORY): Reply on a message, Accept and
 * Decline on a friend request. They work without opening the app.
 */
export const NOTIFICATION_CATEGORIES = {
  message: [
    { identifier: 'reply', buttonTitle: 'Reply', textInput: { submitButtonTitle: 'Send', placeholder: 'Message' }, options: { opensAppToForeground: false } },
  ],
  friend_request: [
    { identifier: 'accept', buttonTitle: 'Accept', options: { opensAppToForeground: false } },
    { identifier: 'decline', buttonTitle: 'Decline', options: { opensAppToForeground: false, isDestructive: true } },
  ],
} as const;

export async function registerNotificationCategories(): Promise<void> {
  await Promise.all(Object.entries(NOTIFICATION_CATEGORIES).map(([id, actions]) =>
    Notifications.setNotificationCategoryAsync(id, actions as unknown as Notifications.NotificationAction[]).catch(() => null)));
}

export type NotificationQuickAction =
  | { kind: 'reply'; riderId: string; text: string }
  | { kind: 'accept' | 'decline'; requestId: string };

/** A button pressed on a notification, or null for a plain tap. */
export function notificationQuickAction(actionIdentifier: string, data: unknown, userText?: string): NotificationQuickAction | null {
  const fields = data && typeof data === 'object' ? data as { route?: unknown; requestId?: unknown } : {};
  if (actionIdentifier === 'reply') {
    const route = notificationRoute(data);
    const text = (userText ?? '').trim();
    return route?.screen === 'chat' && text ? { kind: 'reply', riderId: route.riderId, text: text.slice(0, 1000) } : null;
  }
  if ((actionIdentifier === 'accept' || actionIdentifier === 'decline') && typeof fields.requestId === 'string' && fields.requestId) {
    return { kind: actionIdentifier, requestId: fields.requestId };
  }
  return null;
}

async function deviceToken(scope: TokenScope): Promise<string> {
  const id = projectId();
  if (!id) throw new PushNotConfiguredError();
  if (scope.pending?.project === id) return scope.pending.lookup;
  const lookup = acquireDeviceToken(id);
  scope.pending = { project: id, lookup };
  try {
    return await lookup;
  } finally {
    if (scope.pending?.lookup === lookup) scope.pending = undefined;
  }
}

async function acquireDeviceToken(id: string): Promise<string> {
  await registerNotificationCategories();
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Friend requests and messages',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  return (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
}

/** Asks for permission if needed, then registers this phone. False if declined. */
export async function enablePush(client: PushClient, riderId: string): Promise<boolean> {
  return withPushRegistration(riderId, async () => {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'denied' && current.canAskAgain === false) return false;
    const status = current.status === 'granted' ? current.status : (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return false;
    const scope = retainTokenScope(riderId);
    try {
      const token = await deviceToken(scope);
      await client.registerPushToken(token);
      await AsyncStorage.setItem(tokenKey(riderId), token);
      return true;
    } finally {
      releaseTokenScope(riderId, scope);
    }
  });
}

/** Stops notifications on this phone. Settings requires server acknowledgement
 * before showing Off; sign-out keeps its existing best-effort cleanup. */
export async function disablePush(
  client: PushClient,
  riderId: string,
  { requireServerAck = false }: { requireServerAck?: boolean } = {},
): Promise<void> {
  await withPushRegistration(riderId, async () => {
    const token = await AsyncStorage.getItem(tokenKey(riderId));
    if (!token) {
      retireTokenScope(riderId);
      return;
    }
    const unregister = client.unregisterPushToken(token);
    if (requireServerAck) await unregister;
    else await unregister.catch(() => undefined);
    await AsyncStorage.removeItem(tokenKey(riderId));
    retireTokenScope(riderId);
  });
}

/** At startup: re-register so the server's record stays current (tokens rotate). */
export async function syncPush(client: PushClient, riderId: string): Promise<void> {
  const scope = retainTokenScope(riderId);
  try {
    if (!(await pushEnabledOnDevice(riderId)) || scope.retired) return;
    const token = await deviceToken(scope);
    await withPushRegistration(riderId, async () => {
      // Off may have completed while we were fetching the token, even if
      // the rider has since turned notifications on again. If registration
      // already started, Off waits, then removes it.
      if (scope.retired || !(await AsyncStorage.getItem(tokenKey(riderId)))) return;
      await client.registerPushToken(token);
      await AsyncStorage.setItem(tokenKey(riderId), token);
    });
  } finally {
    releaseTokenScope(riderId, scope);
  }
}

/** The in-app route a notification opens: '#friends', '#chat:<riderId>'
 * or '#map' (a regroup point from the ride's host). */
export function notificationRoute(data: unknown): { screen: 'friends' } | { screen: 'map' } | { screen: 'settings' } | { screen: 'chat'; riderId: string } | null {
  const route = data && typeof data === 'object' ? (data as { route?: unknown }).route : undefined;
  if (route === '#friends') return { screen: 'friends' };
  if (route === '#map') return { screen: 'map' };
  if (route === '#settings') return { screen: 'settings' };
  const chat = typeof route === 'string' ? /^#chat:([A-Za-z0-9_-]+)$/.exec(route) : null;
  return chat ? { screen: 'chat', riderId: chat[1]! } : null;
}
