import * as React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { rideHistoryLine } from '@rider-comms/shared';
import { useAuth } from '../auth/AuthContext';
import { useSettings } from '../settings/SettingsContext';
import { colors, radii, spacing, type } from '../theme';
import { useRideHistory } from './rideHistory';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { ScreenHeader } from '../components/ScreenHeader';
import { menuChrome } from '../components/menuChrome';
import { MIN_TOUCH_TARGET, pressedFeedback } from '../theme';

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


/** Read-only history from the rider's profile card. This uses the existing
 * per-account history on this phone; opening it collects no new data. */
export function RideHistoryScreen({ navigation }: NativeStackScreenProps<RootStackParamList, 'RideHistory'>): React.JSX.Element {
  const { riderId } = useAuth();
  const { unitSystem } = useSettings();
  const insets = useSafeAreaInsets();
  const history = useRideHistory(riderId);
  const now = Date.now();
  return (
    <View testID="profile-ride-history-screen" style={[styles.page, { paddingTop: insets.top + spacing.sm }]}>
      <ScreenHeader title="Recent rides" backLabel="Back to menu" onBack={() => navigation.goBack()} style={styles.pageHeader} />
      <ScrollView contentContainerStyle={[menuChrome.insetContent, styles.pageContent, { paddingBottom: insets.bottom + spacing.lg }]}>
        <Text style={styles.row}>Group rides and guided rides saved on this phone.</Text>
        {history.length === 0 ? (
          <View style={styles.card}>
            <Text style={styles.title}>No recent rides yet</Text>
            <Text style={styles.row}>Completed group rides and guided rides you save will appear here.</Text>
          </View>
        ) : (
          <View style={styles.card} testID="profile-ride-history">
            {history.map((entry, index) => {
              const [date, ...details] = rideHistoryLine(entry, unitSystem, now).split(' · ');
              if (entry.distanceMeters === null) details.push('Distance not recorded');
              else if (entry.distanceMeters === 0) details.push(`0 ${unitSystem}`);
              return (
                <View key={`${entry.endedAt}-${index}`} style={[styles.historyRow, index > 0 && styles.historyDivider]}>
                  <Text style={styles.historyDate}>{date}</Text>
                  <Text style={styles.row}>{details.join(' · ')}</Text>
                </View>
              );
            })}
          </View>
        )}
        <Pressable testID="ride-history-view-profile" accessibilityRole="button" onPress={() => navigation.navigate('SettingsPage', { page: 'myProfile' })}
          style={({ pressed }) => [styles.profileLink, pressed && pressedFeedback]}>
          <Text style={styles.linkText}>View profile</Text>
        </Pressable>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  pageHeader: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: spacing.lg },
  pageContent: { gap: spacing.md },
  historyRow: { gap: 3, paddingVertical: spacing.xs },
  historyDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.sm },
  historyDate: { ...type.subheading, color: colors.textPrimary },
  profileLink: { minHeight: MIN_TOUCH_TARGET, alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: spacing.sm },
  linkText: { ...type.subheading, color: colors.accentInk },
  card: { gap: spacing.sm, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radii.lg, backgroundColor: colors.surface },
  title: { ...type.subheading, color: colors.textPrimary, fontSize: 18, lineHeight: 22, fontWeight: '800' },
  row: { ...type.body, color: colors.textSecondary, fontSize: 14, lineHeight: 19 },
});
