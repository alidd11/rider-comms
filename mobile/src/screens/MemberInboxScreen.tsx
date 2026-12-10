import * as React from 'react';
import { ActivityIndicator, AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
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
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [now, setNow] = React.useState(Date.now);
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const focus = React.useRef<object | null>(null);
  const pending = React.useRef<object | null>(null);

  const run = React.useCallback(async (id: string, task: (isCurrent: () => boolean) => Promise<void>, failure: string) => {
    const visit = focus.current;
    if (!riderId || !visit || pending.current === visit) return;
    const isCurrent = () => focus.current === visit;
    pending.current = visit;
    setBusy(id);
    setError(null);
    try {
      await task(isCurrent);
    } catch {
      if (isCurrent()) setError(failure);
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
  }, 'Couldn’t load your inbox. Try again.'), [client, run]);

  useFocusEffect(React.useCallback(() => {
    focus.current = {};
    setBusy(null);
    setNow(Date.now());
    void reload();
    return () => { focus.current = null; };
  }, [reload]));

  const markRead = (item: MemberInboxItem) => run(item.id, async (isCurrent) => {
    const receipt = await client.markMemberInboxRead(item.id);
    if (isCurrent()) setSnapshot((current) => current && {
      ...current,
      items: current.items.map((entry) => entry.id === item.id ? { ...entry, readAt: receipt.readAt } : entry),
    });
  }, 'Couldn’t mark the message as read. Try again.');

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
  const loading = Boolean(riderId) && !snapshot && !error;
  // Let native measure the full content, including large text and safe areas.
  // Allow for fractional layout rounding; an empty or short inbox stays still.
  const needsScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;

  return (
    <ScrollView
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
      <ScreenHeader title="Inbox" onBack={onBack} backLabel="Back to menu" />
      {riderId ? <Pressable accessibilityRole="button" onPress={onDecisions} style={({ pressed }) => [styles.action, pressed && pressedFeedback]}>
        <Text style={styles.actionText}>Decisions about your account</Text>
      </Pressable> : null}
      {snapshot && !error ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh inbox"
          accessibilityState={{ busy: busy === 'load', disabled: busy !== null }}
          disabled={busy !== null}
          style={({ pressed }) => [styles.action, pressed && pressedFeedback]}
          onPress={() => void reload()}
        >
          <Text style={styles.actionText}>{busy === 'load' ? 'Refreshing…' : 'Refresh'}</Text>
        </Pressable>
      ) : null}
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
      {snapshot ? (
        <>
          {items.length === 0 && !error ? <View style={[menuChrome.card, styles.card]}><Text style={styles.title}>No messages yet.</Text></View> : null}
          {items.map((item) => {
            const unread = item.readAt === null;
            const date = displayDate(item.startsAt);
            return (
              <View key={item.id} style={[menuChrome.card, styles.card]}>
                <Text style={styles.secondary}>{[item.kind === 'offer' ? 'Offer' : 'Update', date, unread ? 'Unread' : 'Read'].filter(Boolean).join(' · ')}</Text>
                <Text accessibilityRole="header" style={styles.title}>{item.title}</Text>
                <Text style={styles.body}>{item.body}</Text>
                {unread ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Mark ${item.title} as read`}
                    accessibilityState={{ disabled: busy !== null, busy: busy === item.id }}
                    disabled={busy !== null}
                    style={({ pressed }) => [styles.action, pressed && pressedFeedback]}
                    onPress={() => void markRead(item)}
                  >
                    <Text style={styles.actionText}>{busy === item.id ? 'Marking as read…' : 'Mark as read'}</Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { gap: spacing.md },
  card: { padding: spacing.md, gap: spacing.sm },
  title: { ...type.subheading, color: colors.textPrimary },
  body: { ...type.body, color: colors.textPrimary },
  secondary: { ...type.caption, color: colors.textSecondary },
  error: { ...type.body, color: colors.danger },
  action: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: MIN_TOUCH_TARGET },
  actionText: { ...type.button, color: colors.accentInk },
});
