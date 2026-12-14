import * as React from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { effectiveNearbyRange, nearbyRangeOptions, TIER_RADIUS_MILES, type RiderProfile } from '@rider-comms/shared';
import { useAuth } from '../auth/AuthContext';
import { useMovementSafety, useMovementSpeed } from '../safety/MovementSafetyContext';
import { SettingsGroup } from './SettingsListUi';
import { styles } from './SettingsScreen.styles';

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
  const { lockedForSafety, movementState } = useMovementSafety();
  const speedMps = useMovementSpeed();
  const focused = useIsFocused();
  const canEdit = focused && !lockedForSafety && movementState === 'stationary'
    && speedMps !== null && Number.isFinite(speedMps) && speedMps >= 0 && speedMps <= 0.5;
  const [profile, setProfile] = React.useState<RiderProfile | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState(false);
  const generation = React.useRef(0);
  const inFlight = React.useRef(false);
  const safe = React.useRef(canEdit);
  safe.current = canEdit;
  const load = React.useCallback(async () => {
    if (inFlight.current) return;
    const run = generation.current;
    inFlight.current = true;
    setError(false);
    try {
      const loaded = await client.getProfile(riderId);
      if (run === generation.current) setProfile(loaded);
    } catch {
      if (run === generation.current) setError(true);
    } finally {
      if (run === generation.current) inFlight.current = false;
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
    if (!safe.current || AppState.currentState === 'background' || inFlight.current) return;
    const run = generation.current;
    inFlight.current = true;
    setPending(true);
    setError(false);
    try {
      const saved = await client.updateProfile(riderId, { nearbyRangeMiles: miles });
      // Never reflect a range until the server confirms it. Older servers
      // either reject the field or omit it; neither is a successful save.
      if (saved.nearbyRangeMiles === undefined) throw new Error('Range is not supported');
      if (run === generation.current) setProfile(saved);
    } catch {
      if (run === generation.current) setError(true);
    } finally {
      if (run === generation.current) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  if (!profile) return error ? (
    <SettingsGroup title="Nearby Voice range" note="Couldn’t load your range.">
      <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.tierRow}>
        <Text style={styles.tierName}>Retry loading range</Text>
      </Pressable>
    </SettingsGroup>
  ) : null;
  if (profile.nearbyRangeMiles === undefined) return null;

  const selected = effectiveNearbyRange(profile.zoneTier, profile.nearbyRangeMiles);
  const limit = TIER_RADIUS_MILES[profile.zoneTier];
  return (
    <SettingsGroup title="Nearby Voice range" note="Both riders must be within each other’s range. Private Group Rides are unchanged.">
      {!canEdit ? <Text style={styles.pageSectionNote}>Park to change your range.</Text> : null}
      {pending ? <Text accessibilityLiveRegion="polite" style={styles.pageSectionNote}>Saving range…</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.pageSectionNote}>Couldn’t save your range. Reopen this page if your plan changed.</Text> : null}
      {nearbyRangeOptions(profile.zoneTier).map(miles => {
        const chosen = miles === selected;
        const fixed = chosen && profile.nearbyRangeMiles !== null;
        const disabled = !canEdit || pending || fixed;
        const name = labelFor(miles, profile.unitSystem);
        return (
          <Pressable key={miles} accessibilityRole="radio" accessibilityLabel={miles === limit ? `${name}, plan maximum` : name}
            accessibilityState={{ selected: chosen, disabled }} disabled={disabled}
            style={[styles.tierRow, chosen && styles.tierRowSelected]} onPress={() => void save(miles)}>
            <View style={styles.tierRadio}>{chosen && <View style={styles.tierRadioDot} />}</View>
            <View style={styles.tierInfo}>
              <Text style={styles.tierName}>{name}</Text>
              {miles === limit ? <Text style={styles.tierBlurb}>{chosen && !fixed ? 'Plan default. Tap to keep this distance.' : 'Plan maximum'}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </SettingsGroup>
  );
}
