import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, MIN_TOUCH_TARGET, spacing, type } from '../theme';
import { navigationGuidancePanelColors } from '../navigationTone';

export const MAP_HEADER_BUTTON_SIZE = 50;

export function MapHeaderWarning({ message, top, action, onAction, onHeight, warning = false, night = false }: {
  message: string;
  top: number;
  action: 'retry' | 'dismiss';
  onAction: () => void;
  onHeight: (height: number) => void;
  warning?: boolean;
  night?: boolean;
}): React.JSX.Element {
  const tone = warning ? colors.warning : colors.danger;
  React.useEffect(() => () => onHeight(0), [onHeight]);
  return (
    <>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
        testID="map-warning-glow" style={styles.glow}>
        <View style={[styles.halo, { borderColor: tone }]} />
        <View style={[styles.middle, { borderColor: tone }]} />
        <View style={[styles.rim, { borderColor: tone }]} />
      </View>
      <View testID="map-header-warning" style={[styles.card, { top, backgroundColor: night ? navigationGuidancePanelColors.night : navigationGuidancePanelColors.day }]}
        onLayout={({ nativeEvent }) => onHeight(Math.ceil(nativeEvent.layout.height))}>
        <Text accessibilityRole="alert" accessibilityLiveRegion={warning ? 'polite' : 'assertive'} style={styles.message}>{message}</Text>
        <Pressable onPress={onAction} style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          accessibilityRole="button" accessibilityLabel={action === 'retry' ? 'Retry Nearby Voice' : 'Dismiss map message'}>
          <Ionicons name={action === 'retry' ? 'refresh' : 'close'} size={20} color={navigationGuidancePanelColors.text} />
        </Pressable>
      </View>
    </>
  );
}

const side = spacing.md + MAP_HEADER_BUTTON_SIZE + spacing.sm;
const screenEdges = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;
const styles = StyleSheet.create({
  glow: { ...screenEdges, zIndex: 25 },
  halo: { ...screenEdges, borderRadius: 42, borderWidth: 10, opacity: 0.12 },
  middle: { ...screenEdges, borderRadius: 42, borderWidth: 5, opacity: 0.24 },
  rim: { ...screenEdges, borderRadius: 42, borderWidth: 2, opacity: 0.8 },
  card: {
    position: 'absolute', left: side, right: side, zIndex: 12,
    flexDirection: 'row', alignItems: 'center', minHeight: MAP_HEADER_BUTTON_SIZE,
    paddingLeft: spacing.sm, borderRadius: 18,
  },
  message: { ...type.caption, color: navigationGuidancePanelColors.text, flex: 1, paddingVertical: spacing.xs, fontWeight: '700' },
  action: { width: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.65 },
});
