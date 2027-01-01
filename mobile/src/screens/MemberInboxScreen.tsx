import * as React from 'react';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect, usePreventRemove } from '@react-navigation/native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../navigation';
import { ApiError, type MemberInboxItem, type MemberInboxSnapshot, type PrivateSupportCaseSummary } from '../api/client';
import { noticeDate, type DecisionNotice } from '../api/decisionNotices';
import { PrivateSupportInboxDetail } from './PrivateSupportInboxDetail';
import { DecisionNoticeAppeal } from './DecisionNoticeAppeal';
import { useAuth } from '../auth/AuthContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { menuChrome } from '../components/menuChrome';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, radii, spacing, type } from '../theme';

type InboxEntry = MemberInboxItem | { id: string; title: string; kind: 'decision'; startsAt: number; readAt: number | null; notice: DecisionNotice }
  | { id: string; title: string; kind: 'support'; startsAt: number; readAt: null };

const entryKey = (entry: InboxEntry) => (entry.kind === 'decision' ? 'decision:' : entry.kind === 'support' ? 'support:' : 'message:') + entry.id;

type Props = NativeStackScreenProps<RootStackParamList, 'MemberInbox'>;

function displayDate(ms: number): string | null {
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric',
  }) : null;
}

export function MemberInboxScreen({ navigation, route }: Props): React.JSX.Element {
  const { riderId, client } = useAuth();
  return <InboxContent key={riderId} riderId={riderId} client={client} onBack={navigation.goBack}
    rootBackLabel={route.params?.fromSupportLink ? 'Back to map' : 'Back to menu'} />;
}

function InboxContent({ riderId, client, onBack, rootBackLabel }: {
  riderId: string; client: ReturnType<typeof useAuth>['client']; onBack: () => void; rootBackLabel: string;
}) {
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = React.useState<MemberInboxSnapshot | null>(null);
  const [decisions, setDecisions] = React.useState<DecisionNotice[] | null>(null);
  const [decisionError, setDecisionError] = React.useState<string | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [supportError, setSupportError] = React.useState<string | null>(null);
  const supportEnabled = process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED === 'true';
  const [supportCases, setSupportCases] = React.useState<PrivateSupportCaseSummary[] | null>(null);
  // Receipts stay separate from the refreshed snapshot: a GET started
  // before a read acknowledgement can still return that item as unread.
  const [readStatus, setReadStatus] = React.useState<Record<string, number | 'pending' | 'failed'>>({});
  const pendingReads = React.useRef(new Set<string>());
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(Date.now);
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const focus = React.useRef<AbortController | null>(null);
  const pending = React.useRef<object | null>(null);

  const run = React.useCallback(async (id: string, task: (isCurrent: () => boolean, signal: AbortSignal) => Promise<void>, onFailure: () => void) => {
    const visit = focus.current;
    if (!riderId || !visit || pending.current === visit) return;
    const isCurrent = () => focus.current === visit;
    pending.current = visit;
    setBusy(id);
    setError(null);
    try {
      await task(isCurrent, visit.signal);
    } catch {
      if (isCurrent()) onFailure();
    } finally {
      if (pending.current === visit) pending.current = null;
      if (isCurrent()) setBusy(null);
    }
  }, [riderId]);

  const reload = React.useCallback((mode: 'load' | 'refresh' = 'load') => run(mode, async (isCurrent, signal) => {
    setDecisionError(null);
    setSupportError(null);
    await Promise.all([
      (async () => {
        try {
          const loaded = await client.getMemberInbox(signal);
          if (isCurrent()) setSnapshot(loaded);
        } catch (cause) {
          if (!isCurrent()) return;
          if (cause instanceof ApiError && cause.status === 404) {
            setSnapshot(null);
            setError('Inbox isn’t available on this version of the service yet.');
          } else {
            setError('Couldn’t load your inbox. Try again.');
          }
        }
      })(),
      (async () => {
        try {
          const loaded = await client.getDecisionNotices(signal);
          if (!isCurrent()) return;
          // A 404 means this older service does not provide decision notices.
          // It need not turn an otherwise working inbox into an error.
          setDecisions(loaded ?? []);
        } catch {
          if (isCurrent()) setDecisionError('Couldn’t load account decisions. Try again.');
        }
      })(),
      ...(supportEnabled ? [(async () => {
        try {
          const supported = await client.getPrivateSupportCases(signal);
          if (isCurrent()) setSupportCases(supported);
        } catch {
          if (isCurrent()) {
            setSupportCases([]);
            setSupportError('Couldn’t load private support updates. Try again.');
          }
        }
      })()] : []),
    ]);
  }, () => setError('Couldn’t load your inbox. Try again.')), [client, run, supportEnabled]);

  useFocusEffect(React.useCallback(() => {
    const visit = new AbortController();
    focus.current = visit;
    pendingReads.current.clear();
    setReadStatus((current) => Object.fromEntries(Object.entries(current).filter(([, status]) => status !== 'pending')));
    setBusy(null);
    setNow(Date.now());
    void reload();
    return () => { focus.current = null; visit.abort(); };
  }, [reload]));

  const markRead = async (item: InboxEntry) => {
    const visit = focus.current;
    const key = entryKey(item);
    if (!riderId || !visit || item.kind === 'support' || item.readAt !== null || pendingReads.current.has(key)) return;
    pendingReads.current.add(key);
    setReadStatus((current) => ({ ...current, [key]: 'pending' }));
    try {
      const readAt = item.kind === 'decision'
        ? await client.markDecisionRead(item.id, visit.signal).then(() => Date.now())
        : (await client.markMemberInboxRead(item.id, visit.signal)).readAt;
      if (focus.current === visit) setReadStatus((current) => ({ ...current, [key]: readAt }));
    } catch {
      if (focus.current === visit) setReadStatus((current) => ({ ...current, [key]: 'failed' }));
    } finally {
      if (focus.current === visit) pendingReads.current.delete(key);
    }
  };

  // Keep cached messages useful offline without showing expired content.
  // A single local timer is enough; no additional requests or polling.
  React.useEffect(() => {
    if (!snapshot) return;
    const nextExpiry = snapshot.items.reduce(
      (next, item) => item.endsAt > now ? Math.min(next, item.endsAt) : next,
      Infinity,
    );
    const timer = Number.isFinite(nextExpiry)
      ? setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, nextExpiry - Date.now())))
      : undefined;
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') setNow(Date.now());
    });
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      foreground.remove();
    };
  }, [now, snapshot]);

  const items: InboxEntry[] = [
    ...(snapshot?.items.filter((item) => item.endsAt > now && (item.kind === 'update' || snapshot.offersEnabled)) ?? []),
    ...(supportEnabled ? supportCases ?? [] : []).map(({ reference, updatedAt }) => ({ id: reference, title: 'Support update', kind: 'support' as const, startsAt: updatedAt, readAt: null })),
    ...(decisions?.map((notice) => ({ id: notice.id, title: notice.title, kind: 'decision' as const, startsAt: notice.createdAt, readAt: notice.readAt, notice })) ?? []),
  ].map((item) => {
    const receipt = readStatus[entryKey(item)];
    return item.kind !== 'support' && item.readAt === null && typeof receipt === 'number' ? { ...item, readAt: receipt } : item;
  }).sort((left, right) => right.startsAt - left.startsAt || entryKey(left).localeCompare(entryKey(right)));
  const detail = openId === null ? undefined : items.find((item) => entryKey(item) === openId);
  const closeMessage = React.useCallback(() => {
    setOpenId(null);
    setContentHeight(0);
  }, []);
  // The system back button/gesture should return to the list, not exit Inbox.
  usePreventRemove(Boolean(detail), closeMessage);
  React.useEffect(() => {
    if (openId !== null && !detail) closeMessage();
  }, [openId, detail, closeMessage]);

  const openMessage = (item: InboxEntry) => {
    setContentHeight(0);
    setOpenId(entryKey(item));
    if (item.kind !== 'support' && item.readAt === null) void markRead(item);
  };
  const loading = Boolean(riderId) && busy !== 'refresh' && ((!snapshot && !error) || (!decisions && !decisionError)
    || (supportEnabled && !supportCases && !supportError));
  const empty = Boolean(riderId && snapshot && decisions && (!supportEnabled || supportCases)
    && items.length === 0 && !error && !decisionError && !supportError);
  // Let native measure the full content, including large text and safe areas.
  const needsScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;

  const canRefresh = Boolean(riderId) && !detail;

  return (
    <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' && (detail?.kind === 'decision' || detail?.kind === 'support') ? 'padding' : undefined}>
      <View testID="member-inbox-fixed-header" style={[menuChrome.insetContent, { paddingTop: insets.top + spacing.sm }]}>
        <ScreenHeader title={detail ? 'Message' : 'Inbox'} onBack={detail ? closeMessage : onBack}
          backLabel={detail ? 'Back to inbox' : rootBackLabel} />
      </View>
      <ScrollView
        key={detail ? entryKey(detail) : 'message-list'}
        testID="member-inbox-scroll"
        style={styles.screen}
        contentContainerStyle={[menuChrome.insetContent, styles.content, !detail && empty && styles.emptyContent, { paddingBottom: insets.bottom + spacing.xl }]}
        contentInsetAdjustmentBehavior="never"
        onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        scrollEnabled={canRefresh || needsScroll}
        keyboardShouldPersistTaps="handled"
        // Short iOS lists need a small vertical pull for native refresh; message details do not.
        alwaysBounceVertical={canRefresh}
        refreshControl={canRefresh ? (
          <RefreshControl
            accessibilityLabel="Refresh inbox"
            enabled={busy === null || busy === 'refresh'}
            refreshing={busy === 'refresh'}
            onRefresh={() => void reload('refresh')}
            tintColor={colors.accent}
            colors={[colors.accent]}
          />
        ) : undefined}
        alwaysBounceHorizontal={false}
        overScrollMode="auto"
      >
        {detail ? (
          <>
            <View style={[menuChrome.card, styles.card]}>
              <Text style={styles.secondary}>{messageContext(detail)}</Text>
              <Text accessibilityRole="header" style={styles.messageTitle}>{detail.title}</Text>
              {detail.kind === 'decision' ? (
                <DecisionNoticeAppeal notice={detail.notice} client={client} signal={focus.current?.signal}
                  onAppealed={() => setDecisions((current) => current?.map((notice) =>
                    notice.id === detail.id ? { ...notice, appealed: true } : notice) ?? null)} />
              ) : detail.kind === 'support' ? <PrivateSupportInboxDetail key={detail.id} client={client} reference={detail.id} />
                : <Text style={styles.body}>{detail.body}</Text>}
              {readStatus[entryKey(detail)] === 'failed' && detail.readAt === null ? (
                <RiderStatusBanner tone="error" message="Couldn’t mark the message as read."
                  action={{ label: 'Retry marking as read', text: 'Retry marking as read',
                    onPress: () => void markRead(detail) }} />
              ) : null}
            </View>
          </>
        ) : (
          <>
            {loading ? <ActivityIndicator color={colors.accentInk} accessibilityLabel="Loading inbox" /> : null}
            {!riderId ? <Text style={styles.secondary}>Sign in to view your inbox.</Text> : null}
            {error || decisionError || supportError ? (
              <RiderStatusBanner tone="error" message={[error, decisionError, supportError].filter(Boolean).join(' ')}
                action={{ label: 'Refresh inbox', text: 'Refresh inbox', disabled: busy !== null,
                  onPress: () => void reload() }} />
            ) : null}
            {empty ? (
              <View style={styles.emptyState} testID="member-inbox-empty">
                <View style={styles.emptyIconBadge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Ionicons name="mail-outline" size={32} color={colors.accentInk} accessible={false} />
                </View>
                <Text accessibilityRole="header" style={styles.emptyTitle}>No messages yet.</Text>
                <Text style={styles.emptyText}>Updates and account messages will appear here.</Text>
              </View>
            ) : null}
            {items.length ? (
              <View style={menuChrome.card}>
                {items.map((item, index) => {
                  const unread = item.kind !== 'support' && item.readAt === null;
                  const context = messageContext(item);
                  return (
                    <Pressable
                      key={entryKey(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`${item.title}, ${context}${item.kind === 'support' ? '' : unread ? ', Unread' : ', Read'}`}
                      accessibilityState={{ busy: readStatus[entryKey(item)] === 'pending' }}
                      onPress={() => openMessage(item)}
                      style={({ pressed }) => [styles.messageRow, index > 0 && styles.rowSeparator, pressed && pressedFeedback]}
                    >
                      <View style={[styles.messageIconBadge, unread && styles.unreadIconBadge]}
                        accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                        <Ionicons name={messageIcon(item)} size={22} color={unread ? colors.accentInk : colors.textSecondary} accessible={false} />
                        {unread ? <View style={styles.unreadDot} accessible={false} /> : null}
                      </View>
                      <View style={styles.rowCopy}>
                        <Text style={[styles.title, unread && styles.unreadTitle]}>{item.title}</Text>
                        <Text style={styles.secondary}>{context}{unread ? ' · Unread' : ''}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} accessible={false} />
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function messageIcon(item: InboxEntry): React.ComponentProps<typeof Ionicons>['name'] {
  switch (item.kind) {
    case 'decision': return 'shield-checkmark-outline';
    case 'support': return 'chatbubble-ellipses-outline';
    case 'offer': return 'pricetag-outline';
    default: return 'mail-outline';
  }
}

function messageContext(item: InboxEntry): string {
  if (item.kind === 'decision') return `Account decision · ${noticeDate(item.startsAt)}`;
  const kind = item.kind === 'offer' ? 'Offer' : item.kind === 'support' ? 'Private support' : 'Update';
  const date = displayDate(item.startsAt);
  return date ? `${kind} · ${date}` : kind;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: spacing.md },
  card: { padding: spacing.md, gap: spacing.sm },
  emptyContent: { flexGrow: 1 },
  emptyState: {
    flexGrow: 1, width: '100%', maxWidth: 320, alignSelf: 'center',
    alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    paddingVertical: spacing.xxl, paddingHorizontal: spacing.sm,
  },
  emptyIconBadge: {
    width: 64, height: 64, borderRadius: radii.xl, backgroundColor: colors.accentSoft,
    alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm,
  },
  emptyTitle: { ...type.heading, color: colors.textPrimary, textAlign: 'center' },
  emptyText: { ...type.body, color: colors.textSecondary, textAlign: 'center' },
  title: { ...type.subheading, color: colors.textPrimary },
  messageTitle: { ...type.heading, color: colors.textPrimary },
  messageRow: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', padding: spacing.md, gap: spacing.md },
  rowSeparator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  messageIconBadge: {
    position: 'relative', width: 40, height: 40, borderRadius: radii.md,
    backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center',
  },
  unreadIconBadge: { backgroundColor: colors.accentSoft },
  unreadDot: {
    position: 'absolute', top: -2, right: -2, width: 11, height: 11,
    borderRadius: radii.pill, borderWidth: 2, borderColor: colors.surface, backgroundColor: colors.accentInk,
  },
  unreadTitle: { fontWeight: '700' },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  body: { ...type.body, color: colors.textPrimary },
  secondary: { ...type.caption, color: colors.textSecondary },
});
