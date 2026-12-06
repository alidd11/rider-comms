import * as React from 'react';
import { Linking, View, Text, Pressable, ScrollView, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { useSettings } from '../settings/SettingsContext';
import { PLAN_INFO } from '../settings/plans';
import { RiderAvatar } from '../components/RiderAvatar';
import { useRide } from '../ride/RideContext';
import { useFriends } from '../friends/FriendsContext';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { RIDER_SOCIAL_URL, rideHistoryLine } from '@rider-comms/shared';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type } from '../theme';
import { useRideHistory } from '../ride/rideHistory';
import type { RideHistoryEntry } from '@rider-comms/shared';

type Props = NativeStackScreenProps<RootStackParamList, 'Menu'>;

/** Totals over the rides kept on this device (PWA: renderMenuRideStats). */
export function menuRideStats(history: readonly RideHistoryEntry[], unit: 'mi' | 'km'): { rides: string; time: string; distance: string; distanceLabel: string } {
  const minutes = Math.round(history.reduce((sum, entry) => sum + entry.durationMs, 0) / 60_000);
  const metres = history.reduce((sum, entry) => sum + (entry.distanceMeters ?? 0), 0);
  return {
    rides: String(history.length),
    time: minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`,
    distance: (metres / (unit === 'km' ? 1000 : 1609.344)).toFixed(metres > 0 ? 1 : 0),
    distanceLabel: unit === 'km' ? 'Kilometres' : 'Miles',
  };
}

/** The last Rider Social access answer for each signed-in client. */
const socialAccess = new WeakMap<object, boolean>();

function MenuRow({ icon, label, detail, divided = false, active = false, onPress }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  detail?: string;
  divided?: boolean;
  active?: boolean;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, detail].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [styles.row, active && styles.activeRow, pressed && styles.rowPressed]}
    >
      {divided ? <View style={styles.rowDivider} importantForAccessibility="no" pointerEvents="none" testID="menu-row-divider" /> : null}
      <View style={[styles.rowIcon, active && styles.activeIcon]}>
        <Ionicons name={icon} size={21} color={colors.accentInk} accessible={false} />
      </View>
      <Text style={styles.rowLabel}>{label}</Text>
      {detail ? (
        <View style={styles.detailChip}>
          <Text style={[styles.rowDetail, active && styles.liveDetail]} numberOfLines={1}>{detail}</Text>
        </View>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} accessible={false} />
    </Pressable>
  );
}

/**
 * Opened from the rider's avatar on the map (PWA: #appMenu). Ride and
 * Friends go back to the tabs; other destinations can return to the menu.
 */
export function MenuScreen({ navigation }: Props): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const [menuHeight, setMenuHeight] = React.useState(0);
  const [menuContentHeight, setMenuContentHeight] = React.useState(0);
  // A normal phone should behave as a fixed menu, not a scrolling feed.
  // Re-enable scrolling only if the viewport/font size cannot fit every action.
  const menuNeedsScroll = menuHeight > 0 && menuContentHeight > menuHeight + 2;
  const { avatarId, displayName, handle, zoneTier, unitSystem } = useSettings();
  const { riderId, client } = useAuth();
  const history = useRideHistory(riderId);
  const stats = menuRideStats(history, unitSystem);
  const [historyExpanded, setHistoryExpanded] = React.useState(false);
  const { activeRide } = useRide();
  const { incomingRequests, unreadMessageCount } = useFriends();
  const friendsCount = incomingRequests.length + unreadMessageCount;
  // Rider Social is listed only for riders the server lets in. The last
  // answer for this session shows straight away, so the row doesn't flicker
  // while the check runs; a refusal removes it, a lost connection doesn't.
  const [socialAllowed, setSocialAllowed] = React.useState(() => socialAccess.get(client) === true);
  React.useEffect(() => {
    let live = true;
    client.getSocialBootstrap().then(() => {
      socialAccess.set(client, true);
      if (live) setSocialAllowed(true);
    }, (error: unknown) => {
      if (!(error instanceof ApiError)) return;
      socialAccess.delete(client);
      if (live) setSocialAllowed(false);
    });
    return () => { live = false; };
  }, [client]);

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
        <Text style={styles.pageTitle} accessibilityRole="header">Menu</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [styles.close, pressed && styles.rowPressed]}
          testID="close-menu"
        >
          <Ionicons name="close" size={24} color={colors.textPrimary} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.sm }]}
        onLayout={(event) => setMenuHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setMenuContentHeight(height)}
        scrollEnabled={menuNeedsScroll}
        bounces={menuNeedsScroll}
        showsVerticalScrollIndicator={false}
        testID="menu-content"
      >
        <View style={styles.profile} testID="menu-profile-card">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View profile"
            accessibilityHint={`${displayName}, ${handle}`}
            onPress={() => navigation.navigate('SettingsPage', { page: 'myProfile' })}
            style={({ pressed }) => [styles.profileIdentity, pressed && styles.rowPressed]}
          >
            <RiderAvatar avatarId={avatarId} size={48} />
            <View style={styles.profileCopy}>
              <Text numberOfLines={1} style={styles.name}>{displayName}</Text>
              <Text numberOfLines={1} style={styles.handle}>{handle}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.textMuted} accessible={false} />
          </Pressable>

          <View style={styles.history} testID="menu-profile-history">
            <Text style={styles.sectionTitle} accessibilityRole="header">Recent rides</Text>
            {history.length === 0 ? (
              <Text style={styles.statsEmptyText} testID="menu-ride-stats-empty">No recent rides yet.</Text>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={historyExpanded ? 'Hide recent rides' : 'Show recent rides'}
                  accessibilityHint="Ride summaries saved on this device"
                  accessibilityState={{ expanded: historyExpanded }}
                  onPress={() => setHistoryExpanded((expanded) => !expanded)}
                  style={({ pressed }) => [styles.historyToggle, pressed && styles.rowPressed]}
                >
                  <Text style={styles.latestRide} numberOfLines={2}>{rideHistoryLine(history[0]!, unitSystem, Date.now())}</Text>
                  <Ionicons name={historyExpanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} accessible={false} />
                </Pressable>
                {historyExpanded ? (
                  <>
                    <View style={styles.stats} accessibilityLabel="Recent ride totals on this device" testID="menu-ride-stats">
                      {[[stats.rides, 'Rides'], [stats.time, 'Ride time'], [stats.distance, stats.distanceLabel]].map(([value, label], index) => (
                        <View key={label} style={[styles.stat, index > 0 && styles.statDivider]} accessible accessibilityLabel={`${label}: ${value}`}>
                          <Text style={styles.statValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
                          <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
                        </View>
                      ))}
                    </View>
                    {history.slice(1).map((ride) => (
                      <Text key={ride.endedAt} style={styles.pastRide}>{rideHistoryLine(ride, unitSystem, Date.now())}</Text>
                    ))}
                  </>
                ) : null}
              </>
            )}
          </View>
        </View>

        <View style={styles.navigationSections}>
          <View>
            <Text style={styles.groupTitle} accessibilityRole="header">Ride &amp; explore</Text>
            <View style={styles.rowGroup}>
              <MenuRow icon="bicycle-outline" label="Ride" active={Boolean(activeRide)} detail={activeRide ? 'Live' : undefined} onPress={() => navigation.navigate('Tabs', { screen: 'Map', params: { segment: 'host', at: Date.now(), fromMenu: true } })} />
              <MenuRow icon="people-outline" label="Friends" divided detail={friendsCount > 0 ? `${friendsCount > 99 ? '99+' : friendsCount} new` : undefined} onPress={() => navigation.navigate('Tabs', { screen: 'Friends', params: { fromMenu: true } })} />
              <MenuRow icon="flag-outline" label="Routes" divided onPress={() => navigation.navigate('Routes')} />
              {socialAllowed ? <MenuRow icon="camera-outline" label="Social." divided detail="Beta" onPress={() => void Linking.openURL(RIDER_SOCIAL_URL)} /> : null}
            </View>
          </View>

          <View>
            <Text style={styles.groupTitle} accessibilityRole="header">Account &amp; support</Text>
            <View style={styles.rowGroup}>
              <MenuRow icon="card-outline" label="Your plan" detail={PLAN_INFO[zoneTier].name} onPress={() => navigation.navigate('Billing')} />
              <MenuRow icon="settings-outline" label="Settings" divided onPress={() => navigation.navigate('Settings')} />
              <MenuRow icon="help-circle-outline" label="Help & Support" divided onPress={() => navigation.navigate('SettingsPage', { page: 'help' })} />
            </View>
          </View>
        </View>

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  topBar: { width: '100%', maxWidth: 560, alignSelf: 'center', minHeight: MIN_TOUCH_TARGET + 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  pageTitle: { ...type.title, fontSize: 26, lineHeight: 32, color: colors.textPrimary },
  close: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, borderRadius: radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth },
  scroll: { width: '100%', maxWidth: 560, alignSelf: 'center', flexGrow: 1, paddingHorizontal: spacing.lg },
  profile: { marginTop: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface, overflow: 'hidden' },
  profileIdentity: { flexDirection: 'row', alignItems: 'center', minHeight: 64, gap: spacing.sm, paddingHorizontal: 12, paddingVertical: spacing.xs },
  history: { gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: 12, paddingTop: 9, paddingBottom: spacing.xs },
  historyToggle: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  latestRide: { ...type.body, flex: 1, minWidth: 0, color: colors.textPrimary, fontSize: 14, lineHeight: 19 },
  pastRide: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 19, paddingVertical: spacing.xs },
  profileCopy: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 3 },
  name: { ...type.title, color: colors.textPrimary, fontSize: 23, lineHeight: 28 },
  handle: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 19 },
  sectionTitle: { ...type.caption, color: colors.textSecondary, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', fontWeight: '800' },
  stats: { flexDirection: 'row', minHeight: 68, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  stat: { flex: 1, minWidth: 0, justifyContent: 'center', paddingVertical: 9, paddingHorizontal: 10 },
  statDivider: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.border },
  statsEmptyText: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  statValue: { ...type.heading, color: colors.textPrimary, fontSize: 22, lineHeight: 26, fontWeight: '800' },
  statLabel: { ...type.caption, color: colors.textSecondary, marginTop: 4, fontSize: 12 },
  navigationSections: { gap: 16, marginTop: 16 },
  groupTitle: { ...type.subheading, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginBottom: 6, marginHorizontal: 3 },
  rowGroup: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radii.lg, overflow: 'hidden' },
  row: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 7 },
  rowDivider: { position: 'absolute', left: 56, right: 12, top: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  activeRow: { backgroundColor: colors.accentSoft },
  activeIcon: { backgroundColor: colors.surface },
  rowPressed: { backgroundColor: colors.surfaceRaised },
  rowIcon: { width: 32, height: 32, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceRaised },
  rowLabel: { ...type.body, flex: 1, minWidth: 0, color: colors.textPrimary, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  detailChip: { borderRadius: radii.pill, backgroundColor: colors.surfaceRaised, maxWidth: '38%', paddingHorizontal: 8, paddingVertical: 4 },
  rowDetail: { ...type.caption, color: colors.textSecondary, fontSize: 12 },
  liveDetail: { color: colors.success, fontWeight: '800' },
});
