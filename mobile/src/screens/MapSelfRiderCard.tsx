import * as React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { navigationGuidancePanelColors } from '../navigationTone';
import { MIN_TOUCH_TARGET, spacing, type, pressedFeedback } from '../theme';
import { MapNoticeSurface } from './MapHeaderWarning';

export function useMapSelfRiderCard(available: boolean) {
  const [selected, setSelected] = React.useState(false);
  React.useEffect(() => {
    if (!available) setSelected(false);
  }, [available]);
  return {
    open: available && selected,
    show: available ? () => setSelected(true) : undefined,
    dismiss: () => setSelected(false),
  };
}

export function MapSelfRiderCard({ displayName, locationLabel, top, night, onHeight, onDismiss, onProfile }: {
  displayName: string;
  locationLabel: string;
  top: number;
  night: boolean;
  onHeight: (height: number) => void;
  onDismiss: () => void;
  onProfile: () => void;
}): React.JSX.Element {
  const name = displayName.trim() || 'You';
  return (
    <MapNoticeSurface testID="map-self-rider-card" top={top} night={night} fused onHeight={onHeight}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${name}. ${locationLabel}. View your profile`} onPress={onProfile}
        style={({ pressed }) => [styles.profile, pressed && pressedFeedback]}>
        <Text numberOfLines={2} style={styles.name}>{name}</Text>
        <Text style={styles.detail}>{locationLabel}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss rider card" onPress={onDismiss}
        style={({ pressed }) => [styles.dismiss, pressed && pressedFeedback]}>
        <RiderActionGlyph action="close" size={20} color={navigationGuidancePanelColors.text} />
      </Pressable>
    </MapNoticeSurface>
  );
}

const styles = StyleSheet.create({
  profile: { flex: 1, minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', paddingVertical: spacing.xs },
  name: { ...type.button, color: navigationGuidancePanelColors.text },
  detail: { ...type.caption, color: navigationGuidancePanelColors.text },
  dismiss: { width: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', alignItems: 'center' },
});
