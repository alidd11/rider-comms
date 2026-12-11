import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, MIN_TOUCH_TARGET, pressedFeedback, radii, spacing, type } from '../theme';

const tones = {
  error: { color: colors.danger, icon: 'alert-circle-outline' },
  warning: { color: colors.warning, icon: 'time-outline' },
  positive: { color: colors.success, icon: 'checkmark-circle-outline' },
} as const;

export type RiderStatusTone = keyof typeof tones;

/** Non-modal, in-flow counterpart of the map notice. Its trailing action has
 * an independent accessible target; the message is only announced once. */
export function RiderStatusBanner({ tone, message, action }: {
  tone: RiderStatusTone;
  message: string;
  action?: { label: string; text: string; onPress: () => void; disabled?: boolean };
}): React.JSX.Element {
  const { color, icon } = tones[tone];
  return (
    <View style={[styles.surface, { borderLeftColor: color }]}>
      <Ionicons name={icon} size={19} color={color} accessible={false}
        accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      <Text accessibilityRole={tone === 'error' ? 'alert' : undefined}
        accessibilityLiveRegion={tone === 'error' ? 'assertive' : 'polite'} style={styles.message}>{message}</Text>
      {action ? (
        <Pressable accessibilityRole="button" accessibilityLabel={action.label} disabled={action.disabled}
          accessibilityState={{ disabled: action.disabled ?? false }} onPress={action.onPress}
          style={({ pressed }) => [styles.action, pressed && pressedFeedback]}>
          <Text style={styles.actionText}>{action.text}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
/** Decorative state glow on the control that earned the status. The owning
 * control and message remain the only touch and accessibility targets. */
export function RiderActionGlow({ tone, testID }: { tone: RiderStatusTone; testID: string }): React.JSX.Element {
  const { color } = tones[tone];
  return (
    <View testID={testID} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.glow, { borderColor: color }]}>
      <View style={[styles.glowRim, { borderColor: color }]} />
    </View>
  );
}
const styles = StyleSheet.create({
  glow: { ...StyleSheet.absoluteFill, borderRadius: radii.md, borderWidth: 3, opacity: 0.55 },
  glowRim: { ...StyleSheet.absoluteFill, borderRadius: radii.md, borderWidth: 1 },
  surface: {
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm,
    paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderRadius: radii.md,
    borderWidth: 1, borderLeftWidth: 3, borderColor: colors.border, backgroundColor: colors.surface,
  },
  message: { ...type.caption, color: colors.textPrimary, flex: 1, minWidth: 104 },
  action: { minHeight: MIN_TOUCH_TARGET, minWidth: MIN_TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: spacing.xs },
  actionText: { ...type.button, color: colors.textPrimary, textDecorationLine: 'underline' },
});
