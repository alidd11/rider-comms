import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { rideHistoryLine, type RideHistoryEntry } from '@rider-comms/shared';
import { useAuth } from '../auth/AuthContext';
import { useSettings } from '../settings/SettingsContext';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, radii, spacing, type } from '../theme';
import { useRideHistory } from './rideHistory';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { ScreenHeader } from '../components/ScreenHeader';
import { menuChrome } from '../components/menuChrome';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { RiderProfileIdentity } from '../components/RiderProfileIdentity';

/** The rider's latest ten finished rides, cached locally and synced to their account. Nothing shows until there's one. */
export function RecentRides(): React.JSX.Element | null {
  const { riderId } = useAuth();
  const { unitSystem } = useSettings();
  const history = useRideHistory(riderId);
  if (history.length === 0) return null;
  const now = Date.now();
  return (
    <View style={styles.card} testID="recent-rides">
      <View style={styles.historyHeading}>
        <Text style={styles.title} accessibilityRole="header">Recent rides</Text>
        <Text style={styles.storageLabel}>Latest 10</Text>
      </View>
      <View testID="recent-ride-summary-list" style={styles.historyLedger}>
        {history.map((entry, index) => (
          <RideHistoryRow key={JSON.stringify(entry)} entry={entry} unit={unitSystem === 'km' ? 'km' : 'mi'} now={now} divided={index > 0} testID="recent-ride-row" />
        ))}
      </View>
    </View>
  );
}


/** Profile and account history share a destination from the iPhone menu. */
export function RideHistoryScreen({ navigation, route }: NativeStackScreenProps<RootStackParamList, 'RideHistory'>): React.JSX.Element {
  const { riderId } = useAuth();
  const { unitSystem, avatarId, displayName, handle, bio, instagramUsername, tiktokUsername } = useSettings();
  const insets = useSafeAreaInsets();
  const history = useRideHistory(riderId);
  const now = Date.now();
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const scrolls = viewportHeight > 0 && contentHeight > viewportHeight + 1;
  const isIOS = Platform.OS === 'ios';
  const hasConnectedProfiles = Boolean(instagramUsername || tiktokUsername);
  const editProfile = (
    <Pressable testID="ride-history-edit-profile" accessibilityRole="button" accessibilityLabel="Edit profile"
      onPress={() => navigation.navigate('SettingsPage', { page: 'editProfile' })}
      style={({ pressed }) => [isIOS ? menuChrome.headerControl : styles.profileAction, pressed && pressedFeedback]}>
      <RiderActionGlyph action="edit" androidSize={18} />
      {!isIOS ? <Text style={styles.actionCopy}>Edit profile</Text> : null}
    </Pressable>
  );
  return (
    <View testID="profile-ride-history-screen" style={[styles.page, { paddingTop: insets.top + spacing.sm }]}>
      <ScreenHeader title="Profile" backLabel={route.params?.fromMap ? 'Back to map' : 'Back to menu'} backTestID="ride-history-back-to-menu" onBack={() => navigation.goBack()} style={styles.pageHeader} />
      <ScrollView testID="profile-ride-history-scroll" alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto"
        scrollEnabled={scrolls} bounces={scrolls} showsVerticalScrollIndicator={scrolls}
        onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        contentContainerStyle={[menuChrome.insetContent, styles.pageContent, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={[menuChrome.card, styles.profileHero]} testID="ride-history-profile-hero">
          <RiderProfileIdentity avatarId={avatarId} displayName={displayName} handle={handle} bio={bio}
            avatarSize={52} action={isIOS ? editProfile : undefined} testID="ride-history-profile-identity" />
          {!isIOS || hasConnectedProfiles ? <View style={styles.profileActions}>
            {!isIOS ? editProfile : null}
            {hasConnectedProfiles ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Connected profiles" onPress={() => navigation.navigate('SettingsPage', { page: 'myProfile' })}
                style={({ pressed }) => [styles.profileAction, pressed && pressedFeedback]}>
                <Text style={styles.actionCopy}>Connected profiles</Text>
              </Pressable>
            ) : null}
          </View> : null}
        </View>
        <View style={styles.historySection} testID="profile-ride-history">
          <View style={styles.historyHeading}>
            <Text style={styles.sectionTitle} accessibilityRole="header">Recent rides</Text>
            <Text style={styles.storageLabel}>Latest 10</Text>
          </View>
          {history.length === 0 ? (
            <View style={[menuChrome.card, styles.empty]}>
              <View style={menuChrome.iconTile}><Ionicons name="navigate-outline" size={18} color={colors.accentInk} accessible={false} /></View>
              <View style={styles.identityText}>
                <Text style={styles.historyTitle}>No recent rides yet</Text>
                <Text style={styles.row}>Completed group rides and guided rides you save will appear here.</Text>
              </View>
            </View>
          ) : (
            <View testID="profile-ride-summary-list" style={isIOS ? styles.historyLedger : [menuChrome.card, styles.historyList]}>
              {history.map((entry, index) => (
                <RideHistoryRow key={JSON.stringify(entry)} entry={entry} unit={unitSystem} now={now} divided={index > 0} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function RideHistoryRow({ entry, unit, now, divided, testID = 'profile-ride-row' }: { entry: RideHistoryEntry; unit: 'mi' | 'km'; now: number; divided: boolean; testID?: string }) {
  const [date, duration, partyOrType, recordedDistance] = rideHistoryLine(entry, unit, now).split(' · ');
  // The same rounded duration, rider count and day may describe two distinct
  // rides. Show actual local finish time; never infer duplicates from labels.
  const finishTime = new Date(entry.endedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const guided = Boolean(entry.kind);
  const rideType = guided ? partyOrType : 'Group ride';
  const distance = recordedDistance ?? (entry.distanceMeters === null ? 'Distance not recorded'
    : entry.distanceMeters === 0 ? `0 ${unit}` : `<0.1 ${unit}`);
  const metrics = guided ? [duration, distance] : [duration, distance, partyOrType];
  return (
    <View style={[styles.historyRow, divided && styles.historyDivider]} testID={testID} accessible accessibilityLabel={[rideType, date, finishTime, ...metrics].join(', ')}>
      <View style={[menuChrome.iconTile, styles.rideIcon]}>
        {entry.kind === 'guided_nearby'
          ? <NearbyRidersIcon size={20} color={colors.accentInk} />
          : <Ionicons name={guided ? 'navigate-outline' : 'people-outline'} size={20} color={colors.accentInk} accessible={false} />}
      </View>
      <View style={styles.identityText}>
        <Text style={styles.historyTitle}>{rideType}</Text>
        <View style={styles.rideDateLine}>
          <Text style={styles.storageLabel}>{date}</Text>
          <View style={styles.metricSeparator} accessible={false} />
          <Text testID={testID === 'profile-ride-row' ? 'profile-ride-finish-time' : 'recent-ride-finish-time'} style={styles.storageLabel}>{finishTime}</Text>
        </View>
        <View style={styles.metrics}>
          {metrics.map((value, index) => (
            <View key={value} style={styles.metric}>
              {index > 0 ? <View style={styles.metricSeparator} accessible={false} /> : null}
              <Text style={styles.metricValue}>{value}</Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  pageHeader: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: spacing.lg },
  pageContent: { gap: spacing.lg },
  profileHero: { padding: spacing.md, gap: spacing.sm },
  identityText: { flex: 1, minWidth: 0, gap: 3 },
  profileActions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', paddingTop: spacing.xs },
  profileAction: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%', minHeight: MIN_TOUCH_TARGET, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.surfaceRaised },
  actionCopy: { ...type.subheading, color: colors.textPrimary, flexShrink: 1 },
  historySection: { gap: spacing.sm },
  historyHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: spacing.xs },
  sectionTitle: { ...type.heading, color: colors.textPrimary },
  storageLabel: { ...type.caption, color: colors.textSecondary },
  historyLedger: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  historyList: { paddingHorizontal: spacing.md },
  historyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  historyDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  historyTitle: { ...type.subheading, color: colors.textPrimary },
  rideIcon: { flexShrink: 0, width: 36, height: 36 },
  rideDateLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.xs, marginTop: spacing.xs },
  metric: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%' },
  metricSeparator: { width: 3, height: 3, borderRadius: 2, backgroundColor: colors.textMuted },
  metricValue: { ...type.caption, color: colors.textSecondary, flexShrink: 1 },
  empty: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md },
  card: { gap: spacing.sm, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface },
  title: { ...type.subheading, color: colors.textPrimary, fontSize: 18, lineHeight: 22, fontWeight: '800' },
  row: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 19 },
});
