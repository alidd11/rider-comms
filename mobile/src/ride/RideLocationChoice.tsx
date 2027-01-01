import * as React from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { colors, radii, spacing, type } from '../theme';

export function showRideLocationUnavailable(): void {
  Alert.alert('Location not shared', 'You’re in the ride. To share your location, check permission and try again from Group Ride.');
}

export function RideLocationChoice({ value, onChange, disabled }: {
  value: boolean;
  onChange: (value: boolean) => void;
  disabled: boolean;
}): React.JSX.Element {
  return (
    <View style={styles.row} testID="ride-location-choice">
      <View style={styles.copy}>
        <Text style={styles.title}>Share my live location</Text>
        <Text style={styles.description}>Optional. Only riders in this ride can see your location.</Text>
      </View>
      <Switch value={value} onValueChange={onChange} disabled={disabled}
        trackColor={{ false: colors.switchTrackOff, true: colors.accent }}
        ios_backgroundColor={colors.switchTrackOff} accessibilityLabel="Share my live location with this ride" />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm + spacing.xs, backgroundColor: colors.surfaceRaised, borderRadius: radii.md },
  copy: { flex: 1, minWidth: 0, gap: spacing.xs },
  title: { ...type.subheading, color: colors.textPrimary },
  description: { ...type.caption, color: colors.textSecondary },
});
