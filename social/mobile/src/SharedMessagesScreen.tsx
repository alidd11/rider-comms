import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { ScrollViewInstance } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from './styles';
import { IdentityAvatar } from './IdentityAvatar';
import { handleWithAt } from './identityDisplay';
import { AccountApiError, accountErrorMessage } from './authClient';
import type { DirectMessage, RiderAccountClient, RiderProfile, SharedConversation, SharedFriend } from './authClient';

type Props = {
  ownRiderId: string;
  emailVerified: boolean;
  client: RiderAccountClient;
  conversations: readonly SharedConversation[];
  friends: readonly SharedFriend[];
  profiles: Readonly<Record<string, RiderProfile>>;
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onMoreConversations?: () => void;
  onMoreFriends?: () => void;
  moreLoading?: boolean;
  partial?: boolean;
};
const isAccessDenied = (error: unknown) => error instanceof AccountApiError && [401, 403, 404].includes(error.status);
const messageText = (error: unknown, verified: boolean): string => {
  if (error instanceof AccountApiError) {
    if ((error.code === 'not_verified' || (error.status === 403 && !verified)))
      return 'Verify your email to message riders.';
    if (error.code === 'blocked') return 'You can’t message this rider.';
    if (error.code === 'not_friends') return 'You can only message your Rider Comms friends.';
    if (error.code === 'objectionable_content') return 'That message can’t be sent.';
    if (error.status === 429) return 'Too many attempts. Try again in a few minutes.';
  }
  return accountErrorMessage(error);
};
/** Uses the existing direct-message API and Rider Comms friendships. Not a Social inbox. */
export function SharedMessagesScreen({
  ownRiderId, emailVerified, client, conversations, friends, profiles,
  loading, error, onRefresh, onMoreConversations, onMoreFriends, moreLoading, partial,
}: Props) {
  const [active, setActive] = useState<string | null>(null);
  const [thread, setThread] = useState<DirectMessage[]>([]);
  const [threadOwner, setThreadOwner] = useState<string | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [threadError, setThreadError] = useState<string | null>(null);
  const [threadLoadFailed, setThreadLoadFailed] = useState(false);
  const [threadAttempt, setThreadAttempt] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [olderLoading, setOlderLoading] = useState(false);
  const olderPending = useRef(false);
  const latestPending = useRef(false);
  const nearBottom = useRef(true);
  const contentHeight = useRef(0);
  const scrollY = useRef(0);
  const olderAnchor = useRef<{ height: number; offset: number } | null>(null);
  const requestId = useRef(0);
  const accessDenied = useRef(false);
  const draftPeer = useRef<string | null>(null);
  const threadRef = useRef(thread);
  useEffect(() => { threadRef.current = thread; }, [thread]);
  const messageScrollRef = useRef<ScrollViewInstance>(null);
  const scrollToLatestRef = useRef(false);
  const otherFriends = friends.filter(person =>
    !conversations.some(entry => entry.friend.riderId === person.riderId)
  );

  const friend = (riderId: string): SharedFriend | undefined =>
    friends.find(item => item.riderId === riderId) ||
    conversations.find(item => item.friend.riderId === riderId)?.friend;
  const display = (riderId: string): { displayName: string; handle: string; avatarId?: string } => {
    const profile = profiles[riderId], known = friend(riderId);
    return {
      displayName: profile?.displayName || known?.displayName || 'Rider',
      handle: profile?.handle || known?.handle || '',
      avatarId: profile?.avatarId || known?.avatarId,
    };
  };

  useEffect(() => {
    if (!active || loading) return;
    const stillAvailable = friends.some(item => item.riderId === active) ||
      conversations.some(item => item.friend.riderId === active);
    if (!error && (stillAvailable || partial)) return;
    // A refresh can revoke friendship access or fail while the server state
    // has changed. Close the old thread rather than displaying stale private
    // messages or allowing another send based on an outdated relationship.
    requestId.current += 1;
    setActive(null);
    setThread([]);
    setThreadOwner(null);
    setDraft('');
  }, [active, loading, error, friends, conversations, partial]);

  function revokeThread(cause: unknown) {
    // Invalidate all pending loads/sends before clearing the cached conversation.
    requestId.current += 1;
    accessDenied.current = true;
    threadRef.current = [];
    setThread([]);
    setThreadOwner(null);
    setCursor(null);
    setDraft('');
    setThreadError(messageText(cause, emailVerified));
    setThreadLoadFailed(true);
    setThreadLoading(false);
    setSending(false);
    setOlderLoading(false);
    latestPending.current = false;
    olderPending.current = false;
    olderAnchor.current = null;
  }

  useEffect(() => {
    // Prevent a slow response from an older thread from appearing under a
    // newly selected rider. No credentials, message bodies or request URLs logged.
    const id = ++requestId.current;
    accessDenied.current = false;
    if (!active) {
      draftPeer.current = null;
      setThreadOwner(null);
      setThread([]);
      setThreadError(null);
      setThreadLoadFailed(false);
      setThreadLoading(false);
      setSending(false);
      return;
    }
    // Clear the previous rider's messages before loading the next thread.
    // A delayed response must never appear beneath another rider's name.
    setThreadOwner(null);
    setThread([]);
    setThreadLoading(true);
    setSending(false);
    setThreadError(null);
    setThreadLoadFailed(false);
    if (draftPeer.current !== active) setDraft('');
    draftPeer.current = active;
    threadRef.current = [];
    scrollToLatestRef.current = true;
    nearBottom.current = true;
    olderAnchor.current = null;
    setCursor(null);
    olderPending.current = false;
    latestPending.current = false;
    setOlderLoading(false);
    const currentRider = active;
    const visible = () => Platform.OS === 'web'
      ? typeof document !== 'undefined' && document.visibilityState === 'visible'
      : AppState.currentState === 'active';

    async function loadLatest(initial = false) {
      if (requestId.current !== id || accessDenied.current || latestPending.current || olderPending.current || (!initial && !visible())) return;
      latestPending.current = true;
      try {
        const page = await client.messageThread(currentRider);
        const messages = [...page.messages];
        const known = new Set(threadRef.current.map(message => message.id));
        let before = page.nextCursor;
        // Catch up after a long suspension without losing a burst larger than one page.
        while (!initial && known.size && before && !messages.some(message => known.has(message.id))) {
          const older = await client.messageThread(currentRider, before);
          if (requestId.current !== id) return;
          messages.unshift(...older.messages);
          before = older.nextCursor;
        }
        if (requestId.current !== id) return;
        scrollToLatestRef.current = initial || nearBottom.current;
        setThread(previous => initial ? messages : [...new Map(
          [...previous, ...messages].map(message => [message.id, message]),
        ).values()].sort((a, b) => a.createdAt - b.createdAt));
        if (initial || !known.size) setCursor(page.nextCursor);
        setThreadOwner(currentRider);
        setThreadLoadFailed(false);
        setThreadError(null);
        if (visible()) void client.markMessagesRead(currentRider).catch(() => undefined);
      } catch (cause) {
        if (requestId.current !== id) return;
        if (isAccessDenied(cause)) revokeThread(cause);
        else {
          setThreadError(messageText(cause, emailVerified));
          setThreadLoadFailed(true);
        }
      } finally {
        if (requestId.current === id) {
          latestPending.current = false;
          setThreadLoading(false);
        }
      }
    }
    void loadLatest(true);
    const timer = setInterval(() => void loadLatest(), 5000);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void loadLatest();
    });
    const resumed = () => { if (visible()) void loadLatest(); };
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.addEventListener('visibilitychange', resumed);
    return () => {
      requestId.current += 1;
      clearInterval(timer);
      subscription.remove();
      if (Platform.OS === 'web' && typeof document !== 'undefined') document.removeEventListener('visibilitychange', resumed);
    };
  }, [active, client, emailVerified, threadAttempt]);

  async function loadOlder() {
    if (!active || !cursor || accessDenied.current || olderPending.current || latestPending.current) return;
    const id = requestId.current;
    olderPending.current = true;
    setOlderLoading(true);
    setThreadError(null);
    try {
      const page = await client.messageThread(active, cursor);
      if (id !== requestId.current) return;
      olderAnchor.current = { height: contentHeight.current, offset: scrollY.current };
      scrollToLatestRef.current = false;
      setThread(previous => [...new Map([...page.messages, ...previous].map(message => [message.id, message])).values()]);
      setCursor(page.nextCursor);
    } catch (cause) {
      if (id === requestId.current) {
        if (isAccessDenied(cause)) revokeThread(cause);
        else setThreadError(messageText(cause, emailVerified));
      }
    } finally {
      if (id === requestId.current) {
        olderPending.current = false;
        setOlderLoading(false);
      }
    }
  }

  async function send(): Promise<void> {
    if (!active || sending || !emailVerified || threadLoadFailed || threadLoading || accessDenied.current) return;
    const message = draft.trim();
    if (message.length < 1 || message.length > 1000) {
      setThreadError('Enter a message between 1 and 1,000 characters.');
      return;
    }
    // If the rider navigates to a different conversation while a send is
    // in flight, never insert the old rider's message/error into that thread.
    const threadRequestId = requestId.current;
    const recipientId = active;
    setSending(true); setThreadError(null);
    try {
      const sent = await client.sendMessage(recipientId, message);
      if (requestId.current !== threadRequestId) return;
      scrollToLatestRef.current = true;
      setThread(previous => previous.some(item => item.id === sent.id) ? previous : [...previous, sent]);
      setThreadOwner(recipientId);
      setDraft('');
      void onRefresh();
    } catch (cause) {
      if (requestId.current === threadRequestId) {
        if (isAccessDenied(cause)) revokeThread(cause);
        else setThreadError(messageText(cause, emailVerified));
      }
    } finally {
      if (requestId.current === threadRequestId) setSending(false);
    }
  }

  if (active) {
    const rider = display(active);
    // Prevent a single render frame of a previous rider's private messages
    // before the active-thread effect has a chance to clear its state.
    const visibleThread = threadOwner === active ? thread : [];
    return <View testID="shared-message-thread" style={{ flex: 1, minHeight: 0, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingBottom: 8,
        borderBottomWidth: 1, borderColor: C.border }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to conversations"
          onPress={() => setActive(null)} style={{ width: 42, height: 44,
            justifyContent: 'center', alignItems: 'center' }}>
          <Ionicons name="chevron-back" color={C.ink} size={25}/>
        </Pressable>
        <IdentityAvatar name={rider.displayName} avatarId={rider.avatarId} size={38}/>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ color: C.ink, fontWeight: '800', fontSize: 15 }}>{rider.displayName}</Text>
          {rider.handle ? <Text style={s.small}>{handleWithAt(rider.handle)}</Text> : null}
        </View>
      </View>
      <ScrollView ref={messageScrollRef} testID="shared-message-bubbles"
        style={{ flex: 1, minHeight: 0 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingVertical: 12, gap: 10 }}
        onScroll={event => {
          const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
          scrollY.current = contentOffset.y;
          nearBottom.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 100;
        }}
        scrollEventThrottle={100}
        onContentSizeChange={(_, height) => {
          contentHeight.current = height;
          if (olderAnchor.current) {
            const anchor = olderAnchor.current;
            olderAnchor.current = null;
            messageScrollRef.current?.scrollTo({ y: Math.max(0, height - anchor.height + anchor.offset), animated: false });
          } else if (scrollToLatestRef.current) {
            scrollToLatestRef.current = false;
            messageScrollRef.current?.scrollToEnd({ animated: false });
          }
        }}
        showsVerticalScrollIndicator={false}>
        {cursor ? <Pressable accessibilityRole="button" accessibilityLabel="Load older messages"
          disabled={olderLoading} onPress={() => void loadOlder()} style={s.ghost}>
          <Text style={s.ghostText}>{olderLoading ? 'Loading…' : 'Older messages'}</Text>
        </Pressable> : null}
        {threadLoading ? <ActivityIndicator color={C.accent}/> : null}
        {!threadLoading && !threadError && threadOwner === active && !visibleThread.length ? <Text style={s.muted}>
          No messages yet.
        </Text> : null}
        {visibleThread.map(item => {
          const mine = item.fromRiderId === ownRiderId;
          return <View key={item.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start',
            maxWidth: '84%', borderRadius: 19, paddingHorizontal: 15,
            paddingVertical: 11, backgroundColor: mine ? C.accentDark : C.card }}>
            <Text style={{ color: C.ink, fontSize: 14, lineHeight: 20 }}>{item.text}</Text>
          </View>;
        })}
      </ScrollView>
      {threadError ? <View style={{ gap: 8, paddingHorizontal: 6 }}>
        <Text accessibilityRole="alert" style={{ color: C.danger,
          fontSize: 13, lineHeight: 19 }}>{threadError}</Text>
        {threadLoadFailed ? <Pressable accessibilityRole="button"
          accessibilityLabel="Retry loading messages"
          accessibilityState={{ disabled: threadLoading }} disabled={threadLoading} onPress={() => setThreadAttempt(count => count + 1)}
          style={{ alignSelf: 'flex-start', minHeight: 44, minWidth: 100,
            justifyContent: 'center', flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Ionicons name="refresh" size={17} color={C.accent}/>
          <Text style={{ color: C.accent, fontSize: 14, fontWeight: '800' }}>Try again</Text>
        </Pressable> : null}
      </View> : null}
      {!emailVerified ? <Text style={{ color: C.muted, fontSize: 12 }}>
        Verify your email to message riders.
      </Text> : null}
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end',
        paddingTop: 9, paddingBottom: 7, borderTopWidth: 1, borderTopColor: C.card }}>
        <TextInput accessibilityLabel="Write a message"
          value={draft} onChangeText={setDraft} editable={emailVerified && !sending && !threadLoading && !threadLoadFailed}
          placeholder="Message" placeholderTextColor={C.muted} multiline maxLength={1000}
          style={[s.input, { flex: 1, minHeight: 48, maxHeight: 118,
            fontSize: 16, textAlignVertical: 'top', borderBottomWidth: 0,
            borderRadius: 22, backgroundColor: C.panel, paddingHorizontal: 15,
            paddingVertical: 12 }]}/>
        <Pressable accessibilityRole="button" accessibilityLabel="Send message"
          accessibilityState={{ disabled: !emailVerified || sending || threadLoading || threadLoadFailed || !draft.trim() || draft.trim().length > 1000 }}
          disabled={!emailVerified || sending || threadLoading || threadLoadFailed || !draft.trim() || draft.trim().length > 1000}
          onPress={() => void send()}
          style={{ width: 46, height: 46, borderRadius: 23,
            alignItems: 'center', justifyContent: 'center',
            backgroundColor: C.accent, opacity: !emailVerified || sending || threadLoading || threadLoadFailed || !draft.trim() || draft.trim().length > 1000 ? 0.45 : 1 }}>
          <Ionicons name="arrow-up" color={C.accentText} size={22}/>
        </Pressable>
      </View>
    </View>;
  }
  return <View testID="shared-message-inbox" style={{ flex: 1, minHeight: 0, gap: 10 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={[s.title, { fontSize: 27, letterSpacing: -0.8 }]}>Messages</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh shared messages"
        accessibilityState={{ disabled: loading }} disabled={loading} onPress={() => void onRefresh()}
        style={{ width: 44, height: 44, borderRadius: 22,
          backgroundColor: C.panel, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="refresh" size={20} color={loading ? C.muted : C.ink}/>
      </Pressable>
    </View>
    {error ? <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 12 }}>{error}</Text> : null}
    {!emailVerified ? <Text style={{ color: C.muted, fontSize: 12 }}>
      Verify your email to message riders.
    </Text> : null}
    <ScrollView style={{ flex: 1, minHeight: 0 }} showsVerticalScrollIndicator={false}
      contentContainerStyle={{ gap: 2, paddingBottom: 20, flexGrow: 1 }}>
      {!loading && !error && !conversations.length ? <View testID="messages-empty-visual"
        style={{ alignItems: 'center', justifyContent: 'center', minHeight: 285,
          flexGrow: otherFriends.length === 0 ? 1 : 0,
          paddingVertical: 35, paddingHorizontal: 15, gap: 13 }}>
        <View style={{ width: 80, height: 80, borderRadius: 28,
          backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="chatbubbles-outline" color={C.accent} size={36}/>
        </View>
        <Text style={[s.cardHeading, { fontSize: 20, fontWeight: '900',
          letterSpacing: -0.4 }]}>No conversations yet</Text>
        <Text style={[s.small, { textAlign: 'center', maxWidth: 290,
          fontSize: 14, lineHeight: 21 }]}>
          Private chats with your Rider Comms friends will appear here.
        </Text>
      </View> : null}
      {conversations.map(entry => {
        const riderId = entry.friend.riderId;
        const rider = display(riderId);
        return <Pressable key={riderId} accessibilityRole="button"
          accessibilityLabel={'Open conversation with ' + rider.displayName}
          onPress={() => setActive(riderId)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 13,
            paddingVertical: 13, minHeight: 76, borderBottomWidth: 1,
            borderColor: C.border }}>
          <IdentityAvatar name={rider.displayName} avatarId={rider.avatarId} size={48}/>
          <View style={{ flex: 1, gap: 5 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: C.ink, fontSize: 15, fontWeight: '800' }}>{rider.displayName}</Text>
              {entry.unreadCount > 0 ? <Text style={{ color: C.accent, fontSize: 12 }}>
                {entry.unreadCount} new
              </Text> : null}
            </View>
            <Text numberOfLines={1} style={s.muted}>{entry.lastMessage.text}</Text>
          </View>
          <Ionicons name="chevron-forward" color={C.muted} size={17}/>
        </Pressable>;
      })}
      {!loading && !error && otherFriends.length > 0 ? <View testID="message-start-friends"
        style={{ paddingTop: 20, gap: 6 }}>
        <Text style={{ color: C.ink, fontSize: 16, fontWeight: '800', paddingBottom: 6 }}>
          Start a message
        </Text>
        <Text style={{ color: C.muted, fontSize: 13, lineHeight: 19, paddingBottom: 8 }}>
          Message someone you’re already friends with on Rider Comms.
        </Text>
        {otherFriends.map(person => {
          const { displayName: name, avatarId } = display(person.riderId);
          return <Pressable key={person.riderId} accessibilityRole="button"
            accessibilityLabel={'Start conversation with ' + name}
            onPress={() => setActive(person.riderId)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12,
              minHeight: 58, paddingVertical: 8, borderBottomWidth: 1, borderColor: C.border }}>
            <IdentityAvatar name={name} avatarId={avatarId} size={42}/>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ color: C.ink, fontWeight: '700', fontSize: 15 }}>{name}</Text>
              {person.handle ? <Text style={s.small}>{handleWithAt(person.handle)}</Text> : null}
            </View>
            <Ionicons name="chatbubble-ellipses-outline" size={22} color={C.accent}/>
          </Pressable>;
        })}
      </View> : null}
      {onMoreConversations ? <Pressable accessibilityRole="button" disabled={moreLoading}
        onPress={onMoreConversations} style={s.ghost}><Text style={s.ghostText}>More conversations</Text></Pressable> : null}
      {onMoreFriends ? <Pressable accessibilityRole="button" disabled={moreLoading}
        onPress={onMoreFriends} style={s.ghost}><Text style={s.ghostText}>More friends</Text></Pressable> : null}
    </ScrollView>
  </View>;
}
