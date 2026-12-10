import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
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
import { RiderAvatar } from '../components/RiderAvatar';

/** The rider's last few finished rides, kept on this device (PWA:
 * #recentRides on the Ride screen). Nothing shows until there's one. */
export function RecentRides(): React.JSX.Element | null {
  const { riderId } = useAuth();
  const { unitSystem } = useSettings();
  const history = useRideHistory(riderId);
  if (history.length === 0) return null;
  const now = Date.now();
  return (
    <View style={styles.card} testID="recent-rides">
      <Text style={styles.title} accessibilityRole="header">Recent rides</Text>
      {history.map((entry) => (
        <Text key={entry.endedAt} style={styles.row}>
          {rideHistoryLine(entry, unitSystem === 'km' ? 'km' : 'mi', now)}
        </Text>
      ))}
    </View>
  );
}


/** Profile and on-device history share a destination from the iPhone menu. */
export function RideHistoryScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'RideHistory'>): React.JSX.Element {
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
      style={({ pressed }) => [styles.profileAction, isIOS && styles.profileIconAction, pressed && pressedFeedback]}>
      <RiderActionGlyph action="edit" androidSize={18} />
      {!isIOS ? <Text style={styles.actionCopy}>Edit profile</Text> : null}
    </Pressable>
  );
  return (
    <View testID="profile-ride-history-screen" style={[styles.page, { paddingTop: insets.top + spacing.sm }]}>
      <ScreenHeader title="Profile" backLabel="Back to menu" backTestID="ride-history-back-to-menu" onBack={() => navigation.goBack()} style={styles.pageHeader} />
      <ScrollView testID="profile-ride-history-scroll" alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto"
        scrollEnabled={scrolls} bounces={scrolls} showsVerticalScrollIndicator={scrolls}
        onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
        onContentSizeChange={(_width, height) => setContentHeight(height)}
        contentContainerStyle={[menuChrome.insetContent, styles.pageContent, { paddingBottom: insets.bottom + spacing.lg }]}>
        <View style={styles.profileHero} testID="ride-history-profile-hero">
          <View style={styles.identity} testID="ride-history-profile-identity">
            <RiderAvatar avatarId={avatarId} size={64} />
            <View style={styles.identityText}>
              <Text accessibilityRole="header" style={styles.profileName}>{displayName}</Text>
              <Text style={menuChrome.profileHandle}>{handle}</Text>
            </View>
            {isIOS ? editProfile : null}
          </View>
          {bio ? <Text style={styles.row}>{bio}</Text> : null}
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
            <Text style={styles.storageLabel}>On this device</Text>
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
                <RideHistoryRow key={`${entry.endedAt}-${index}`} entry={entry} unit={unitSystem} now={now} divided={index > 0} />
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

function RideHistoryRow({ entry, unit, now, divided }: { entry: RideHistoryEntry; unit: 'mi' | 'km'; now: number; divided: boolean }) {
  const [date, duration, partyOrType, recordedDistance] = rideHistoryLine(entry, unit, now).split(' · ');
  const guided = Boolean(entry.kind);
  const rideType = guided ? partyOrType : 'Group ride';
  const distance = recordedDistance ?? (entry.distanceMeters === null ? 'Distance not recorded'
    : entry.distanceMeters === 0 ? `0 ${unit}` : `<0.1 ${unit}`);
  const metrics: Array<[string, 'time-outline' | 'speedometer-outline' | 'people-outline']> = [
    [duration, 'time-outline'],
    [distance, 'speedometer-outline'],
  ];
  if (!guided) metrics.push([partyOrType, 'people-outline']);
  return (
    <View style={[styles.historyRow, divided && styles.historyDivider]} testID="profile-ride-row">
      <View style={Platform.OS === 'ios' ? styles.ledgerIcon : [menuChrome.iconTile, styles.rideIcon]}>
        <Ionicons name={entry.kind === 'guided_nearby' ? 'mic-outline' : guided ? 'navigate-outline' : 'people-outline'} size={20} color={colors.accentInk} accessible={false} />
      </View>
      <View style={styles.identityText}>
        <Text style={styles.historyTitle}>{rideType}</Text>
        <Text style={styles.storageLabel}>{date}</Text>
        <View style={styles.metrics}>
          {metrics.map(([value, icon]) => (
            <View key={icon} style={styles.metric}>
              <Ionicons name={icon} size={14} color={colors.textSecondary} accessible={false} />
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
  profileHero: { paddingTop: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  identityText: { flex: 1, minWidth: 0, gap: 3 },
  profileName: { ...type.heading, color: colors.textPrimary, fontSize: 26, lineHeight: 32 },
  profileActions: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', paddingTop: spacing.xs },
  profileAction: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%', minHeight: MIN_TOUCH_TARGET, paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.surfaceRaised },
  profileIconAction: { width: MIN_TOUCH_TARGET, paddingHorizontal: 0, justifyContent: 'center' },
  actionCopy: { ...type.subheading, color: colors.textPrimary, flexShrink: 1 },
  historySection: { gap: spacing.sm },
  historyHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: spacing.xs },
  sectionTitle: { ...type.heading, color: colors.textPrimary },
  storageLabel: { ...type.caption, color: colors.textSecondary },
  historyLedger: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  historyList: { paddingHorizontal: spacing.md },
  historyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: spacing.md },
  historyDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  historyTitle: { ...type.subheading, color: colors.textPrimary },
  ledgerIcon: { width: 24, minHeight: 24, alignItems: 'center', justifyContent: 'center' },
  rideIcon: { width: 40, height: 40 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.xs, marginTop: spacing.xs },
  metric: { maxWidth: '100%', flexDirection: 'row', alignItems: 'center', gap: 4 },
  metricValue: { ...type.caption, color: colors.textSecondary, flexShrink: 1 },
  empty: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md },
  card: { gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface },
  title: { ...type.subheading, color: colors.textPrimary, fontSize: 18, lineHeight: 22, fontWeight: '800' },
  row: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 19 },
});
