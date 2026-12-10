import * as React from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect, usePreventRemove } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RootStackParamList } from '../navigation';
import { ApiError, type MemberInboxItem, type MemberInboxSnapshot } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ScreenHeader } from '../components/ScreenHeader';
import { menuChrome } from '../components/menuChrome';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, spacing, type } from '../theme';

type Props = NativeStackScreenProps<RootStackParamList, 'MemberInbox'>;

function displayDate(ms: number): string | null {
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: 'numeric',
  }) : null;
}

export function MemberInboxScreen({ navigation }: Props): React.JSX.Element {
  const { riderId, client } = useAuth();
  return <InboxContent key={riderId} riderId={riderId} client={client} onBack={navigation.goBack} onDecisions={() => navigation.navigate('DecisionNotices')} />;
}

function InboxContent({ riderId, client, onBack, onDecisions }: { riderId: string; client: ReturnType<typeof useAuth>['client']; onBack: () => void; onDecisions: () => void }) {
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = React.useState<MemberInboxSnapshot | null>(null);
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [readErrorId, setReadErrorId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(Date.now);
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const focus = React.useRef<object | null>(null);
  const pending = React.useRef<object | null>(null);

  const run = React.useCallback(async (id: string, task: (isCurrent: () => boolean) => Promise<void>, onFailure: () => void) => {
    const visit = focus.current;
    if (!riderId || !visit || pending.current === visit) return;
    const isCurrent = () => focus.current === visit;
    pending.current = visit;
    setBusy(id);
    setError(null);
    try {
      await task(isCurrent);
    } catch {
      if (isCurrent()) onFailure();
    } finally {
      if (pending.current === visit) pending.current = null;
      if (isCurrent()) setBusy(null);
    }
  }, [riderId]);

  const reload = React.useCallback(() => run('load', async (isCurrent) => {
    try {
      const loaded = await client.getMemberInbox();
      if (isCurrent()) setSnapshot(loaded);
    } catch (cause) {
      if (!(cause instanceof ApiError) || cause.status !== 404) throw cause;
      if (isCurrent()) {
        // An older service has no inbox endpoint. Keep a retry available for
        // a rollout, but don't show a stale preference as an actionable one.
        setSnapshot(null);
        setError('Inbox isn’t available on this version of the service yet.');
      }
    }
  }, () => setError('Couldn’t load your inbox. Try again.')), [client, run]);

  useFocusEffect(React.useCallback(() => {
    focus.current = {};
    setBusy(null);
    setNow(Date.now());
    void reload();
    return () => { focus.current = null; };
  }, [reload]));

  const markRead = (item: MemberInboxItem) => run(item.id, async (isCurrent) => {
    setReadErrorId(null);
    const receipt = await client.markMemberInboxRead(item.id);
    if (isCurrent()) setSnapshot((current) => current && {
      ...current,
      items: current.items.map((entry) => entry.id === item.id ? { ...entry, readAt: receipt.readAt } : entry),
    });
  }, () => setReadErrorId(item.id));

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

  const items = snapshot?.items.filter((item) => item.endsAt > now && (item.kind === 'update' || snapshot.offersEnabled)) ?? [];
  const detail = openId === null ? undefined : items.find((item) => item.id === openId);
  const closeMessage = React.useCallback(() => {
    setOpenId(null);
    setContentHeight(0);
  }, []);
  // The system back button/gesture should return to the list, not exit Inbox.
  usePreventRemove(Boolean(detail), closeMessage);
  React.useEffect(() => {
    if (openId !== null && !detail) closeMessage();
  }, [openId, detail, closeMessage]);

  const openMessage = (item: MemberInboxItem) => {
    setContentHeight(0);
    setOpenId(item.id);
    if (item.readAt === null) void markRead(item);
  };
  const loading = Boolean(riderId) && !snapshot && !error;
  // Let native measure the full content, including large text and safe areas.
  const needsScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;

  return (
    <ScrollView
      key={detail?.id ?? 'message-list'}
      testID="member-inbox-scroll"
      style={styles.screen}
      contentContainerStyle={[menuChrome.insetContent, styles.content, { paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.xl }]}
      contentInsetAdjustmentBehavior="never"
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      onContentSizeChange={(_width, height) => setContentHeight(height)}
      scrollEnabled={needsScroll}
      alwaysBounceVertical={false}
      alwaysBounceHorizontal={false}
      overScrollMode="auto"
    >
      {detail ? (
        <>
          <ScreenHeader title="Message" onBack={closeMessage} backLabel="Back to inbox" />
          <View style={[menuChrome.card, styles.card]}>
            <Text style={styles.secondary}>{messageContext(detail)}</Text>
            <Text accessibilityRole="header" style={styles.messageTitle}>{detail.title}</Text>
            <Text style={styles.body}>{detail.body}</Text>
            {readErrorId === detail.id && detail.readAt === null ? (
              <>
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>Couldn’t mark the message as read.</Text>
                <Pressable accessibilityRole="button" disabled={busy !== null} style={({ pressed }) => [styles.action, pressed && pressedFeedback]} onPress={() => void markRead(detail)}>
                  <Text style={styles.actionText}>Retry marking as read</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        </>
      ) : (
        <>
          <ScreenHeader title="Inbox" onBack={onBack} backLabel="Back to menu" action={snapshot && !error ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh inbox"
              accessibilityState={{ busy: busy === 'load', disabled: busy !== null }}
              disabled={busy !== null}
              style={({ pressed }) => [menuChrome.headerControl, pressed && pressedFeedback]}
              onPress={() => void reload()}
            >
              {busy === 'load' ? <ActivityIndicator color={colors.accent} accessible={false} /> : (
                <Ionicons name="refresh" size={20} color={colors.textPrimary} accessible={false} />
              )}
            </Pressable>
          ) : null} />
          {riderId ? <Pressable accessibilityRole="button" onPress={onDecisions} style={({ pressed }) => [styles.action, pressed && pressedFeedback]}>
            <Text style={styles.actionText}>Decisions about your account</Text>
          </Pressable> : null}
          {loading ? <ActivityIndicator color={colors.accent} accessibilityLabel="Loading inbox" /> : null}
          {!riderId ? <Text style={styles.secondary}>Sign in to view your inbox.</Text> : null}
          {error ? (
            <View style={[menuChrome.card, styles.card]}>
              <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
              <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy !== null }} disabled={busy !== null} style={({ pressed }) => [styles.action, pressed && pressedFeedback]} onPress={() => void reload()}>
                <Text style={styles.actionText}>Refresh inbox</Text>
              </Pressable>
            </View>
          ) : null}
          {snapshot && items.length === 0 && !error ? (
            <View style={[menuChrome.card, styles.card]}><Text style={styles.title}>No messages yet.</Text></View>
          ) : null}
          {items.length ? (
            <View style={menuChrome.card}>
              {items.map((item, index) => {
                const unread = item.readAt === null;
                const disabled = unread && busy !== null;
                const context = messageContext(item);
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title}, ${context}, ${unread ? 'Unread' : 'Read'}`}
                    accessibilityState={{ disabled, busy: busy === item.id }}
                    disabled={disabled}
                    onPress={() => openMessage(item)}
                    style={({ pressed }) => [styles.messageRow, index > 0 && styles.rowSeparator, pressed && pressedFeedback]}
                  >
                    <View accessible={false} style={[styles.statusDot, unread && styles.unreadDot]} />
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
  );
}

function messageContext(item: MemberInboxItem): string {
  const kind = item.kind === 'offer' ? 'Offer' : 'Update';
  const date = displayDate(item.startsAt);
  return date ? `${kind} · ${date}` : kind;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: spacing.md },
  card: { padding: spacing.md, gap: spacing.sm },
  title: { ...type.subheading, color: colors.textPrimary },
  messageTitle: { ...type.heading, color: colors.textPrimary },
  messageRow: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', padding: spacing.md, gap: spacing.sm },
  rowSeparator: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  statusDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: 'transparent' },
  unreadDot: { backgroundColor: colors.accentInk },
  unreadTitle: { fontWeight: '700' },
  rowCopy: { flex: 1, minWidth: 0, gap: spacing.xs },
  body: { ...type.body, color: colors.textPrimary },
  secondary: { ...type.caption, color: colors.textSecondary },
  error: { ...type.body, color: colors.danger },
  action: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: MIN_TOUCH_TARGET },
  actionText: { ...type.button, color: colors.accentInk },
});
