import * as React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { FriendRequest, FriendSummary, SocialEvent, SocialEventPage } from '@rider-comms/shared';
import { ApiError } from '../../src/api/client';
import type { RiderCommsClient } from '../../src/api/client';
import { FriendsProvider, useFriends } from '../../src/friends/FriendsContext';

const ME = 'me';

let mockAuthValue: { riderId: string; client: Partial<RiderCommsClient> } | null = null;
jest.mock('../../src/auth/AuthContext', () => ({
  useAuth: () => mockAuthValue,
}));

const mockRefreshProfile = jest.fn();
jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({ refreshProfile: mockRefreshProfile }),
}));

function friend(riderId: string): FriendSummary {
  return { riderId, displayName: riderId, handle: `@${riderId}`, avatarId: 'default' };
}

function friendRequest(id: string, fromRiderId: string, toRiderId: string): FriendRequest {
  return { id, fromRiderId, toRiderId, status: 'pending', createdAt: 0 };
}

function socialEvent(type: SocialEvent['type'], actorRiderId: string, entityId = 'x'): SocialEvent {
  return { cursor: 'unused', type, actorRiderId, entityId, createdAt: 0 };
}

function page(events: SocialEvent[], cursor: string): SocialEventPage {
  return { events, cursor, hasMore: false };
}

/**
 * client.getSocialEvents() drives an infinite long-poll loop in the
 * provider. Rather than let a resolved mock spin that loop as fast as
 * microtasks allow, every call returns a promise this helper controls, so
 * the loop always blocks on the latest call until the test explicitly
 * settles it.
 */
function deferredSocialEvents() {
  const pending: Array<{ args: unknown; resolve: (page: SocialEventPage) => void; reject: (error: unknown) => void }> = [];
  const getSocialEvents = jest.fn((...args: unknown[]) => new Promise<SocialEventPage>((resolve, reject) => {
    pending.push({ args, resolve, reject });
  }));
  async function resolveNext(result: SocialEventPage): Promise<void> {
    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    const call = pending.shift()!;
    await act(async () => { call.resolve(result); });
  }
  async function rejectNext(error: unknown): Promise<void> {
    await waitFor(() => expect(pending.length).toBeGreaterThan(0));
    const call = pending.shift()!;
    await act(async () => { call.reject(error); });
  }
  return { getSocialEvents, resolveNext, rejectNext };
}

async function renderFriends(client: Partial<RiderCommsClient>) {
  mockAuthValue = { riderId: ME, client };
  return renderHook(() => useFriends(), {
    wrapper: ({ children }) => <FriendsProvider>{children}</FriendsProvider>,
  });
}

function baseClient(overrides: Partial<RiderCommsClient> = {}): Partial<RiderCommsClient> {
  return {
    getFriendActivity: jest.fn(async () => ({ activity: [] })),
    getFriends: jest.fn(async () => ({ friends: [], nextCursor: null })),
    getFriendRequests: jest.fn(async () => ({ incoming: [], outgoing: [], profiles: {}, nextCursor: null })),
    getConversations: jest.fn(async () => ({ conversations: [], nextCursor: null })),
    getUnreadMessageCount: jest.fn(async () => ({ unreadCount: 0 })),
    ...overrides,
  };
}

beforeEach(() => {
  mockRefreshProfile.mockReset().mockResolvedValue(undefined);
});

test('loads friends, requests, and conversations on mount', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const client = baseClient({
    getFriends: jest.fn(async () => ({ friends: [friend('a')], nextCursor: null })),
    getSocialEvents,
  });
  const { result } = await renderFriends(client);

  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.friends).toEqual([friend('a')]);
  expect(client.getFriendActivity).not.toHaveBeenCalled();
});

test('establishes a baseline cursor and bumps both revisions', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.loading).toBe(false));

  await resolveNext(page([], 'c1'));

  await waitFor(() => expect(result.current.socialRevision).toBe(1));
  expect(result.current.friendProfileRevision).toBe(1);
  expect(mockRefreshProfile).toHaveBeenCalled();
});

// The mount effect's own refresh() and the baseline handshake's explicit
// refreshAuthoritative() each independently call refreshNetwork/refreshMessages
// (see refreshAuthoritativeSocialSnapshot), so every network/message client
// method is already at 2 calls by the time a baseline settles -- these tests
// capture that count and assert deltas from it, rather than hardcoding it.

test('a friend_request event refreshes the network but not messages', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  await renderFriends(client);
  await resolveNext(page([], 'c1'));
  await waitFor(() => expect(client.getFriends).toHaveBeenCalled());
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;
  const conversationsBefore = (client.getConversations as jest.Mock).mock.calls.length;

  await resolveNext(page([socialEvent('friend_request', 'friend-1')], 'c2'));

  await waitFor(() => expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore + 1));
  expect(client.getConversations).toHaveBeenCalledTimes(conversationsBefore);
});

test('a typing event records when the friend typed, and their message clears it', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  const { result } = await renderFriends(client);
  await resolveNext(page([], 'c1'));
  await waitFor(() => expect(result.current.socialRevision).toBe(1));

  await resolveNext(page([socialEvent('typing', 'friend-1')], 'c2'));
  await waitFor(() => expect(result.current.typingAtByRider['friend-1']).toBeGreaterThan(0));

  await resolveNext(page([socialEvent('message', 'friend-1')], 'c3'));
  await waitFor(() => expect(result.current.typingAtByRider['friend-1']).toBe(0));
});

test('a message event refreshes messages and bumps the open-chat revision', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  const { result } = await renderFriends(client);
  await resolveNext(page([], 'c1'));
  await waitFor(() => expect(result.current.socialRevision).toBe(1));
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;
  const conversationsBefore = (client.getConversations as jest.Mock).mock.calls.length;

  await resolveNext(page([socialEvent('message', 'friend-1')], 'c2'));

  await waitFor(() => expect(client.getConversations).toHaveBeenCalledTimes(conversationsBefore + 1));
  expect(result.current.socialRevision).toBe(2);
  expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore);
});

test('a social_refresh profile event from another rider refreshes the network and invalidates their profile', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  const { result } = await renderFriends(client);
  await resolveNext(page([], 'c1'));
  await waitFor(() => expect(client.getFriends).toHaveBeenCalled());
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;

  await resolveNext(page([socialEvent('social_refresh', 'friend-1', 'profile')], 'c2'));

  await waitFor(() => expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore + 1));
  await waitFor(() => expect(result.current.friendProfileRevision).toBe(2));
});

test('a social_refresh profile event about this rider refreshes their own settings profile instead', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  await renderFriends(client);
  await resolveNext(page([], 'c1'));
  await waitFor(() => expect(mockRefreshProfile).toHaveBeenCalledTimes(1));
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;

  await resolveNext(page([socialEvent('social_refresh', ME, 'profile')], 'c2'));

  await waitFor(() => expect(mockRefreshProfile).toHaveBeenCalledTimes(2));
  expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore);
});

test('recovers from a long-poll failure by rebaselining after a short delay', async () => {
  jest.useFakeTimers();
  try {
    const { getSocialEvents, resolveNext, rejectNext } = deferredSocialEvents();
    const client = baseClient({ getSocialEvents });
    const { result } = await renderFriends(client);
    await resolveNext(page([], 'c1'));
    await waitFor(() => expect(result.current.error).toBeNull());

    // An ApiError with a code the friendly-message map doesn't recognize
    // falls through to the fallback text below; so does a dropped connection.
    await rejectNext(new ApiError(500, { error: 'server_error' }));
    await waitFor(() => expect(result.current.error).toBe('Live social updates paused. Reconnecting…'));

    await act(async () => {
      jest.advanceTimersByTime(2_000);
    });
    await resolveNext(page([], 'c2'));

    await waitFor(() => expect(result.current.error).toBeNull());
  } finally {
    jest.useRealTimers();
  }
});

test('waits longer after each failed retry, and starts fast again once one succeeds', async () => {
  jest.useFakeTimers();
  const random = jest.spyOn(Math, 'random').mockReturnValue(1);
  try {
    const { getSocialEvents, resolveNext, rejectNext } = deferredSocialEvents();
    const client = baseClient({ getSocialEvents });
    const { result } = await renderFriends(client);
    await resolveNext(page([], 'c1'));
    await waitFor(() => expect(result.current.error).toBeNull());

    await rejectNext(new ApiError(500, { error: 'server_error' }));
    await act(async () => { jest.advanceTimersByTime(2_000); });
    // The retry rebaselines and fails again: the next wait doubles.
    await rejectNext(new ApiError(500, { error: 'server_error' }));
    const callsAfterSecondFailure = getSocialEvents.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(3_999); });
    expect(getSocialEvents.mock.calls.length).toBe(callsAfterSecondFailure);
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(getSocialEvents.mock.calls.length).toBe(callsAfterSecondFailure + 1);

    await resolveNext(page([], 'c2'));
    await waitFor(() => expect(result.current.error).toBeNull());
  } finally {
    random.mockRestore();
    jest.useRealTimers();
  }
});

test('sendRequest appends the new outgoing request and refreshes the network', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const request = friendRequest('r1', ME, 'friend-1');
  const client = baseClient({
    getSocialEvents,
    // The finally block's fire-and-forget refreshNetwork() re-fetches
    // getFriendRequests() before this test can observe anything -- matching
    // its return value to the just-sent request (as a real server would,
    // having already recorded it) rather than the empty default keeps the
    // assertion about the final settled state, not a transient one.
    getFriendRequests: jest.fn(async () => ({ incoming: [], outgoing: [request], profiles: {}, nextCursor: null })),
    sendFriendRequest: jest.fn(async () => request),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.loading).toBe(false));
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;

  await act(async () => {
    await result.current.sendRequest('friend-1');
  });

  expect(result.current.outgoingRequests).toEqual([request]);
  await waitFor(() => expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore + 1));
});

test('sendRequest surfaces a specific message and still refreshes the network on failure', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const client = baseClient({
    getSocialEvents,
    sendFriendRequest: jest.fn(async () => { throw new ApiError(409, { error: 'already_friends' }); }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.loading).toBe(false));
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;

  await expect(act(async () => {
    await result.current.sendRequest('friend-1');
  })).rejects.toThrow('You are already friends with this rider.');

  await waitFor(() => expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore + 1));
});

test('sendRequest with no answer from the server points to the connection, never raw error text', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const client = baseClient({
    getSocialEvents,
    sendFriendRequest: jest.fn(async () => { throw new Error('Network request failed'); }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.loading).toBe(false));

  await expect(act(async () => {
    await result.current.sendRequest('friend-1');
  })).rejects.toThrow('Couldn’t send that friend request. Check your connection and try again.');
});

test('accept keeps the request visible until confirmation and ignores duplicate actions', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const request = friendRequest('r1', 'friend-1', ME);
  let confirm!: (value: { friend: FriendSummary }) => void;
  const client = baseClient({
    getSocialEvents,
    getFriendRequests: jest.fn()
      .mockImplementationOnce(async () => ({ incoming: [request], outgoing: [], profiles: {}, nextCursor: null }))
      .mockImplementation(async () => ({ incoming: [], outgoing: [], profiles: {}, nextCursor: null })),
    getFriends: jest.fn()
      .mockImplementationOnce(async () => ({ friends: [], nextCursor: null }))
      .mockImplementation(async () => ({ friends: [friend('friend-1')], nextCursor: null })),
    acceptFriendRequest: jest.fn(() => new Promise((yes) => { confirm = yes; })),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.incomingRequests).toHaveLength(1));

  let pending!: Promise<void>;
  await act(async () => {
    pending = result.current.accept('r1');
    await result.current.accept('r1');
  });
  expect(client.acceptFriendRequest).toHaveBeenCalledTimes(1);
  expect(result.current.incomingRequests).toEqual([request]);
  await act(async () => { confirm({ friend: friend('friend-1') }); await pending; });

  await waitFor(() => expect(result.current.friends).toEqual([friend('friend-1')]));
  expect(result.current.incomingRequests).toEqual([]);
});

test('accept sets the error banner on failure and leaves the request pending', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const request = friendRequest('r1', 'friend-1', ME);
  const client = baseClient({
    getSocialEvents,
    getFriendRequests: jest.fn(async () => ({ incoming: [request], outgoing: [], profiles: {}, nextCursor: null })),
    acceptFriendRequest: jest.fn(async () => { throw new ApiError(500, { error: 'server_error' }); }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.incomingRequests).toHaveLength(1));

  await act(async () => {
    await result.current.accept('r1');
  });

  await waitFor(() => expect(result.current.error).toBe('Couldn’t accept that request.'));
  expect(result.current.incomingRequests).toEqual([request]);
});

test('remove re-throws a specific message and sets the error banner on failure', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const client = baseClient({
    getSocialEvents,
    getFriends: jest.fn(async () => ({ friends: [friend('friend-1')], nextCursor: null })),
    removeFriend: jest.fn(async () => { throw new ApiError(500, { error: 'server_error' }); }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.friends).toEqual([friend('friend-1')]));
  const conversationsBefore = (client.getConversations as jest.Mock).mock.calls.length;

  // Catching the rejection inside act()'s own callback (rather than letting
  // act() itself reject via `.rejects.toThrow`) lets React flush the
  // setError() call that happens just before the throw -- act() only
  // guarantees a full flush when its callback resolves normally.
  let thrown: unknown;
  await act(async () => {
    try {
      await result.current.remove('friend-1');
    } catch (err) {
      thrown = err;
    }
  });

  expect(thrown).toBeInstanceOf(Error);
  expect((thrown as Error).message).toBe('Couldn’t remove that friend.');
  expect(result.current.error).toBe('Couldn’t remove that friend.');
  // remove() only filters `friends` locally after a successful removeFriend
  // call, so on failure the list is untouched (still whatever getFriends()
  // returns) rather than optimistically cleared.
  expect(result.current.friends).toEqual([friend('friend-1')]);
  await waitFor(() => expect(client.getConversations).toHaveBeenCalledTimes(conversationsBefore + 1));
});

test('presence fetches immediately on focus and every 30s only while visible and foregrounded', async () => {
  jest.useFakeTimers();
  AppState.currentState = 'active';
  try {
    const { getSocialEvents, resolveNext } = deferredSocialEvents();
    const getFriendActivity = jest.fn().mockResolvedValue({
      activity: [{ riderId: 'a', online: true, lastSeenAt: 10 }],
    });
    const client = baseClient({ getSocialEvents, getFriendActivity });
    const { result } = await renderFriends(client);
    const advance = async (ms: number) => act(async () => { jest.advanceTimersByTime(ms); });
    await advance(60_000);
    await resolveNext(page([], 'c1'));
    expect(getFriendActivity).not.toHaveBeenCalled();
    expect(getSocialEvents).toHaveBeenCalledWith(expect.objectContaining({ after: 'c1' }));

    await act(async () => { result.current.setPresenceScreenVisible(true); });
    expect(getFriendActivity).toHaveBeenCalledTimes(1);
    expect(result.current.activityByRider.a?.online).toBe(true);
    await advance(29_999);
    expect(getFriendActivity).toHaveBeenCalledTimes(1);
    getFriendActivity.mockRejectedValueOnce(new Error('offline'));
    await advance(1);
    expect(getFriendActivity).toHaveBeenCalledTimes(2);
    expect(result.current.activityByRider.a?.online).toBe(true);

    const [, listener] = (AppState.addEventListener as jest.Mock).mock.calls.filter(([type]) => type === 'change').at(-1)!;
    await act(async () => { listener('background'); });
    await advance(60_000);
    expect(getFriendActivity).toHaveBeenCalledTimes(2);
    await act(async () => { listener('active'); });
    expect(getFriendActivity).toHaveBeenCalledTimes(3);
    await act(async () => { result.current.setPresenceScreenVisible(false); });
    await advance(60_000);
    expect(getFriendActivity).toHaveBeenCalledTimes(3);
  } finally {
    AppState.currentState = 'active';
    jest.useRealTimers();
  }
});

test('does not overlap a slow presence request or apply it after leaving Friends', async () => {
  jest.useFakeTimers();
  try {
    const { getSocialEvents } = deferredSocialEvents();
    let resolveActivity!: (snapshot: Awaited<ReturnType<RiderCommsClient['getFriendActivity']>>) => void;
    const getFriendActivity = jest.fn(() => new Promise<Awaited<ReturnType<RiderCommsClient['getFriendActivity']>>>((resolve) => {
      resolveActivity = resolve;
    }));
    const { result } = await renderFriends(baseClient({ getSocialEvents, getFriendActivity }));
    await act(async () => { result.current.setPresenceScreenVisible(true); });
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(getFriendActivity).toHaveBeenCalledTimes(1);
    await act(async () => { result.current.setPresenceScreenVisible(false); });
    await act(async () => { resolveActivity({ activity: [{ riderId: 'late', online: true, lastSeenAt: 10 }] }); });
    expect(result.current.activityByRider).toEqual({});
  } finally {
    jest.useRealTimers();
  }
});

test('shows a plain load error when the first refresh fails, never the raw error text', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const client = baseClient({
    getSocialEvents,
    getFriends: jest.fn(async () => { throw new Error('socket closed'); }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.error).toBe('Couldn’t load friends. Check your connection and try again.');

  const other = baseClient({
    getSocialEvents: deferredSocialEvents().getSocialEvents,
    getFriends: jest.fn(async () => { throw 'not an error'; }),
  });
  const second = await renderFriends(other);
  await waitFor(() => expect(second.result.current.loading).toBe(false));
  expect(second.result.current.error).toBe('Couldn’t load friends. Check your connection and try again.');
});

test('drains every page of a multi-page event batch before refreshing', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  await renderFriends(client);
  await resolveNext(page([], 'c1'));
  await waitFor(() => expect(client.getFriends).toHaveBeenCalled());
  const friendsBefore = (client.getFriends as jest.Mock).mock.calls.length;

  await resolveNext({ events: [], cursor: 'c2', hasMore: true });
  await resolveNext(page([socialEvent('friend_request', 'friend-1')], 'c3'));

  await waitFor(() => expect(client.getFriends).toHaveBeenCalledTimes(friendsBefore + 1));
  expect(getSocialEvents).toHaveBeenCalledWith({ after: 'c2', waitMs: 0, limit: 100 });
});

test('decline and cancel report the server outcome', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const incoming = friendRequest('in1', 'friend-1', ME);
  const outgoing = friendRequest('out1', ME, 'friend-2');
  const declineFriendRequest = jest.fn(async () => ({}));
  const cancelFriendRequest = jest.fn(async () => ({}));
  const client = baseClient({
    getSocialEvents,
    getFriendRequests: jest.fn(async () => ({ incoming: [incoming], outgoing: [outgoing], profiles: {}, nextCursor: null })),
    declineFriendRequest,
    cancelFriendRequest,
  } as Partial<RiderCommsClient>);
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.incomingRequests).toHaveLength(1));

  await act(async () => { await result.current.decline('in1'); });
  await act(async () => { await result.current.cancel('out1'); });
  expect(declineFriendRequest).toHaveBeenCalledWith('in1');
  expect(cancelFriendRequest).toHaveBeenCalledWith('out1');
  expect(result.current.error).toBeNull();

  declineFriendRequest.mockRejectedValueOnce(new ApiError(429, { error: 'rate_limited' }));
  await act(async () => { await result.current.decline('in1'); });
  await waitFor(() => expect(result.current.error).toBe('Too many requests. Wait a moment and try again.'));

  cancelFriendRequest.mockRejectedValueOnce(new ApiError(500, { error: 'server_error' }));
  await act(async () => { await result.current.cancel('out1'); });
  await waitFor(() => expect(result.current.error).toBe('Couldn’t cancel that request.'));

  declineFriendRequest.mockRejectedValueOnce(new ApiError(500, { error: 'server_error' }));
  await act(async () => { await result.current.decline('in1'); });
  await waitFor(() => expect(result.current.error).toBe('Couldn’t decline that request.'));
});

test('remove drops the friend locally once the server confirms it', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const removeFriend = jest.fn(async () => ({}));
  const client = baseClient({
    getSocialEvents,
    getFriends: jest.fn(async () => ({ friends: [friend('friend-1')], nextCursor: null })),
    removeFriend,
  } as Partial<RiderCommsClient>);
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.friends).toEqual([friend('friend-1')]));
  (client.getFriends as jest.Mock).mockResolvedValue({ friends: [], nextCursor: null });

  await act(async () => { await result.current.remove('friend-1'); });

  expect(removeFriend).toHaveBeenCalledWith(ME, 'friend-1');
  expect(result.current.friends).toEqual([]);
  expect(result.current.error).toBeNull();
});

test('stops live updates while the app is in the background, and catches up when it returns', async () => {
  const { getSocialEvents, resolveNext } = deferredSocialEvents();
  const client = baseClient({ getSocialEvents });
  AppState.currentState = 'background';
  try {
    await renderFriends(client);
    await act(async () => {});
    expect(getSocialEvents).not.toHaveBeenCalled();

    const listeners = (AppState.addEventListener as jest.Mock).mock.calls.filter(([type]) => type === 'change');
    await act(async () => { for (const [, listener] of listeners) (listener as (state: string) => void)('active'); });
    // Back in the foreground: a fresh baseline, then the full refresh.
    await resolveNext(page([], 'c1'));
    expect(getSocialEvents).toHaveBeenCalledWith({ waitMs: 0, limit: 100 });
    await waitFor(() => expect(client.getFriends).toHaveBeenCalled());
  } finally {
    AppState.currentState = 'active';
  }
});

test('failed background reconciliation does not turn successful add, cancel or remove into a rejected action', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const request = friendRequest('sent', ME, 'friend-1');
  const client = baseClient({
    getSocialEvents,
    sendFriendRequest: jest.fn().mockResolvedValue(request),
    cancelFriendRequest: jest.fn().mockResolvedValue({}),
    removeFriend: jest.fn().mockResolvedValue({}),
    getFriends: jest.fn().mockResolvedValue({ friends: [friend('friend-1')], nextCursor: null }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.loading).toBe(false));
  (client.getFriends as jest.Mock).mockRejectedValue(new Error('background list unavailable'));
  (client.getConversations as jest.Mock).mockRejectedValue(new Error('background messages unavailable'));

  await act(async () => { await result.current.sendRequest('friend-1'); });
  expect(result.current.outgoingRequests).toEqual([request]);
  await act(async () => { await result.current.cancel(request.id); });
  expect(result.current.outgoingRequests).toEqual([]);
  await act(async () => { await result.current.remove('friend-1'); });
  expect(result.current.friends).toEqual([]);
  expect(result.current.error).toBeNull();
});

test('a pre-accept snapshot resolving last cannot restore a handled request', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const waiting = friendRequest('req', 'accepted', ME);
  const snapshot = { incoming: [waiting], outgoing: [], profiles: {}, nextCursor: null };
  const getFriendRequests = jest.fn<ReturnType<RiderCommsClient['getFriendRequests']>, Parameters<RiderCommsClient['getFriendRequests']>>();
  getFriendRequests.mockResolvedValueOnce(snapshot);
  let completeOld!: (value: typeof snapshot) => void;
  getFriendRequests.mockImplementationOnce(() => new Promise(resolve => { completeOld = resolve; }));
  getFriendRequests.mockResolvedValue({ ...snapshot, incoming: [] });
  const client = baseClient({
    getSocialEvents, getFriendRequests,
    acceptFriendRequest: jest.fn(async () => ({ friend: friend('accepted') })),
    getFriends: jest.fn().mockResolvedValueOnce({ friends: [], nextCursor: null })
      .mockResolvedValueOnce({ friends: [], nextCursor: null })
      .mockResolvedValue({ friends: [friend('accepted')], nextCursor: null }),
  });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.incomingRequests).toEqual([waiting]));
  let earlier!: Promise<void>;
  await act(async () => { earlier = result.current.refresh(); });
  await act(async () => { await result.current.accept(waiting.id); });
  await act(async () => { completeOld(snapshot); await earlier; });
  expect(result.current.incomingRequests).toEqual([]);
  expect(result.current.friends).toEqual([friend('accepted')]);
});

test('a superseded message snapshot cannot restore its conversations or unread count', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const prior: Awaited<ReturnType<RiderCommsClient['getConversations']>> = {
    conversations: [{ friend: friend('old'), lastMessage: {} as never, unreadCount: 3 }], nextCursor: null,
  };
  const empty = { conversations: [], nextCursor: null };
  const getConversations = jest.fn<ReturnType<RiderCommsClient['getConversations']>, Parameters<RiderCommsClient['getConversations']>>().mockResolvedValueOnce(empty);
  const getUnreadMessageCount = jest.fn<ReturnType<RiderCommsClient['getUnreadMessageCount']>, Parameters<RiderCommsClient['getUnreadMessageCount']>>().mockResolvedValueOnce({ unreadCount: 0 });
  let completeOld!: (value: typeof prior) => void;
  getConversations.mockImplementationOnce(() => new Promise(resolve => { completeOld = resolve; })).mockResolvedValue(empty);
  getUnreadMessageCount.mockResolvedValueOnce({ unreadCount: 3 }).mockResolvedValue({ unreadCount: 0 });
  const { result } = await renderFriends(baseClient({ getSocialEvents, getConversations, getUnreadMessageCount }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  let earlier!: Promise<void>;
  await act(async () => { earlier = result.current.refreshMessages(); });
  await act(async () => { await result.current.refreshMessages(); });
  await act(async () => { completeOld(prior); await earlier; });
  expect(result.current.conversations).toEqual([]);
  expect(result.current.unreadMessageCount).toBe(0);
});

test('an old account refresh cannot repopulate Friends after the current account changes', async () => {
  const original = baseClient({ getSocialEvents: deferredSocialEvents().getSocialEvents });
  const { result, rerender } = await renderFriends(original);
  await waitFor(() => expect(result.current.loading).toBe(false));
  const getFriends = jest.mocked(original.getFriends!);
  let completeOld!: (value: Awaited<ReturnType<RiderCommsClient['getFriends']>>) => void;
  getFriends.mockImplementationOnce(() => new Promise(resolve => { completeOld = resolve; }));
  let oldRefresh!: Promise<void>;
  await act(async () => { oldRefresh = result.current.refresh(); });
  mockAuthValue = {
    riderId: 'different-rider',
    client: baseClient({
      getSocialEvents: deferredSocialEvents().getSocialEvents,
      getFriends: jest.fn(async () => ({ friends: [friend('current')], nextCursor: null })),
    }),
  };
  await rerender(undefined);
  await waitFor(() => expect(result.current.friends).toEqual([friend('current')]));
  await act(async () => { completeOld({ friends: [friend('previous')], nextCursor: null }); await oldRefresh; });
  expect(result.current.friends).toEqual([friend('current')]);
});

test('denied or cyclic conversation pages clear the prior private inbox snapshot', async () => {
  const { getSocialEvents } = deferredSocialEvents();
  const summary = { friend: friend('peer'), lastMessage: { id: 'm1', fromRiderId: 'peer', toRiderId: ME, text: 'Private preview', createdAt: 1 }, unreadCount: 1 };
  const getConversations = jest.fn(async () => ({ conversations: [summary], nextCursor: null as string | null }));
  const client = baseClient({ getSocialEvents, getConversations, getUnreadMessageCount: jest.fn(async () => ({ unreadCount: 1 })) });
  const { result } = await renderFriends(client);
  await waitFor(() => expect(result.current.conversations).toEqual([summary]));
  getConversations.mockRejectedValueOnce(new ApiError(403, { error: 'message_scope_mismatch' }));
  await act(async () => { await expect(result.current.refreshMessages()).rejects.toBeInstanceOf(ApiError); });
  expect(result.current.conversations).toEqual([]);
  expect(result.current.unreadMessageCount).toBe(0);
  await act(async () => { await result.current.refreshMessages(); });
  expect(result.current.conversations).toEqual([summary]);
  getConversations.mockResolvedValueOnce({ conversations: [summary], nextCursor: 'a' })
    .mockResolvedValueOnce({ conversations: [summary], nextCursor: 'b' })
    .mockResolvedValueOnce({ conversations: [summary], nextCursor: 'a' });
  await act(async () => { await expect(result.current.refreshMessages()).rejects.toBeInstanceOf(ApiError); });
  expect(result.current.conversations).toEqual([]);
  expect(result.current.unreadMessageCount).toBe(0);
});
