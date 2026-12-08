import * as React from 'react';
import { View, Text, StyleSheet, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { StyleProp, ViewStyle } from 'react-native';
import { colors, MIN_TOUCH_TARGET, spacing, type, pressedFeedback } from '../theme';

type ScreenHeaderProps = {
  title: string;
  action?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Shows a back chevron before the title (screens pushed on the stack). */
  onBack?: () => void;
  /** What the back chevron says to screen readers. */
  backLabel?: string;
  backTestID?: string;
};

/** Shared hierarchy for every non-map root screen. */
export function ScreenHeader({ title, action, style, onBack, backLabel = 'Go back', backTestID }: ScreenHeaderProps): React.JSX.Element {
  const ios = Platform.OS === 'ios';
  return (
    <View style={[styles.header, ios && styles.iosHeader, style]}>
      {onBack ? (
        <Pressable testID={backTestID} accessibilityRole="button" accessibilityLabel={backLabel} onPress={onBack} hitSlop={ios ? undefined : 8} style={({ pressed }) => [styles.back, ios && styles.iosBack, pressed && pressedFeedback]}>
          <Ionicons name="chevron-back" size={26} color={colors.textPrimary} />
        </Pressable>
      ) : null}
      <View style={styles.copy}>
        <Text numberOfLines={ios ? undefined : 1} style={[styles.title, ios && type.title]} accessibilityRole="header">{title}</Text>
      </View>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

type ScreenHeaderActionProps = {
  open: boolean;
  onPress: () => void;
  label: string;
  closeLabel: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  showLabel?: boolean;
};

/** A tool toggle is not a primary button, even while its panel is open. */
export function ScreenHeaderAction({ open, onPress, label, closeLabel, icon, showLabel = false }: ScreenHeaderActionProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={open ? closeLabel : label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.toolButton, showLabel && !open && styles.labelledToolButton, open && styles.toolButtonOpen, pressed && pressedFeedback]}
    >
      <Ionicons name={open ? 'close' : icon} size={showLabel && !open ? 17 : 21} color={colors.textPrimary} />
      {showLabel && !open ? <Text style={styles.toolLabel}>{label}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toolButton: {
    width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, borderRadius: MIN_TOUCH_TARGET / 2,
    borderWidth: StyleSheet.hairlineWidth, borderColor: 'transparent',
    alignItems: 'center', justifyContent: 'center',
  },
  labelledToolButton: { width: undefined, height: undefined, minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', paddingHorizontal: spacing.sm, gap: 5, backgroundColor: colors.surfaceRaised, borderColor: colors.border },
  toolLabel: { ...type.caption, color: colors.textPrimary, fontWeight: '700', flexShrink: 1 },
  toolButtonOpen: { backgroundColor: colors.surfaceRaised, borderColor: colors.border },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    marginBottom: 13,
  },
  iosHeader: { alignItems: 'center', gap: spacing.sm },
  copy: { flex: 1, minWidth: 0 },
  title: { ...type.title, fontSize: 28, lineHeight: 31, letterSpacing: -0.9 },
  action: { paddingTop: 0 },
  iosBack: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET },
  back: { width: MIN_TOUCH_TARGET - 8, height: 31, marginLeft: -spacing.sm, alignItems: 'center', justifyContent: 'center' },
});
