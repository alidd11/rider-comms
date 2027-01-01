import * as React from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { effectiveNearbyRange, nearbyRangeOptions, TIER_RADIUS_MILES, type RiderProfile } from '@rider-comms/shared';
import { useAuth } from '../auth/AuthContext';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { SettingsGroup } from './SettingsListUi';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, radii, spacing, type } from '../theme';

function labelFor(miles: number, unit: RiderProfile['unitSystem']): string {
  if (unit === 'km') return `${Math.round(miles * 16.09344) / 10} km`;
  return miles === 0.5 ? '½ mile' : miles === 1 ? '1 mile' : `${miles} miles`;
}

export function NearbyRangeSettings(): React.JSX.Element | null {
  const { riderId } = useAuth();
  return Platform.OS === 'ios' && riderId ? <RangePicker key={riderId} /> : null;
}

function RangePicker() {
  const { client, riderId } = useAuth();
  const focused = useIsFocused();
  const [profile, setProfile] = React.useState<RiderProfile | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<'load' | 'save' | null>(null);
  const generation = React.useRef(0);
  const inFlight = React.useRef(false);
  const stillFocused = React.useRef(focused);
  stillFocused.current = focused;
  const load = React.useCallback(async () => {
    if (inFlight.current) return;
    const run = generation.current;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      const loaded = await client.getProfile(riderId);
      if (run === generation.current) setProfile(loaded);
    } catch {
      if (run === generation.current) setError('load');
    } finally {
      if (run === generation.current) {
        inFlight.current = false;
        setLoading(false);
      }
    }
  }, [client, riderId]);

  React.useEffect(() => {
    if (!focused) return undefined;
    setPending(false);
    void load();
    return () => {
      generation.current += 1;
      inFlight.current = false;
    };
  }, [focused, load]);

  async function save(miles: number) {
    if (!stillFocused.current || AppState.currentState === 'background' || inFlight.current || error === 'load') return;
    const run = generation.current;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const saved = await client.updateProfile(riderId, { nearbyRangeMiles: miles });
      // Never reflect a range until the server confirms it. Older servers
      // either reject the field or omit it; neither is a successful save.
      if (saved.nearbyRangeMiles === undefined) throw new Error('Range is not supported');
      if (run === generation.current) setProfile(saved);
    } catch {
      if (run === generation.current) setError('save');
    } finally {
      if (run === generation.current) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  // Older servers do not provide this choice. Never expose unsupported controls.
  if (profile && profile.nearbyRangeMiles === undefined) return null;
  if (!profile) return (
    <SettingsGroup title="Nearby Voice range">
      {error === 'load' ? (
        <RiderStatusBanner tone="error" message="Couldn’t load your range."
          action={{ label: 'Retry loading range', text: 'Retry', onPress: () => void load() }} />
      ) : (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.accentInk} size="small" />
          <Text accessibilityLiveRegion="polite" style={styles.statusText}>Checking your range…</Text>
        </View>
      )}
    </SettingsGroup>
  );

  const selected = effectiveNearbyRange(profile.zoneTier, profile.nearbyRangeMiles);
  const limit = TIER_RADIUS_MILES[profile.zoneTier];
  const usingDefault = profile.nearbyRangeMiles === null;
  return (
    <SettingsGroup title="Nearby Voice range" note="Both riders must be within each other’s range. Private Group Rides are unchanged.">
      <View style={styles.summary}>
        <View style={styles.summaryRow} accessible accessibilityLabel={`${loading || error === 'load' ? 'Last confirmed range' : 'Current range'}, ${labelFor(selected, profile.unitSystem)}`}>
          <Text style={styles.summaryLabel}>{loading || error === 'load' ? 'Last confirmed range' : 'Current range'}</Text>
          <Text style={styles.summaryValue}>{labelFor(selected, profile.unitSystem)}</Text>
        </View>
        <View style={styles.summaryRow} accessible accessibilityLabel={`${loading || error === 'load' ? 'Last confirmed plan limit' : 'Plan limit'}, ${labelFor(limit, profile.unitSystem)}`}>
          <Text style={styles.summaryLabel}>{loading || error === 'load' ? 'Last confirmed plan limit' : 'Plan limit'}</Text>
          <Text style={styles.summaryValue}>{labelFor(limit, profile.unitSystem)}</Text>
        </View>
      </View>
      {loading ? <Text accessibilityLiveRegion="polite" style={styles.progress}>Checking your range…</Text> : null}
      {pending ? <Text accessibilityLiveRegion="polite" style={styles.progress}>Saving range…</Text> : null}
      {error === 'load' ? <RiderStatusBanner tone="error" message="Couldn’t refresh your range. Last confirmed choice is shown."
        action={{ label: 'Retry loading range', text: 'Retry', onPress: () => void load() }} /> : null}
      {error === 'save' ? <RiderStatusBanner tone="error" message="Couldn’t save your range. Reopen this page if your plan changed." /> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel="Nearby Voice range choices">
        {nearbyRangeOptions(profile.zoneTier).map(miles => {
          const chosen = miles === selected;
          const fixed = chosen && !usingDefault;
          const disabled = !focused || loading || pending || error === 'load' || fixed;
          const name = labelFor(miles, profile.unitSystem);
          return (
            <Pressable key={miles} accessibilityRole="radio" accessibilityLabel={miles === limit ? `${name}, plan maximum` : name}
              accessibilityHint={chosen && usingDefault ? 'Tap to keep this distance' : undefined}
              accessibilityState={{ selected: chosen, checked: chosen, disabled, busy: pending }} disabled={disabled}
              style={({ pressed }) => [styles.option, chosen && styles.optionSelected, pressed && !disabled && pressedFeedback]} onPress={() => void save(miles)}>
              <View style={[styles.optionRadio, chosen && styles.optionRadioSelected]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                {chosen ? <Ionicons name="checkmark" size={17} color={colors.accentInk} accessible={false} /> : null}
              </View>
              <View style={styles.optionCopy}>
                <Text style={styles.optionName}>{name}</Text>
                {miles === limit ? <Text style={styles.optionDetail}>{chosen && usingDefault ? 'Plan default. Tap to keep this distance.' : 'Plan maximum'}</Text> : null}
              </View>
              {chosen ? <Text style={styles.selectedLabel}>Selected</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </SettingsGroup>
  );
}

const styles = StyleSheet.create({
  loading: { padding: spacing.md, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  statusText: { ...type.caption, color: colors.textSecondary, flexShrink: 1 },
  progress: { ...type.caption, color: colors.textSecondary, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  summary: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.sm, backgroundColor: colors.surfaceRaised },
  summaryRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.xs },
  summaryLabel: { ...type.caption, color: colors.textSecondary, flexShrink: 1 },
  summaryValue: { ...type.subheading, color: colors.textPrimary, flexShrink: 1 },
  option: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  optionSelected: { backgroundColor: colors.accentSoft },
  optionRadio: { width: 22, height: 22, borderRadius: radii.pill, borderWidth: 1, borderColor: colors.textMuted, justifyContent: 'center', alignItems: 'center' },
  optionRadioSelected: { borderColor: colors.accentInk },
  optionCopy: { flexGrow: 1, flexShrink: 1, flexBasis: 96, minWidth: 0, gap: 2 },
  optionName: { ...type.body, color: colors.textPrimary, fontWeight: '700' },
  optionDetail: { ...type.caption, color: colors.textSecondary },
  selectedLabel: { ...type.caption, color: colors.accentInk, fontWeight: '700', flexShrink: 1 },
});
