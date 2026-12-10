import * as React from 'react';
import type { FriendActivity, FriendRequest, FriendSummary } from '@rider-comms/shared';
import { ApiError, type ConversationSummary, type RiderCommsClient } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { refreshAuthoritativeSocialSnapshot, socialRefreshErrorMessage } from './socialRefresh';
import { useSettings } from '../settings/SettingsContext';
import { appendUniqueFriendRequest } from './requestState';
import {
  socialEventInvalidatesFriendProfile,
  socialEventInvalidatesOpenChat,
  socialEventNeedsMessageRefresh,
  socialEventNeedsNetworkRefresh,
} from './socialEventState';
import { socialRetryDelayMs } from './socialRetry';
import { useAppInForeground } from '../useAppInForeground';

const SOCIAL_ACTIVITY_POLL_MS = 30_000;

interface FriendsContextValue {
  friends: FriendSummary[];
  incomingRequests: FriendRequest[];
  outgoingRequests: FriendRequest[];
  requestProfiles: Readonly<Record<string, FriendSummary>>;
  activityByRider: Readonly<Record<string, FriendActivity>>;
  conversations: ConversationSummary[];
  unreadMessageCount: number;
  socialRevision: number;
  friendProfileRevision: number;
  /** When each friend last signalled "typing" to this rider (ms since epoch). */
  typingAtByRider: Readonly<Record<string, number>>;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  setPresenceScreenVisible: (visible: boolean) => void;
  refreshMessages: () => Promise<void>;
  sendRequest: (toRiderId: string) => Promise<void>;
  accept: (requestId: string) => Promise<void>;
  decline: (requestId: string) => Promise<void>;
  cancel: (requestId: string) => Promise<void>;
  remove: (friendId: string) => Promise<void>;
}

const FriendsContext = React.createContext<FriendsContextValue | null>(null);

// A failure with no server answer reads as `offline` (a pointer to the
// connection by default), never as raw text like "Network request failed".
function messageFor(err: unknown, fallback: string, offline = `${fallback} Check your connection and try again.`): string {
  if (err instanceof ApiError) {
    const code = typeof err.body === 'object' && err.body && 'error' in (err.body as Record<string, unknown>)
      ? String((err.body as Record<string, unknown>).error)
      : '';
    const messages: Record<string, string> = {
      rider_not_found: 'No rider with that handle or Rider ID was found.',
      cannot_friend_yourself: 'You can’t send a friend request to yourself.',
      already_friends: 'You are already friends with this rider.',
      request_exists: 'A friend request is already pending between you.',
      blocked: 'This connection is unavailable.',
      rate_limited: 'Too many requests. Wait a moment and try again.',
      unauthorized: 'Your session has expired. Sign in again.',
    };
    return messages[code] ?? fallback;
  }
  return offline;
}

async function loadAllFriends(client: RiderCommsClient, riderId: string): Promise<FriendSummary[]> {
  const friends: FriendSummary[] = [];
  let before: string | undefined;
  do {
    const page = await client.getFriends(riderId, { before, limit: 100 });
    friends.push(...page.friends);
    before = page.nextCursor ?? undefined;
  } while (before);
  return friends;
}

async function loadAllRequests(
  client: RiderCommsClient,
  riderId: string,
): Promise<{ incoming: FriendRequest[]; outgoing: FriendRequest[]; profiles: Record<string, FriendSummary> }> {
  const incoming: FriendRequest[] = [];
  const outgoing: FriendRequest[] = [];
  const profiles: Record<string, FriendSummary> = {};
  let before: string | undefined;
  do {
    const page = await client.getFriendRequests(riderId, { before, limit: 100 });
    incoming.push(...page.incoming);
    outgoing.push(...page.outgoing);
    Object.assign(profiles, page.profiles);
    before = page.nextCursor ?? undefined;
  } while (before);
  return { incoming, outgoing, profiles };
}

async function loadAllConversations(client: RiderCommsClient): Promise<ConversationSummary[]> {
  const conversations: ConversationSummary[] = [];
  let before: string | undefined;
  do {
    const page = await client.getConversations({ before, limit: 100 });
    conversations.push(...page.conversations);
    before = page.nextCursor ?? undefined;
  } while (before);
  return conversations;
}

export function FriendsProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { riderId: ME, client } = useAuth();
  const { refreshProfile } = useSettings();
  const [friends, setFriends] = React.useState<FriendSummary[]>([]);
  const [incomingRequests, setIncomingRequests] = React.useState<FriendRequest[]>([]);
  const [outgoingRequests, setOutgoingRequests] = React.useState<FriendRequest[]>([]);
  const [requestProfiles, setRequestProfiles] = React.useState<Record<string, FriendSummary>>({});
  const [activityByRider, setActivityByRider] = React.useState<Record<string, FriendActivity>>({});
  const [conversations, setConversations] = React.useState<ConversationSummary[]>([]);
  const [unreadMessageCount, setUnreadMessageCount] = React.useState(0);
  const [socialRevision, setSocialRevision] = React.useState(0);
  const [friendProfileRevision, setFriendProfileRevision] = React.useState(0);
  const [typingAtByRider, setTypingAtByRider] = React.useState<Record<string, number>>({});
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [presenceScreenVisible, setPresenceScreenVisible] = React.useState(false);

  const refreshNetwork = React.useCallback(async () => {
    const [friendsRes, requestsRes] = await Promise.all([
      loadAllFriends(client, ME),
      loadAllRequests(client, ME),
    ]);
    setFriends(friendsRes);
    setIncomingRequests(requestsRes.incoming);
    setOutgoingRequests(requestsRes.outgoing);
    setRequestProfiles(requestsRes.profiles);
  }, [ME, client]);

  const refreshMessages = React.useCallback(async () => {
    const [conversationRes, unreadRes] = await Promise.all([
      loadAllConversations(client),
      client.getUnreadMessageCount(),
    ]);
    setConversations(conversationRes);
    setUnreadMessageCount(unreadRes.unreadCount);
  }, [client]);

  const refreshAuthoritative = React.useCallback(
    () => refreshAuthoritativeSocialSnapshot(refreshNetwork, refreshMessages),
    [refreshMessages, refreshNetwork],
  );

  const refresh = React.useCallback(async () => {
    try {
      await refreshAuthoritative();
      setError(null);
    } catch (err) {
      setError(socialRefreshErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [refreshAuthoritative]);

  const foreground = useAppInForeground();

  // Presence dots are only rendered in the Friends list. Do not couple this
  // snapshot to network, message, or invite refreshes elsewhere in the app.
  React.useEffect(() => {
    if (!foreground || !presenceScreenVisible) return undefined;
    let active = true;
    let pending = false;
    const refreshActivity = async () => {
      if (pending) return;
      pending = true;
      try {
        const response = await client.getFriendActivity();
        if (active) setActivityByRider(Object.fromEntries(response.activity.map((item) => [item.riderId, item])));
      } catch {
        // Keep the last known activity rather than showing everyone offline.
      } finally {
        pending = false;
      }
    };
    void refreshActivity();
    const interval = setInterval(() => { void refreshActivity(); }, SOCIAL_ACTIVITY_POLL_MS);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [client, foreground, presenceScreenVisible]);

  // The social event feed powers chat, unread counts and invites even when
  // Friends is not focused. Only backgrounding pauses it.
  React.useEffect(() => {
    if (!foreground) return undefined;
    let stopped = false;
    let cursor: string | undefined;
    let failures = 0;

    // Keep Friends usable even if the realtime transport is temporarily
    // unavailable. The post-baseline refresh below closes the race between
    // this initial snapshot and cursor establishment.
    void refresh();

    const run = async () => {
      while (!stopped) {
        try {
          if (!cursor) {
            const baseline = await client.getSocialEvents({ waitMs: 0, limit: 100 });
            if (stopped) return;
            cursor = baseline.cursor;
            // Establish the durable tail first, then load authoritative state.
            // An event committed after this cursor is guaranteed to replay on
            // the next long poll; one committed before it is included here.
            await Promise.all([refreshAuthoritative(), refreshProfile()]);
            // A baseline follows initial connect and every recovery. Bump the
            // social revision after the authoritative snapshot succeeds so an
            // already-open chat re-reads its thread even when the event that
            // originally dirtied it was skipped by a failed refresh/rebaseline.
            // The same baseline also refreshes this rider's account profile so
            // cross-device settings/privacy edits cannot be skipped by recovery.
            setSocialRevision((value) => value + 1);
            // A rebaseline may skip invalidation events that occurred while
            // disconnected. Refresh any currently open friend profile too.
            setFriendProfileRevision((value) => value + 1);
            setError(null);
            continue;
          }

          let page = await client.getSocialEvents({ after: cursor, waitMs: 25_000, limit: 100 });
          if (stopped) return;

          let networkDirty = false;
          let messagesDirty = false;
          let revisionDirty = false;
          let friendProfileDirty = false;
          let selfProfileDirty = false;
          const typingAt: Record<string, number> = {};

          while (true) {
            for (const event of page.events) {
              networkDirty ||= socialEventNeedsNetworkRefresh(event, ME);
              messagesDirty ||= socialEventNeedsMessageRefresh(event);
              revisionDirty ||= socialEventInvalidatesOpenChat(event);
              friendProfileDirty ||= socialEventInvalidatesFriendProfile(event, ME);
              if (event.type === 'typing' && event.actorRiderId !== ME) typingAt[event.actorRiderId] = Date.now();
              // A message from a friend ends their "typing…".
              if (event.type === 'message' && event.actorRiderId !== ME) typingAt[event.actorRiderId] = 0;
              selfProfileDirty ||= event.type === 'social_refresh'
                && event.entityId === 'profile'
                && event.actorRiderId === ME;
            }
            cursor = page.cursor;
            if (!page.hasMore || stopped) break;
            page = await client.getSocialEvents({ after: cursor, waitMs: 0, limit: 100 });
          }

          if (Object.keys(typingAt).length > 0) setTypingAtByRider((current) => ({ ...current, ...typingAt }));
          if (networkDirty) await refreshNetwork();
          if (messagesDirty) await refreshMessages();
          if (selfProfileDirty) await refreshProfile();
          if (friendProfileDirty) setFriendProfileRevision((value) => value + 1);
          if (revisionDirty) setSocialRevision((value) => value + 1);
          // A completed long-poll proves the realtime transport recovered,
          // even when there were no state-changing events in this page.
          setError(null);
          failures = 0;
        } catch (err) {
          if (stopped) return;
          // Re-establish the durable tail and reload authoritative state after
          // any transport/state-refresh failure. This avoids sitting on a
          // valid cursor with a stale local snapshot after recovery.
          cursor = undefined;
          setError(messageFor(err, 'Live social updates paused. Reconnecting…', 'Live social updates paused. Reconnecting…'));
          await new Promise<void>((resolve) => setTimeout(resolve, socialRetryDelayMs(failures)));
          failures += 1;
        }
      }
    };

    void run();
    return () => { stopped = true; };
  }, [ME, client, foreground, refresh, refreshAuthoritative, refreshMessages, refreshNetwork, refreshProfile]);

  const sendRequest = React.useCallback(
    async (toRiderId: string) => {
      try {
        const request = await client.sendFriendRequest(toRiderId);
        setOutgoingRequests((current) => appendUniqueFriendRequest(current, request));
      } catch (err) {
        throw new Error(messageFor(err, 'Couldn’t send that friend request.'));
      } finally {
        // A follow-up sync must not replace the submitted request outcome.
        void refreshNetwork().catch(() => undefined);
      }
    },
    [client, refreshNetwork],
  );

  // Keep the row in view while its action is pending. Do not refresh over
  // a failure: the rider should still see the request and be able to retry.
  const resolvingRequests = React.useRef(new Set<string>());
  const resolveRequest = React.useCallback(async (requestId: string, action: 'accept' | 'decline' | 'cancel') => {
    if (resolvingRequests.current.has(requestId)) return;
    resolvingRequests.current.add(requestId);
    try {
      if (action === 'accept') {
        const { friend } = await client.acceptFriendRequest(requestId);
        setFriends((current) => (current.some((item) => item.riderId === friend.riderId) ? current : [...current, friend]));
      } else if (action === 'decline') {
        await client.declineFriendRequest(requestId);
      } else {
        await client.cancelFriendRequest(requestId);
      }
      const setRequests = action === 'cancel' ? setOutgoingRequests : setIncomingRequests;
      setRequests((current) => current.filter((request) => request.id !== requestId));
      setError(null);
      void refreshNetwork().catch(() => undefined);
    } catch (err) {
      setError(messageFor(err, `Couldn’t ${action} that request.`));
    } finally {
      resolvingRequests.current.delete(requestId);
    }
  }, [client, refreshNetwork]);

  const accept = React.useCallback((requestId: string) => resolveRequest(requestId, 'accept'), [resolveRequest]);
  const decline = React.useCallback((requestId: string) => resolveRequest(requestId, 'decline'), [resolveRequest]);
  const cancel = React.useCallback((requestId: string) => resolveRequest(requestId, 'cancel'), [resolveRequest]);

  const remove = React.useCallback(
    async (friendId: string) => {
      try {
        await client.removeFriend(ME, friendId);
        setFriends((current) => current.filter((friend) => friend.riderId !== friendId));
        setError(null);
      } catch (err) {
        const message = messageFor(err, 'Couldn’t remove that friend.');
        setError(message);
        throw new Error(message);
      } finally {
        // Observe both background rejections and preserve the action result.
        void Promise.allSettled([refreshNetwork(), refreshMessages()]);
      }
    },
    [ME, client, refreshMessages, refreshNetwork],
  );

  const value = React.useMemo(
    () => ({
      friends,
      incomingRequests,
      outgoingRequests,
      requestProfiles,
      activityByRider,
      conversations,
      unreadMessageCount,
      socialRevision,
      friendProfileRevision,
      typingAtByRider,
      loading,
      error,
      refresh,
      setPresenceScreenVisible,
      refreshMessages,
      sendRequest,
      accept,
      decline,
      cancel,
      remove,
    }),
    [
      friends,
      incomingRequests,
      outgoingRequests,
      requestProfiles,
      activityByRider,
      conversations,
      unreadMessageCount,
      socialRevision,
      friendProfileRevision,
      typingAtByRider,
      loading,
      error,
      refresh,
      setPresenceScreenVisible,
      refreshMessages,
      sendRequest,
      accept,
      decline,
      cancel,
      remove,
    ],
  );

  return <FriendsContext.Provider value={value}>{children}</FriendsContext.Provider>;
}

export function useFriends(): FriendsContextValue {
  const ctx = React.useContext(FriendsContext);
  if (!ctx) throw new Error('useFriends() must be called within a FriendsProvider');
  return ctx;
}
