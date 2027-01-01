import * as React from 'react';
import { RiderActionGlyph } from './RiderActionGlyph';
import { View, Text, StyleSheet, Pressable, Platform } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { PressableProps, StyleProp, ViewStyle } from 'react-native';
import { colors, MIN_TOUCH_TARGET, spacing, type, pressedFeedback } from '../theme';

type ScreenHeaderProps = {
  title: string;
  titleTestID?: string;
  action?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Shows a back chevron before the title (screens pushed on the stack). */
  onBack?: () => void;
  /** What the back chevron says to screen readers. */
  backLabel?: string;
  backTestID?: string;
};

type HeaderGlyphButtonProps = Pick<PressableProps, 'onPress' | 'testID' | 'hitSlop'> & {
  action: 'back' | 'close';
  label: string;
  size: number;
  androidSize?: number;
  style?: StyleProp<ViewStyle>;
};

/** Decorative glyph; the button alone supplies the accessible name. */
export function HeaderGlyphButton({ action, label, size, androidSize, style, ...pressable }: HeaderGlyphButtonProps): React.JSX.Element {
  return (
    <Pressable {...pressable} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [style, pressed && pressedFeedback]}>
      <RiderActionGlyph action={action} size={size} androidSize={androidSize} />
    </Pressable>
  );
}

/** Shared hierarchy for every non-map root screen. */
export function ScreenHeader({ title, titleTestID, action, style, onBack, backLabel = 'Go back', backTestID }: ScreenHeaderProps): React.JSX.Element {
  const ios = Platform.OS === 'ios';
  return (
    <View style={[styles.header, ios && styles.iosHeader, style]}>
      {onBack ? (
        <HeaderGlyphButton action="back" label={backLabel} testID={backTestID} onPress={onBack}
          hitSlop={ios ? undefined : 8} size={24} androidSize={26} style={[styles.back, ios && styles.iosBack]} />
      ) : null}
      <View style={styles.copy}>
        <Text testID={titleTestID} numberOfLines={ios ? undefined : 1} style={[styles.title, ios && type.title]} accessibilityRole="header">{title}</Text>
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
  const showText = Platform.OS !== 'ios' && showLabel && !open;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={open ? closeLabel : label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.toolButton, showText && styles.labelledToolButton, open && styles.toolButtonOpen, pressed && pressedFeedback]}
    >
      {open ? <RiderActionGlyph action="close" androidSize={21} /> : <Ionicons name={icon} size={showText ? 17 : 22} color={colors.textPrimary} accessible={false} />}
      {showText ? <Text style={styles.toolLabel}>{label}</Text> : null}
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
