import { userFacingError } from '../errors/userFacingError';
import * as React from 'react';
import { RiderActionGlow, RiderStatusBanner, type RiderStatusTone } from '../components/RiderStatusBanner';
import {
  View,
  Text,
  TextInput,
  Pressable,
  FlatList,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Linking,
  ActivityIndicator,
  Alert,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Hideout } from '@rider-comms/shared';
import type { RootStackParamList } from '../navigation';
import { ApiError } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { colors, spacing, pressedFeedback } from '../theme';
import { styles } from './FriendChatScreen.styles';
import { menuChrome } from '../components/menuChrome';
import { MessageBubble } from './FriendChatMessageBubble';
import { isFriendChatMeetingPoint } from './FriendChatMeetingPoints';
import { PlanHideoutModal } from './PlanHideoutModal';
import { buildNavigationProviderUrl, openNavigationUrl } from '../navigationLinks';
import { formatMessageDay, startsNewDay } from '../friends/messageDay';
import { acknowledgeOptimisticMessage, mergeOlderMessagePage, reconcileMessageThread, type LocalDirectMessage } from '../friends/messageState';
import { useFriends } from '../friends/FriendsContext';
import { useSettings } from '../settings/SettingsContext';
import { navigationProviderLabel } from '../navigationPreference';
import { RiderAvatar } from '../components/RiderAvatar';
import { haptics } from '../haptics';
import { SkeletonBubbles } from '../components/SkeletonRows';
import { messageFollows } from '../chat/messageGrouping';
import * as Clipboard from 'expo-clipboard';
import { peerIsTyping, shouldSendTyping, TYPING_SHOW_MS } from '../chat/typing';

type Props = NativeStackScreenProps<RootStackParamList, 'FriendChat'>;

/**
 * A message as rendered locally: the optimistic echo needs a temp id and a
 * transient send status before (and possibly instead of) the server's copy
 * arrives — see handleSend below. Messages loaded from the backend never
 * carry `status`, so they render as sent by default.
 */
type LocalMessage = LocalDirectMessage;

function HideoutRow({
  hideout,
  onDelete,
  onOpen,
  currentRiderId,
  directionsFailed,
}: {
  hideout: Hideout;
  onDelete: (id: string) => void;
  onOpen: (hideout: Hideout) => void;
  currentRiderId: string;
  directionsFailed: boolean;
}): React.JSX.Element {
  const canDelete = hideout.createdBy === currentRiderId;
  return (
    <View style={styles.hideoutRow}>
      <MaterialCommunityIcons name="map-marker-radius" size={18} color={colors.accentInk} />
      <View style={styles.hideoutInfo}>
        <Text style={styles.hideoutName}>{hideout.name}</Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`Open directions to ${hideout.name}`}
          onPress={() => { onOpen(hideout); }}
          hitSlop={4}
        >
          {directionsFailed && <RiderActionGlow tone="error" testID="chat-directions-glow" />}
          <Text style={[styles.hideoutCoords, styles.hideoutCoordsLink]}>
            {hideout.lat.toFixed(4)}, {hideout.lon.toFixed(4)}
          </Text>
        </Pressable>
      </View>
      {canDelete && (
        <Pressable accessibilityRole="button" accessibilityLabel={`Delete meeting point ${hideout.name}`} onPress={() => onDelete(hideout.id)} hitSlop={8} style={({ pressed }) => [styles.hideoutDelete, pressed && pressedFeedback]}>
          <Ionicons name="trash-outline" size={18} color={colors.danger} />
        </Pressable>
      )}
    </View>
  );
}

export function FriendChatScreen(props: Props): React.JSX.Element {
  const { riderId: ownerId } = useAuth();
  return <FriendChatScreenContent key={JSON.stringify([ownerId, props.route.params.riderId])} {...props} />;
}

function FriendChatScreenContent({ route, navigation }: Props): React.JSX.Element {
  const { riderId, displayName, avatarId } = route.params;
  const { riderId: currentRiderId, client } = useAuth();
  const { refresh: refreshFriends, refreshMessages, socialRevision, typingAtByRider } = useFriends();
  const { navigationProvider, displayName: ownDisplayName, avatarId: ownAvatarId } = useSettings();
  const insets = useSafeAreaInsets();

  const [messages, setMessages] = React.useState<LocalMessage[]>([]);
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const sendingRef = React.useRef(false);
  const availabilityVersion = React.useRef(0);
  const retryingMessages = React.useRef(new Set<string>());
  const [keyboardVisible, setKeyboardVisible] = React.useState(false);
  React.useEffect(() => {
    if (Platform.OS !== 'ios') return undefined;
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const [loading, setLoading] = React.useState(true);
  const [loadingOlder, setLoadingOlder] = React.useState(false);
  const [nextCursor, setNextCursor] = React.useState<string | null>(null);
  const [peerReadThroughMessageId, setPeerReadThroughMessageId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [conversationUnavailable, setConversationUnavailable] = React.useState(false);
  const listRef = React.useRef<FlatList<LocalMessage>>(null);
  const focusedRef = React.useRef(false);
  const mounted = React.useRef(true);
  const readSequence = React.useRef(0);
  const headRequest = React.useRef(0);
  const olderRequest = React.useRef<number | null>(null);
  const appliedReceipt = React.useRef(0);
  const mutationVersion = React.useRef(0);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const applyReceipt = React.useCallback((request: number, receipt: string | null) => {
    if (request < appliedReceipt.current) return;
    appliedReceipt.current = request;
    setPeerReadThroughMessageId(receipt);
  }, []);
  const actionNoticeVersion = React.useRef(0);
  const [actionNotice, setActionNotice] = React.useState<{ tone: RiderStatusTone; message: string; hideoutId?: string } | null>(null);
  const dismissActionNotice = React.useCallback(() => {
    actionNoticeVersion.current += 1;
    setActionNotice(null);
  }, []);
  const beginActionNotice = React.useCallback((hideoutId?: string) => {
    dismissActionNotice();
    const version = actionNoticeVersion.current;
    return (title: string, detail: string, tone: RiderStatusTone = 'error') => {
      if (Platform.OS !== 'ios') Alert.alert(title, detail);
      else if (focusedRef.current && version === actionNoticeVersion.current) {
        setActionNotice({ tone, message: `${title}. ${detail}`, hideoutId });
      }
    };
  }, [dismissActionNotice]);
  const hasLoadedOlderRef = React.useRef(false);
  const preserveViewportOnNextContentChange = React.useRef(false);
  const lastTypingSentAt = React.useRef(0);
  const [now, setNow] = React.useState(() => Date.now());
  const peerTypingAt = typingAtByRider[riderId] ?? 0;
  const lastMessage = messages[messages.length - 1];
  const peerTyping = peerIsTyping(peerTypingAt, now, lastMessage?.fromRiderId === riderId ? lastMessage.createdAt : 0);
  // Re-render once the "typing…" window runs out.
  React.useEffect(() => {
    setNow(Date.now());
    if (!peerTypingAt) return undefined;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, peerTypingAt + TYPING_SHOW_MS - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [peerTypingAt]);

  const [hideouts, setHideouts] = React.useState<Hideout[]>([]);
  const [refreshing, setRefreshing] = React.useState(false);
  const refreshingRef = React.useRef(false);
  const hideoutRequestVersion = React.useRef(0);
  const [planOpen, setPlanOpen] = React.useState(false);

  const lockConversation = React.useCallback(() => {
    // Access denied or an out-of-scope response is not an offline cache hit.
    // Clear all displayed/optimistic content and fence older completions.
    availabilityVersion.current += 1;
    mutationVersion.current += 1;
    hasLoadedOlderRef.current = false;
    retryingMessages.current.clear();
    sendingRef.current = false;
    setSending(false);
    setMessages([]);
    hideoutRequestVersion.current += 1;
    setHideouts([]);
    setPlanOpen(false);
    dismissActionNotice();
    setDraft('');
    setNextCursor(null);
    setPeerReadThroughMessageId(null);
    setConversationUnavailable(true);
    setError('This conversation is no longer available.');
  }, [dismissActionNotice]);

  const handleDraftChange = React.useCallback((text: string) => {
    setDraft(text);
    if (!text.trim() || conversationUnavailable) return;
    const at = Date.now();
    if (!shouldSendTyping(lastTypingSentAt.current, at)) return;
    lastTypingSentAt.current = at;
    void client.sendTyping(riderId).catch(() => undefined);
  }, [client, conversationUnavailable, riderId]);

  const handleMessageOptions = React.useCallback((message: LocalMessage) => {
    if (conversationUnavailable) return;
    const availability = availabilityVersion.current;
    const currentAction = () => mounted.current && availabilityVersion.current === availability;
    haptics.select();
    const mine = message.fromRiderId === currentRiderId && !message.status;
    const copy = { text: 'Copy', onPress: () => {
      if (!currentAction()) return;
      const showResult = beginActionNotice();
      const copyFailed = () => showResult('Couldn’t copy the message', 'Try again.');
      void Clipboard.setStringAsync(message.text).then((copied) => {
        if (copied) haptics.success();
        else copyFailed();
      }, copyFailed);
    } };
    const remove = {
      text: 'Delete',
      style: 'destructive' as const,
      onPress: () => {
        if (!currentAction()) return;
        void client.deleteMessage(message.id).then(() => {
          if (!currentAction()) return;
          mutationVersion.current += 1;
          setMessages((current) => current.filter((entry) => entry.id !== message.id));
          void refreshMessages();
        }).catch(error => {
          if (!currentAction()) return;
          if (error instanceof ApiError && error.status === 403) lockConversation();
          else setError('Couldn’t delete the message. Try again.');
        });
      },
    };
    Alert.alert('Message', undefined, mine ? [copy, remove, { text: 'Cancel', style: 'cancel' }] : [copy, { text: 'Cancel', style: 'cancel' }]);
  }, [beginActionNotice, client, conversationUnavailable, currentRiderId, lockConversation, refreshMessages]);

  const loadMessages = React.useCallback(async (showLoading = false) => {
    const request = ++readSequence.current;
    headRequest.current = request;
    const version = mutationVersion.current;
    const ownsRequest = () => focusedRef.current && headRequest.current === request;
    const isCurrent = () => ownsRequest() && mutationVersion.current === version;
    if (showLoading) setLoading(true);
    try {
      const page = await client.getMessages(riderId, { limit: 100 });
      if (!isCurrent()) return;
      setMessages((current) => hasLoadedOlderRef.current
        ? mergeOlderMessagePage(current, page.messages)
        : reconcileMessageThread(current, page.messages));
      if (!hasLoadedOlderRef.current) setNextCursor(page.nextCursor);
      applyReceipt(request, page.peerReadThroughMessageId);
      setConversationUnavailable(false);
      setError(null);
      try {
        await client.markMessagesRead(riderId);
        if (isCurrent()) await refreshMessages();
      } catch (error) {
        if (isCurrent() && error instanceof ApiError && error.status === 403) lockConversation();
        // Other failures can be reconciled by the realtime provider on recovery.
      }
    } catch (err) {
      if (!isCurrent()) return;
      if (err instanceof ApiError && err.status === 403) {
        lockConversation();
      } else {
        setError('Couldn’t refresh messages. Check your connection and try again.');
      }
    } finally {
      if (ownsRequest()) setLoading(false);
    }
  }, [applyReceipt, client, lockConversation, refreshMessages, riderId]);

  const loadOlderMessages = React.useCallback(async () => {
    if (!nextCursor || olderRequest.current !== null) return;
    const request = ++readSequence.current;
    olderRequest.current = request;
    const version = mutationVersion.current;
    const ownsRequest = () => focusedRef.current && olderRequest.current === request;
    const isCurrent = () => ownsRequest() && mutationVersion.current === version;
    setLoadingOlder(true);
    try {
      const page = await client.getMessages(riderId, { before: nextCursor, limit: 100 });
      if (!isCurrent()) return;
      if (page.messages.length > 0) preserveViewportOnNextContentChange.current = true;
      hasLoadedOlderRef.current = true;
      setMessages((current) => mergeOlderMessagePage(current, page.messages));
      setNextCursor(page.nextCursor);
      applyReceipt(request, page.peerReadThroughMessageId);
      setConversationUnavailable(false);
      setError(null);
    } catch (err) {
      if (!isCurrent()) return;
      if (err instanceof ApiError && err.status === 403) {
        lockConversation();
      } else {
        setError('Couldn’t load older messages. Check your connection and try again.');
      }
    } finally {
      if (ownsRequest()) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
  }, [applyReceipt, client, lockConversation, nextCursor, riderId]);

  const loadHideouts = React.useCallback(async (showError = false) => {
    const version = ++hideoutRequestVersion.current;
    try {
      const { hideouts: fetched } = await client.getHideouts(currentRiderId);
      if (hideoutRequestVersion.current !== version) return true;
      setHideouts(fetched.filter((point) => isFriendChatMeetingPoint(point, currentRiderId, riderId)));
      return true;
    } catch {
      return !showError || hideoutRequestVersion.current !== version;
    }
  }, [client, currentRiderId, riderId]);

  useFocusEffect(
    React.useCallback(() => {
      focusedRef.current = true;
      setLoadingOlder(false);
      void loadMessages(true);
      void loadHideouts();
      return () => {
        focusedRef.current = false;
        headRequest.current = 0;
        olderRequest.current = null;
        hideoutRequestVersion.current += 1;
        dismissActionNotice();
      };
    }, [dismissActionNotice, loadMessages, loadHideouts])
  );

  React.useEffect(() => {
    if (socialRevision === 0 || !focusedRef.current) return;
    void loadMessages();
  }, [loadMessages, socialRevision]);

  const refreshConversation = React.useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setRefreshing(true);
    try {
      const [, meetingPointsLoaded] = await Promise.all([loadMessages(), loadHideouts(true)]);
      if (!meetingPointsLoaded) setError((current) => current ?? 'Couldn’t refresh meeting points. Pull down to try again.');
    } finally {
      refreshingRef.current = false;
      setRefreshing(false);
    }
  }, [loadHideouts, loadMessages]);

  // Optimistic local echo: the user's own message appears instantly with a
  // temp id/`pending` status, then is reconciled with the server's copy (or
  // flipped to `failed`, with tap-to-retry on that one bubble) rather than
  // waiting on a full loadMessages() round trip before it shows up at all.
  const handleSend = React.useCallback(async () => {
    const text = draft.trim();
    if (!text || conversationUnavailable || sendingRef.current) return;
    sendingRef.current = true;
    const availability = availabilityVersion.current;
    const current = () => mounted.current && availabilityVersion.current === availability;
    const tempId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setMessages((current) => [
      ...current,
      { id: tempId, fromRiderId: currentRiderId, toRiderId: riderId, text, createdAt: Date.now(), status: 'pending' },
    ]);
    setDraft('');
    setSending(true);
    try {
      // The temp id doubles as the client id, so a retry after a lost reply
      // can't post the message twice.
      const sent = await client.sendMessage(riderId, text, tempId);
      if (!current()) return;
      mutationVersion.current += 1;
      setMessages((current) => acknowledgeOptimisticMessage(current, tempId, sent));
      setError(null);
      haptics.tap();
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiError && error.status === 403) { lockConversation(); return; }
      setMessages((current) => current.map((m) => (m.id === tempId ? { ...m, status: 'failed' } : m)));
      haptics.warning();
    } finally {
      if (current()) { sendingRef.current = false; setSending(false); }
    }
  }, [client, conversationUnavailable, draft, riderId, currentRiderId, lockConversation]);

  const handleRetry = React.useCallback(
    async (localId: string) => {
      const target = messages.find((m) => m.id === localId);
      if (target?.status !== 'failed' || conversationUnavailable || retryingMessages.current.has(localId)) return;
      const availability = availabilityVersion.current;
      const current = () => mounted.current && availabilityVersion.current === availability;
      retryingMessages.current.add(localId);
      setMessages((current) => current.map((m) => (m.id === localId ? { ...m, status: 'pending' } : m)));
      try {
        const sent = await client.sendMessage(riderId, target.text, localId);
        if (!current()) return;
        mutationVersion.current += 1;
        setMessages((current) => acknowledgeOptimisticMessage(current, localId, sent));
      } catch (error) {
        if (!current()) return;
        if (error instanceof ApiError && error.status === 403) { lockConversation(); return; }
        setMessages((current) => current.map((m) => (m.id === localId ? { ...m, status: 'failed' } : m)));
      } finally {
        retryingMessages.current.delete(localId);
      }
    },
    [client, conversationUnavailable, lockConversation, messages, riderId]
  );

  const handleOpenHideout = React.useCallback(async (hideout: Hideout) => {
    const showResult = beginActionNotice(hideout.id);
    if (navigationProvider === 'in_app') {
      navigation.navigate('Tabs', {
        screen: 'Map',
        params: {
          segment: 'public',
          at: Date.now(),
          lat: hideout.lat,
          lon: hideout.lon,
          label: hideout.name,
        },
      });
      return;
    }

    const url = buildNavigationProviderUrl(
      { lat: hideout.lat, lon: hideout.lon, label: hideout.name },
      navigationProvider
    );
    if (!url) {
      showResult('Location unavailable', 'That shared location can’t be opened.');
      return;
    }

    if (!(await openNavigationUrl(url, Linking))) {
      showResult('Couldn’t open directions', `Couldn’t open ${navigationProviderLabel(navigationProvider)} on this device.`);
    }
  }, [beginActionNotice, navigation, navigationProvider]);

  const handleCreateHideout = React.useCallback(
    async (name: string, lat: number, lon: number) => {
      const point = await client.createHideout(name, lat, lon, [riderId]);
      hideoutRequestVersion.current += 1;
      setHideouts((current) => [point, ...current.filter((existing) => existing.id !== point.id)]);
    },
    [client, riderId]
  );

  const handleDeleteHideout = React.useCallback(
    async (hideoutId: string) => {
      try {
        await client.deleteHideout(hideoutId);
        hideoutRequestVersion.current += 1;
        setHideouts((current) => current.filter((point) => point.id !== hideoutId));
      } catch (err) {
        setError(userFacingError(err, 'Couldn’t delete that meeting point.'));
      }
    },
    [client]
  );

  const reportRider = React.useCallback((reason: 'harassment' | 'unsafe' | 'spam' | 'sexual' | 'other') => {
    const showResult = beginActionNotice();
    void client.reportRider(riderId, reason, 'Reported from the direct-message screen')
      .then(() => showResult('Report received', 'Thank you. Our team reviews reports within 24 hours and acts on anything that breaks the Community Guidelines.', 'positive'))
      .catch(() => showResult('Couldn’t send report', 'Try again when you have a connection.'));
  }, [beginActionNotice, client, riderId]);

  const openSafetyActions = React.useCallback(() => {
    Alert.alert('Safety options', `Choose what to do about ${displayName}.`, [
      { text: 'Report harassment', onPress: () => reportRider('harassment') },
      { text: 'Report unsafe behaviour', onPress: () => reportRider('unsafe') },
      { text: 'Block rider', style: 'destructive', onPress: () => {
        const showResult = beginActionNotice();
        void client.blockRider(riderId)
          .then(async () => { await refreshFriends(); navigation.goBack(); })
          .catch(() => showResult('Couldn’t block rider', 'Check your connection and try again.'));
      } },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [beginActionNotice, client, displayName, navigation, refreshFriends, reportRider, riderId]);

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to friends" onPress={() => navigation.goBack()} style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}>
          <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
        </Pressable>
        <RiderAvatar avatarId={avatarId} size={40} />
        <Text accessibilityRole="header" accessibilityLabel={displayName} numberOfLines={2} style={styles.headerName}>{displayName}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share a meeting point"
          disabled={conversationUnavailable}
          accessibilityState={{ disabled: conversationUnavailable }}
          onPress={() => setPlanOpen(true)}
          style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}
        >
          <MaterialCommunityIcons name="map-marker-plus-outline" size={20} color={colors.accentInk} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Report or block rider" onPress={openSafetyActions} style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}>
          <Ionicons name="shield-checkmark-outline" size={21} color={colors.textSecondary}/>
        </Pressable>
      </View>

      {error && (
        <RiderStatusBanner tone="error" message={error} action={conversationUnavailable ? undefined : {
          label: 'Retry loading conversation', text: 'Retry', onPress: () => void refreshConversation(),
        }} />
      )}

      {!error && actionNotice && (
        <RiderStatusBanner tone={actionNotice.tone} message={actionNotice.message}
          action={{ label: 'Dismiss chat message', text: 'Dismiss', onPress: dismissActionNotice }} />
      )}

      {!conversationUnavailable && hideouts.length > 0 && (
        <View style={styles.hideoutList}>
          {hideouts.map((h) => (
            <HideoutRow key={h.id} hideout={h} onDelete={handleDeleteHideout} onOpen={handleOpenHideout} currentRiderId={currentRiderId}
              directionsFailed={!error && actionNotice?.hideoutId === h.id} />
          ))}
        </View>
      )}

      <FlatList
        alwaysBounceVertical={false}
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
        ref={listRef} testID="friend-chat-thread"
        data={messages}
        keyExtractor={(m) => m.id}
        renderItem={({ item, index }) => {
          const newDay = startsNewDay(item.createdAt, messages[index - 1]?.createdAt);
          return (
            <>
              {newDay ? (
                <View style={styles.dayDivider}>
                  <View style={styles.dayRule} />
                  <Text style={styles.dayLabel} accessibilityRole="header">{formatMessageDay(item.createdAt)}</Text>
                  <View style={styles.dayRule} />
                </View>
              ) : null}
              <MessageBubble message={item} currentRiderId={currentRiderId}
                senderName={item.fromRiderId === currentRiderId ? ownDisplayName || 'You' : displayName}
                senderAvatarId={item.fromRiderId === currentRiderId ? ownAvatarId ?? null : avatarId}
                onRetry={handleRetry} readByPeer={item.id === peerReadThroughMessageId} follows={messageFollows(messages[index - 1], item, newDay)} onLongPress={handleMessageOptions} />
            </>
          );
        }}
        ListHeaderComponent={nextCursor ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={loadingOlder ? 'Loading older messages' : 'Load older messages'}
            style={({ pressed }) => [styles.loadOlderButton, pressed && pressedFeedback]}
            onPress={() => void loadOlderMessages()}
            disabled={loadingOlder}
          >
            {loadingOlder ? <ActivityIndicator color={colors.accentInk} size="small" /> : <Text style={styles.loadOlderText}>Load older messages</Text>}
          </Pressable>
        ) : undefined}
        contentContainerStyle={[styles.messageList, messages.length === 0 && styles.messageListEmpty]}
        refreshing={refreshing}
        onRefresh={() => void refreshConversation()}
        keyboardShouldPersistTaps="handled"
        inverted={false}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        onContentSizeChange={() => {
          if (messages.length === 0) return;
          if (preserveViewportOnNextContentChange.current) {
            preserveViewportOnNextContentChange.current = false;
            return;
          }
          listRef.current?.scrollToEnd({ animated: true });
        }}
        ListEmptyComponent={loading ? (
          <SkeletonBubbles label="Loading conversation" />
        ) : (
          <View style={styles.chatEmpty}>
            <Ionicons name="chatbubble-ellipses-outline" size={34} color={colors.textMuted} />
            <Text style={styles.chatEmptyTitle}>Start a private conversation</Text>
            <Text style={styles.chatEmptyText}>Messages in this thread are only available to you and {displayName}.</Text>
          </View>
        )}
      />

      {!conversationUnavailable && peerTyping ? (
        <Text style={styles.typingLabel} accessibilityLiveRegion="polite">{displayName} is typing…</Text>
      ) : null}
      <View style={[styles.composer, { paddingBottom: keyboardVisible ? spacing.sm : Math.max(insets.bottom, spacing.sm) }]}>
        <View style={styles.composerRail}>
          <TextInput
            style={styles.composerInput}
            placeholder="Message"
            placeholderTextColor={colors.textMuted}
            value={draft}
            onChangeText={handleDraftChange}
            editable={!conversationUnavailable}
            accessibilityState={{ disabled: conversationUnavailable }}
            multiline
            maxLength={1000}
            accessibilityLabel={`Message ${displayName}`}
          />
          <Pressable
            style={({ pressed }) => [
              styles.sendButton,
              pressed && draft.trim() && styles.sendButtonPressed,
              (!draft.trim() || sending || conversationUnavailable) && styles.sendButtonDisabled,
            ]}
            onPress={handleSend}
            disabled={!draft.trim() || sending || conversationUnavailable}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            accessibilityHint={sending ? 'Sending message' : undefined}
            accessibilityState={{ disabled: !draft.trim() || sending || conversationUnavailable, busy: sending }}
          >
            {sending ? (
              <ActivityIndicator color={colors.accentText} size="small" />
            ) : (
              <Ionicons name="send" size={18} color={colors.accentText} />
            )}
          </Pressable>
        </View>
      </View>

      <PlanHideoutModal
        visible={planOpen}
        onClose={() => setPlanOpen(false)}
        onCreate={handleCreateHideout}
      />
    </KeyboardAvoidingView>
  );
}
