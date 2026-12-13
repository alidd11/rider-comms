import { iosStoreTraceEnabled, traceIosStore } from '../navigation/iosStoreTrace';
import * as React from 'react';
import { Linking, Platform, View, Text, Pressable, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { useSettings } from '../settings/SettingsContext';
import { PLAN_INFO } from '../settings/plans';
import { RiderAvatar } from '../components/RiderAvatar';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { RiderProfileIdentity } from '../components/RiderProfileIdentity';
import { menuChrome } from '../components/menuChrome';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { MenuSocialFooter } from '../components/MenuSocialFooter';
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
export function menuRideStats(history: readonly RideHistoryEntry[], unit: 'mi' | 'km'): { rides: string; time: string; distance: string; distanceLabel: string; countLabel: string } {
  const minutes = Math.round(history.reduce((sum, entry) => sum + entry.durationMs, 0) / 60_000);
  const measured = history.filter(entry => entry.distanceMeters !== null);
  const metres = measured.reduce((sum, entry) => sum + (entry.distanceMeters ?? 0), 0);
  const distance = metres / (unit === 'km' ? 1000 : 1609.344);
  return {
    rides: String(history.length),
    time: minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`,
    countLabel: history.length === 1 ? 'Ride' : 'Rides',
    distance: measured.length === 0 ? 'Not recorded'
      : distance === 0 ? `0 ${unit}` : distance < 0.1 ? `<0.1 ${unit}` : `${distance.toFixed(1)} ${unit}`,
    distanceLabel: measured.length > 0 && measured.length < history.length ? 'Recorded distance' : 'Distance',
  };
}

/** Only a current server answer can make the private link available.
 * A null answer means this session has not confirmed access yet. */
const socialAccess = new WeakMap<object, { riderId: string; allowed: boolean | null; check: number }>();
const SOCIAL_LOADING_MS = 1_500;

function isSocialAccessRefusal(error: unknown): boolean {
  return error instanceof ApiError && error.status >= 400 && error.status < 500
    && error.status !== 408 && error.status !== 429;
}

function MenuRow({ icon, label, detail, divided = false, active = false, stackDetail = false, onPress, testID }: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  detail?: string;
  divided?: boolean;
  active?: boolean;
  stackDetail?: boolean;
  onPress: () => void;
  testID?: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[label, detail].filter(Boolean).join(', ')}
      onPress={onPress}
      onPressIn={iosStoreTraceEnabled && testID === 'menu-your-plan' ? () => traceIosStore('pressIn') : undefined}
      onPressOut={iosStoreTraceEnabled && testID === 'menu-your-plan' ? () => traceIosStore('pressOut') : undefined}
      testID={testID}
      pointerEvents="box-only"
      style={({ pressed }) => [styles.row, active && styles.activeRow, pressed && styles.rowPressed]}
    >
      {divided ? <View style={styles.rowDivider} importantForAccessibility="no" pointerEvents="none" testID="menu-row-divider" /> : null}
      <View style={[menuChrome.iconTile, active && styles.activeIcon]}>
        <Ionicons name={icon} size={21} color={colors.accentInk} accessible={false} />
      </View>
      <View style={[styles.rowCopy, stackDetail && styles.rowCopyStack]}>
        <Text style={[styles.rowLabel, stackDetail && styles.rowLabelStack]}>{label}</Text>
        {detail ? (
          <View style={[styles.detailChip, active && styles.activeChip, stackDetail && styles.detailChipStack]}>
            <Text style={[styles.rowDetail, active && styles.liveDetail]} numberOfLines={stackDetail ? undefined : 1}>{detail}</Text>
          </View>
        ) : null}
      </View>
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
  const { width, fontScale } = useWindowDimensions();
  const stackMenuContent = width < 350 || fontScale >= 1.35;
  const [menuHeight, setMenuHeight] = React.useState(0);
  const [menuContentHeight, setMenuContentHeight] = React.useState(0);
  // A normal phone should behave as a fixed menu, not a scrolling feed.
  // Re-enable scrolling only if the viewport/font size cannot fit every action.
  const menuNeedsScroll = menuHeight > 0 && menuContentHeight > menuHeight + StyleSheet.hairlineWidth;
  const { avatarId, displayName, handle, zoneTier, unitSystem } = useSettings();
  const { riderId, client } = useAuth();
  const history = useRideHistory(riderId);
  const compactHistory = Platform.OS === 'ios';
  const stats = menuRideStats(history, unitSystem);
  const historyNow = Date.now();
  const latest = history[0];
  const [latestDay, latestTime, , latestDistance] = latest ? rideHistoryLine(latest, unitSystem, historyNow).split(' · ') : [];
  const latestSummary = latest ? `${latestDay} · ${latestTime}` : 'No recent rides yet.';
  const latestKind = latest?.kind === 'guided_nearby' ? 'Guided with Nearby Voice'
    : latest?.kind === 'guided' ? 'Guided ride' : 'Group ride';
  const { activeRide } = useRide();
  const { incomingRequests, unreadMessageCount } = useFriends();
  const friendsCount = incomingRequests.length + unreadMessageCount;
  // The last answer for this rider and client remains valid across Menu
  // remounts until the server refuses it; a cold check starts without a link.
  const [socialResult, setSocialResult] = React.useState(() => {
    const cached = socialAccess.get(client);
    return { client, riderId, allowed: cached && cached.riderId === riderId ? cached.allowed : null };
  });
  const socialMatchesAccount = socialResult.client === client && socialResult.riderId === riderId;
  const socialAllowed = Boolean(riderId && socialMatchesAccount && socialResult.allowed === true);
  const socialChecking = Boolean(riderId && (!socialMatchesAccount || socialResult.allowed === null));
  React.useEffect(() => {
    if (!riderId) return;
    let live = true;
    const previous = socialAccess.get(client);
    const entry = previous?.riderId === riderId ? previous : { riderId, allowed: null, check: 0 };
    const check = ++entry.check;
    socialAccess.set(client, entry);
    setSocialResult(current => current.client === client && current.riderId === riderId && current.allowed === entry.allowed
      ? current : { client, riderId, allowed: entry.allowed });
    const currentCheck = () => socialAccess.get(client) === entry && entry.check === check;
    // Bound the neutral placeholder, not the request: only an actual
    // positive answer can fill its slot, even if it arrives after the timer.
    const finishColdLoading = () => {
      if (live && currentCheck() && entry.allowed === null) setSocialResult({ client, riderId, allowed: false });
    };
    const loadingTimer = compactHistory && entry.allowed === null ? setTimeout(finishColdLoading, SOCIAL_LOADING_MS) : undefined;
    function remember(allowed: boolean) {
      if (!currentCheck()) return;
      entry.allowed = allowed;
      if (live) setSocialResult({ client, riderId, allowed });
    }
    client.getSocialBootstrap().then((result) => {
      clearTimeout(loadingTimer);
      remember(result?.entitlement === 'pilot' || result?.entitlement === 'beta');
    }, (error: unknown) => {
      clearTimeout(loadingTimer);
      if (isSocialAccessRefusal(error)) remember(false);
      else finishColdLoading();
    });
    return () => { live = false; clearTimeout(loadingTimer); };
  }, [client, riderId, compactHistory]);

  return (
    <View style={styles.container}>
      <View style={[styles.topBar, { paddingTop: insets.top + (compactHistory ? spacing.xs : spacing.sm) }]}>
        <Text style={styles.pageTitle} accessibilityRole="header">Menu</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          onPress={() => navigation.goBack()}
          style={({ pressed }) => [menuChrome.headerControl, pressed && styles.headerPressed]}
          testID="close-menu"
        >
          <RiderActionGlyph action="close" size={24} />
        </Pressable>
      </View>

      <ScrollView
        alwaysBounceVertical={false}
        alwaysBounceHorizontal={false}
        overScrollMode="never"
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[menuChrome.insetContent, { paddingBottom: insets.bottom + (compactHistory ? spacing.xs : spacing.sm) }]}
        onLayout={(event) => setMenuHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setMenuContentHeight(height)}
        scrollEnabled={menuNeedsScroll}
        // A fitted menu is an action list, not a scroll gesture surface.
        // Keep its tap when a prior screen left a keyboard responder active.
        keyboardShouldPersistTaps="handled"
        canCancelContentTouches={menuNeedsScroll}
        bounces={menuNeedsScroll}
        showsVerticalScrollIndicator={menuNeedsScroll}
        testID="menu-content"
      >
        <View style={[menuChrome.card, styles.profile]} testID="menu-profile-group">
          <Pressable
            accessibilityRole="button"
            testID="menu-profile-card"
            accessibilityLabel={compactHistory ? `Recent rides, ${displayName}, ${handle}, ${latestSummary}` : `View profile, ${displayName}, ${handle}`}
            onPress={() => {
              if (compactHistory) navigation.navigate('RideHistory');
              else navigation.navigate('SettingsPage', { page: 'myProfile' });
            }}
            style={({ pressed }) => [styles.profileIdentity, compactHistory && styles.profileIdentityCompact, pressed && styles.rowPressed]}
          >
            {compactHistory ? (
              <RiderProfileIdentity avatarId={avatarId} avatarSize={stackMenuContent ? 48 : 56} displayName={displayName}
                handle={handle} nameIsHeading={false} testID="menu-profile-identity"
                action={<Ionicons name="chevron-forward" size={20} color={colors.textMuted} accessible={false} />} />
            ) : (
              <View style={styles.identityRow}>
                <RiderAvatar avatarId={avatarId} size={40} />
                <View style={styles.profileCopy}>
                  <Text numberOfLines={1} style={menuChrome.profileName}>{displayName}</Text>
                  <Text numberOfLines={1} style={menuChrome.profileHandle}>{handle}</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color={colors.textMuted} accessible={false} />
              </View>
            )}
            {compactHistory && (
              <View style={styles.historyPreview} testID="menu-profile-history">
                <View style={[menuChrome.iconTile, styles.lastRideGlyph]}>
                  {latest?.kind === 'guided_nearby'
                    ? <NearbyRidersIcon size={20} color={colors.accentInk} />
                    : <Ionicons name={!latest ? 'time-outline' : latest.kind === 'guided' ? 'navigate-outline' : 'people-outline'} size={20} color={colors.accentInk} accessible={false} />}
                </View>
                <View style={styles.profileCopy}>
                  <Text style={styles.sectionTitle}>{latest ? 'Last ride' : 'Recent rides'}</Text>
                  {latest ? <Text style={styles.rideDate}>{latestKind}</Text> : null}
                  <Text style={styles.rideDetails}>{latestDistance ? `${latestSummary} · ${latestDistance}` : latestSummary}</Text>
                </View>
              </View>
            )}
          </Pressable>

          {!compactHistory && <View style={styles.history} testID="menu-profile-history">
            <Text style={styles.sectionTitle} accessibilityRole="header" accessibilityLabel="Recent rides, saved on this device">Recent rides</Text>
            {history.length === 0 ? (
              <Text style={styles.statsEmptyText} testID="menu-ride-stats-empty">No recent rides yet.</Text>
            ) : (
              <>
                <View style={[styles.stats, stackMenuContent && styles.statsStack]} accessibilityLabel="Recent ride totals on this device" testID="menu-ride-stats">
                  {[[stats.rides, stats.countLabel], [stats.time, 'Ride time'], [stats.distance, stats.distanceLabel]].map(([value, label]) => (
                    <View key={label} style={[styles.stat, stackMenuContent && styles.statStack]} accessible accessibilityLabel={`${label}: ${value}`}>
                      <Text style={styles.statValue}>{value}</Text>
                      <Text style={styles.statLabel}>{label}</Text>
                    </View>
                  ))}
                </View>
                {history.map((ride, index) => {
                  const [day, ...details] = rideHistoryLine(ride, unitSystem, historyNow).split(' · ');
                  if (ride.distanceMeters === null) details.push('Distance not recorded');
                  else if (ride.distanceMeters === 0) details.push(`0 ${unitSystem}`);
                  return (
                    <View key={`${ride.endedAt}-${index}`} style={styles.pastRide}>
                      <Text style={styles.rideDate}>{index === 0 ? `Latest ride · ${day}` : day}</Text>
                      <Text style={styles.rideDetails}>{details.join(' · ')}</Text>
                    </View>
                  );
                })}
              </>
            )}
          </View>}
        </View>

        <View style={[styles.navigationSections, compactHistory && styles.navigationSectionsCompact]}>
          <View style={menuChrome.card}>
            {riderId ? (
              <MenuRow icon="mail-outline" label="Inbox" testID="menu-member-inbox" onPress={() => navigation.navigate('MemberInbox')} />
            ) : null}
            <MenuRow icon="card-outline" label="Store" divided={Boolean(riderId)} stackDetail={stackMenuContent} testID="menu-your-plan" detail={PLAN_INFO[zoneTier].name} onPress={() => {
              traceIosStore('press');
              navigation.navigate('Billing');
            }} />
          </View>
          <View>
            <Text style={styles.groupTitle} accessibilityRole="header">Ride &amp; explore</Text>
            <View style={menuChrome.card}>
              <MenuRow icon="bicycle-outline" label="Ride" stackDetail={stackMenuContent} active={Boolean(activeRide)} detail={activeRide ? 'Live' : undefined} onPress={() => navigation.navigate('Tabs', { screen: 'Map', params: { segment: 'host', at: Date.now(), fromMenu: true } })} />
              <MenuRow icon="people-outline" label="Friends" stackDetail={stackMenuContent} divided detail={friendsCount > 0 ? `${friendsCount > 99 ? '99+' : friendsCount} new` : undefined} onPress={() => navigation.navigate('Tabs', { screen: 'Friends', params: { fromMenu: true } })} />
              <MenuRow icon="flag-outline" label="Routes" divided onPress={() => navigation.navigate('Routes')} />
            </View>
          </View>

          <View>
            <Text style={styles.groupTitle} accessibilityRole="header">Account &amp; support</Text>
            <View style={menuChrome.card}>
              <MenuRow icon="settings-outline" label="Settings" onPress={() => navigation.navigate('Settings')} />
              <MenuRow icon="help-circle-outline" label="Help & Support" divided onPress={() => navigation.navigate('SettingsPage', { page: 'help' })} />
            </View>
          </View>
          {/* Beta access can resolve while the user taps. Never insert the optional row above those controls. */}
          {!compactHistory && socialAllowed ? (
            <View style={menuChrome.card}>
              <MenuRow icon="camera-outline" label="Social." stackDetail={stackMenuContent} detail="Beta" onPress={() => void Linking.openURL(RIDER_SOCIAL_URL)} />
            </View>
          ) : null}
        </View>
        {compactHistory && <MenuSocialFooter key={riderId} showSocial={socialAllowed} checkingSocial={socialChecking} />}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  topBar: { width: '100%', maxWidth: 560, alignSelf: 'center', minHeight: MIN_TOUCH_TARGET + 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  pageTitle: { ...type.title, fontSize: 26, lineHeight: 32, color: colors.textPrimary },
  headerPressed: { opacity: 0.68 },
  profile: { marginTop: spacing.sm },
  profileIdentity: { flexDirection: 'row', alignItems: 'center', minHeight: 60, gap: 12, paddingHorizontal: 12, paddingVertical: spacing.xs },
  profileIdentityCompact: { flexDirection: 'column', alignItems: 'stretch', gap: 0, paddingHorizontal: 12, paddingVertical: spacing.sm },
  identityRow: { flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch', flexGrow: 1 },
  historyPreview: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  lastRideGlyph: { backgroundColor: colors.accentSoft },
  history: { gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: 12, paddingTop: 9, paddingBottom: spacing.xs },
  pastRide: { gap: 3, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  rideDate: { ...type.subheading, color: colors.textPrimary, fontSize: 14, lineHeight: 19 },
  rideDetails: { ...type.caption, color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  profileCopy: { flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 3 },
  sectionTitle: { ...type.caption, color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  stats: { flexDirection: 'row', gap: 6, paddingVertical: spacing.sm },
  stat: { flex: 1, minWidth: 0, gap: 2, paddingHorizontal: spacing.xs, paddingVertical: 4 },
  statsStack: { flexDirection: 'column' },
  statStack: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' },
  statsEmptyText: { ...type.caption, fontWeight: '500', lineHeight: 18 },
  statValue: { ...type.subheading, color: colors.textPrimary, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  statLabel: { ...type.caption, color: colors.textSecondary, fontSize: 12 },
  navigationSections: { gap: 16, marginTop: 16 },
  navigationSectionsCompact: { gap: spacing.sm, marginTop: spacing.sm },
  groupTitle: { ...type.subheading, color: colors.textSecondary, fontSize: 14, lineHeight: 20, marginBottom: 6, marginHorizontal: 3 },
  row: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 7 },
  rowDivider: { position: 'absolute', left: 56, right: 12, top: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  activeRow: { backgroundColor: colors.accentSoft },
  activeIcon: { backgroundColor: colors.surface },
  rowPressed: { backgroundColor: colors.surfaceRaised },
  rowCopy: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowCopyStack: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.xs },
  rowLabel: { ...type.body, flex: 1, minWidth: 0, color: colors.textPrimary, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  rowLabelStack: { flex: 0, maxWidth: '100%' },
  detailChip: { borderRadius: radii.pill, backgroundColor: colors.surfaceRaised, maxWidth: '50%', paddingHorizontal: 8, paddingVertical: 4 },
  activeChip: { backgroundColor: colors.surface },
  detailChipStack: { maxWidth: '100%' },
  rowDetail: { ...type.caption, color: colors.textSecondary, fontSize: 12 },
  liveDetail: { color: colors.success, fontWeight: '800' },
});
