import * as React from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { RiderActionGlow, RiderStatusBanner } from '../components/RiderStatusBanner';
import type { BlockedRider, RiderCommsClient } from '../api/client';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type, pressedFeedback } from '../theme';

type BlockedClient = Pick<RiderCommsClient, 'getBlockedRiders' | 'unblockRider'>;
type BlockedSnapshot = { client: BlockedClient; riders: BlockedRider[] | null; error: string | null };

/** Settings → Communication → Blocked riders: review and undo blocks. */
export function BlockedRidersList({ client }: { client: BlockedClient }): React.JSX.Element {
  const [snapshot, setSnapshot] = React.useState<BlockedSnapshot | null>(null);
  const [failedUnblock, setFailedUnblock] = React.useState<BlockedRider | null>(null);
  const [pendingIds, setPendingIds] = React.useState<ReadonlySet<string>>(new Set());
  const session = React.useRef<{ client: BlockedClient; loading: boolean; pending: Set<string>; riderIds: Set<string> } | null>(null);
  const { width, fontScale } = useWindowDimensions();
  const stackActions = width < 350 || fontScale > 1.25;
  const blocked = snapshot && snapshot.client === client ? snapshot.riders : null;
  const error = snapshot && snapshot.client === client ? snapshot.error : null;

  const load = React.useCallback(() => {
    const current = session.current;
    if (!current || current.client !== client || current.loading || current.pending.size) return;
    current.loading = true;
    setSnapshot({ client, riders: null, error: null });
    setFailedUnblock(null);
    void client.getBlockedRiders()
      .then((response) => {
        if (session.current === current) {
          current.riderIds = new Set(response.blocked.map((rider) => rider.riderId));
          setSnapshot({ client, riders: response.blocked, error: null });
        }
      })
      .catch(() => {
        if (session.current === current) setSnapshot({ client, riders: null, error: 'Couldn’t load blocked riders. Check your connection and try again.' });
      })
      .finally(() => { current.loading = false; });
  }, [client]);

  React.useEffect(() => {
    const current = { client, loading: false, pending: new Set<string>(), riderIds: new Set<string>() };
    session.current = current;
    setPendingIds(new Set());
    load();
    return () => { if (session.current === current) session.current = null; };
  }, [client, load]);

  const confirmUnblock = (rider: BlockedRider) => {
    const current = session.current;
    if (!current || !current.riderIds.has(rider.riderId) || current.pending.has(rider.riderId)) return;
    Alert.alert(`Unblock ${rider.displayName}?`, 'They’ll be able to find you in Nearby and send you a friend request again. Your previous friendship isn’t restored.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unblock', onPress: () => {
        // An old confirmation or duplicate tap cannot affect a different
        // signed-in session or submit the same unblock while it is pending.
        if (session.current !== current || !current.riderIds.has(rider.riderId) || current.pending.has(rider.riderId)) return;
        current.pending.add(rider.riderId);
        setPendingIds(new Set(current.pending));
        setFailedUnblock((failure) => failure?.riderId === rider.riderId ? null : failure);
        void client.unblockRider(rider.riderId)
          .then(() => {
            current.riderIds.delete(rider.riderId);
            if (session.current === current) setSnapshot((result) => result && result.client === client && result.riders
              ? { ...result, riders: result.riders.filter((entry) => entry.riderId !== rider.riderId) } : result);
          })
          .catch(() => {
            if (session.current !== current) return;
            if (Platform.OS === 'ios') setFailedUnblock(rider);
            else Alert.alert('Couldn’t unblock', 'Try again when you have a connection.');
          })
          .finally(() => {
            current.pending.delete(rider.riderId);
            if (session.current === current) setPendingIds(new Set(current.pending));
          });
      } },
    ]);
  };

  if (error) {
    return (
      <View style={styles.state}>
        <RiderStatusBanner tone="error" message={error}
          action={{ label: 'Retry loading blocked riders', text: 'Retry', onPress: load }} />
      </View>
    );
  }
  if (!blocked) {
    return (
      <View style={styles.loader} accessibilityLabel="Loading blocked riders" accessibilityLiveRegion="polite">
        <ActivityIndicator color={colors.accentInk} />
        <Text style={styles.stateText}>Loading blocked riders…</Text>
      </View>
    );
  }
  if (blocked.length === 0) {
    return (
      <View testID="blocked-riders-empty" style={styles.empty}>
        <View style={styles.emptyIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="shield-checkmark-outline" size={28} color={colors.accentInk} accessible={false} />
        </View>
        <Text accessibilityRole="header" style={styles.emptyTitle}>You haven’t blocked anyone.</Text>
        <Text style={[styles.stateText, styles.emptyText]}>Block a rider from their profile, a chat or the ride roster.</Text>
      </View>
    );
  }
  return (
    <View>
      {failedUnblock && (
        <RiderStatusBanner tone="error" message={`Couldn’t unblock ${failedUnblock.displayName}. Try again when you have a connection.`}
          action={{ text: 'Dismiss', label: 'Dismiss unblock message', onPress: () => setFailedUnblock(null) }} />
      )}
      {blocked.map((rider, index) => {
        const pending = pendingIds.has(rider.riderId);
        return (
          <View key={rider.riderId} style={[styles.row, stackActions && styles.rowStacked, index > 0 && styles.divider]}>
            <View style={styles.identity}>
              <View style={styles.identityIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Ionicons name="person-outline" size={20} color={colors.textSecondary} accessible={false} />
              </View>
              <View style={styles.identityCopy}>
                <Text style={styles.name}>{rider.displayName}</Text>
                {rider.handle ? <Text style={styles.handle}>{rider.handle}</Text> : null}
              </View>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={`Unblock ${rider.displayName}`}
              accessibilityState={{ busy: pending, disabled: pending }} disabled={pending} onPress={() => confirmUnblock(rider)}
              style={({ pressed }) => [styles.unblock, stackActions && styles.unblockStacked, pressed && !pending && pressedFeedback]}>
              {failedUnblock?.riderId === rider.riderId && <RiderActionGlow tone="error" testID="blocked-rider-action-glow" />}
              {pending ? <ActivityIndicator color={colors.textSecondary} size="small" /> : null}
              <Text style={[styles.action, pending && styles.actionPending]}>{pending ? 'Unblocking…' : 'Unblock'}</Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  loader: { padding: spacing.md, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  state: { padding: spacing.sm },
  stateText: { ...type.body, color: colors.textSecondary, flexShrink: 1 },
  empty: { padding: spacing.lg, gap: spacing.sm, alignItems: 'center' },
  emptyIcon: { width: 56, height: 56, borderRadius: radii.lg, backgroundColor: colors.accentSoft, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { ...type.subheading, color: colors.textPrimary, textAlign: 'center' },
  emptyText: { textAlign: 'center', maxWidth: 300 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  rowStacked: { flexDirection: 'column', alignItems: 'stretch' },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  identity: { flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  identityIcon: { flexShrink: 0, width: 36, height: 36, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceRaised },
  identityCopy: { flex: 1, minWidth: 0, gap: 2 },
  name: { ...type.body, color: colors.textPrimary, fontWeight: '700' },
  handle: { ...type.caption, color: colors.textSecondary },
  unblock: { minHeight: MIN_TOUCH_TARGET, minWidth: MIN_TOUCH_TARGET, maxWidth: '50%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surfaceRaised, borderRadius: radii.md },
  unblockStacked: { alignSelf: 'flex-end', maxWidth: '100%' },
  action: { ...type.body, color: colors.accentInk, fontWeight: '700', textAlign: 'center', flexShrink: 1 },
  actionPending: { color: colors.textSecondary },
});
