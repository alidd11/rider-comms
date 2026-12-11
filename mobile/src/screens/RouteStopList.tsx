import type { ThemeColors } from '../theme';
import { useNavigationPalette } from '../navigationTone';
import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors as adaptiveColors, darkColors, pressedFeedback, spacing } from '../theme';
import type { NavigationStop, RoutePreviewStopAction } from './useInAppNavigation';
import { MapControlGlow } from './MapHeaderWarning';
import { IOS_ROUTE_STOP_LIMIT } from './navigationStopPolicy';

export function RouteStopNumber({ number }: { number: number | 'S' }): React.JSX.Element {
  const { night } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  return <View style={styles.number}><Text style={styles.numberText}>{number}</Text></View>;
}

export function RouteStopList({ stops, busy, issue, onMove, onRemove }: {
  stops: readonly NavigationStop[];
  busy: boolean;
  issue?: RoutePreviewStopAction | null;
  onMove: (index: number, direction: -1 | 1) => void;
  onRemove: (index: number) => void;
}): React.JSX.Element | null {
  const { night } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  if (stops.length === 0) return null;
  return (
    <View testID="route-stop-list" accessibilityState={{ busy }} style={styles.list}>
      <Text style={styles.heading} accessibilityRole="header">Stops</Text>
      {stops.length >= IOS_ROUTE_STOP_LIMIT ? <Text style={styles.heading}>Remove a stop to add another.</Text> : null}
      {stops.map((stop, index) => (
        <View key={`${stop.lat}:${stop.lon}`} style={styles.row}>
          <RouteStopNumber number={index + 1} />
          <Text style={styles.label} accessibilityLabel={`Stop ${index + 1}: ${stop.label}`}>{stop.label}</Text>
          {index > 0 ? (
            <StopAction icon="chevron-up" label={`Move ${stop.label} earlier`} busy={busy} failed={issue?.index === index && issue.action === 'earlier'} onPress={() => onMove(index, -1)} />
          ) : null}
          {index < stops.length - 1 ? (
            <StopAction icon="chevron-down" label={`Move ${stop.label} later`} busy={busy} failed={issue?.index === index && issue.action === 'later'} onPress={() => onMove(index, 1)} />
          ) : null}
          <StopAction icon="close" label={`Remove ${stop.label}`} busy={busy} failed={issue?.index === index && issue.action === 'remove'} onPress={() => onRemove(index)} />
        </View>
      ))}
    </View>
  );
}

function StopAction({ icon, label, busy, failed, onPress }: {
  icon: 'chevron-up' | 'chevron-down' | 'close';
  label: string;
  busy: boolean;
  failed: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { night, palette: colors } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  return (
    <Pressable style={({ pressed }) => [styles.action, pressed && pressedFeedback]}
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy }}
      disabled={busy} onPress={onPress}>
      <Ionicons name={icon} size={20} color={colors.textPrimary} />
      {failed && <MapControlGlow tone="error" night={night} testID="route-preview-stop-glow" />}
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  list: { paddingVertical: spacing.sm },
  heading: { color: colors.textSecondary, fontWeight: '700', marginBottom: spacing.xs },
  row: { minHeight: 48, gap: spacing.xs, paddingLeft: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, flexDirection: 'row', alignItems: 'center' },
  label: { flex: 1, color: colors.textPrimary, fontSize: 15, fontWeight: '600' },
  number: { minWidth: 27, minHeight: 27, borderRadius: 16, backgroundColor: colors.accent, borderWidth: 2, borderColor: colors.surface, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  numberText: { color: colors.accentText, fontSize: 14, fontWeight: '800' },
  action: { minWidth: 44, minHeight: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});

const defaultStyles = makeStyles(adaptiveColors);
const nightStyles = makeStyles(darkColors);
