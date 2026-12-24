import * as React from 'react';
import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';
import type { NavigationContainerRefWithCurrent } from '@react-navigation/native';
import { useAuth } from '../auth/AuthContext';
import { useFriends } from '../friends/FriendsContext';
import type { RootStackParamList } from '../navigation';
import { notificationQuickAction, notificationRoute, syncPush } from './pushNotifications';

type OpenRoute = NonNullable<ReturnType<typeof notificationRoute>>;
const ROUTE_WAIT_MS = 30_000;
const ROUTE_RETRY_MS = 200;
// Process-local only: the cold getter and live listener can deliver the same
// response, even across an account change that remounts this component.
const recentResponses = new Set<string>();
const responseKey = (response: Notifications.NotificationResponse) =>
  JSON.stringify([response.notification.request.identifier, response.actionIdentifier]);

/**
 * Opens what a tapped notification is about (a friend request: Friends; a
 * message or an accepted request: that chat), including when the tap is
 * what launched the app. Also keeps this phone's registration current.
 * Renders nothing. The PWA does the same in openAppRoute (docs/app).
 */
export function PushNotificationRouter({ navigationRef }: {
  navigationRef: NavigationContainerRefWithCurrent<RootStackParamList>;
}): null {
  const { client, riderId } = useAuth();
  const { friends, loading, error, refresh, refreshMessages } = useFriends();
  // Replace the owner marker on account changes. AuthProvider remounts
  // this router after logout, but can replace its client for a same-session
  // profile refresh; that must not discard an otherwise valid tap.
  const ownerRef = React.useRef({ riderId });
  if (ownerRef.current.riderId !== riderId) ownerRef.current = { riderId };
  const actionsRef = React.useRef({ client, refresh, refreshMessages, friends, loading, error });
  actionsRef.current = { client, refresh, refreshMessages, friends, loading, error };

  React.useEffect(() => {
    let running = false;
    let retryOnResume = false;
    const refreshRegistration = async () => {
      if (running) return;
      running = true;
      try {
        await syncPush(client, riderId);
        retryOnResume = false;
      } catch {
        // A launch without signal can leave an old registration on the
        // server. Retry when the rider returns without polling or prompting.
        retryOnResume = true;
      } finally {
        running = false;
      }
    };
    void refreshRegistration();
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active' && retryOnResume) void refreshRegistration();
    });
    return () => foreground.remove();
  }, [client, riderId]);

  React.useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    type Owner = typeof ownerRef.current;
    let pending: { route: OpenRoute; response: Notifications.NotificationResponse; owner: Owner; until: number } | undefined;
    let latestResponse: string | undefined;
    const sameOwner = (owner: Owner) => owner === ownerRef.current;
    const isCurrent = (owner: Owner, key: string) =>
      !cancelled && sameOwner(owner) && key === latestResponse;
    const clearHandled = async (response: Notifications.NotificationResponse, owner: Owner) => {
      const key = responseKey(response);
      // Never clear a newer native tap, or one that this account did not open.
      const last = await Notifications.getLastNotificationResponseAsync();
      if (last && responseKey(last) === key && isCurrent(owner, key)) {
        await Notifications.clearLastNotificationResponseAsync?.();
      }
    };
    const drain = () => {
      timer = undefined;
      const work = pending;
      if (!work) return;
      const { route, response, owner, until } = work;
      const snapshot = actionsRef.current;
      if (!isCurrent(owner, responseKey(response)) || Date.now() >= until) {
        pending = undefined;
        return;
      }
      const friend = route.screen === 'chat' ? snapshot.friends.find((person) => person.riderId === route.riderId) : undefined;
      // Do not confuse an unhydrated/unavailable friend list with a confirmed
      // non-friend, or open a cached target before hydration finishes.
      if (!navigationRef.isReady() || (route.screen === 'chat' && (snapshot.loading || snapshot.error))) {
        timer = setTimeout(drain, ROUTE_RETRY_MS);
        return;
      }
      pending = undefined;
      if (friend) {
        navigationRef.navigate('FriendChat', { riderId: friend.riderId, displayName: friend.displayName, avatarId: friend.avatarId });
      } else if (route.screen === 'settings') {
        navigationRef.navigate('Settings');
      } else {
        navigationRef.navigate('Tabs', { screen: route.screen === 'map' ? 'Map' : 'Friends' });
      }
      void clearHandled(response, owner).catch(() => undefined);
    };
    // Reply, Accept and Decline still run without opening anything. If an
    // action fails, route its subject using the same guarded path as a tap.
    const handle = async (response: Notifications.NotificationResponse, owner: Owner, cold = false) => {
      const key = responseKey(response);
      if (cancelled || !owner.riderId || !sameOwner(owner) || (cold && latestResponse) || recentResponses.has(key)) return;
      const { data } = response.notification.request.content;
      // The OS can retain a response across logout and process restarts.
      // Unbound legacy alerts may launch the app, but must not select a
      // conversation or run a quick action in whichever account is now active.
      if (!data || data.recipientRiderId !== owner.riderId) return;
      const route = notificationRoute(data);
      const action = notificationQuickAction(response.actionIdentifier, data, response.userText);
      if (!route && !action) return;
      recentResponses.add(key);
      if (recentResponses.size > 64) recentResponses.delete(recentResponses.values().next().value!);
      latestResponse = key;
      pending = undefined;
      if (timer !== undefined) { clearTimeout(timer); timer = undefined; }
      const { client: api, refresh: refreshNetwork, refreshMessages: refreshChats } = actionsRef.current;
      try {
        if (action) {
          if (action.kind === 'reply') {
            // Keyed to the notification so retrying does not post twice.
            const replyId = `reply-${response.notification.request.identifier.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 58)}`;
            await api.sendMessage(action.riderId, action.text, replyId.length >= 8 ? replyId : undefined);
            if (isCurrent(owner, key)) await refreshChats();
          } else {
            await (action.kind === 'accept' ? api.acceptFriendRequest(action.requestId) : api.declineFriendRequest(action.requestId));
            if (isCurrent(owner, key)) await refreshNetwork();
          }
          if (!isCurrent(owner, key)) return;
          await Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => undefined);
          void clearHandled(response, owner).catch(() => undefined);
          return;
        }
      } catch { /* A failed action can still open its subject. */ }
      if (!route || !isCurrent(owner, key)) return;
      pending = { route, response, owner, until: Date.now() + ROUTE_WAIT_MS };
      drain();
    };
    const launchOwner = ownerRef.current;
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (response) return handle(response, launchOwner, true);
    }).catch(() => undefined);
    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      void handle(response, ownerRef.current).catch(() => undefined);
    });
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      subscription.remove();
    };
  }, [navigationRef]);

  return null;
}
