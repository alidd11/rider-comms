import * as React from 'react';
import { Pressable, View, type PressableProps, type ViewStyle } from 'react-native';
import { RoadHazardIcon } from '../components/RoadHazardIcon';
import { useNavigationPalette } from '../navigationTone';
import { pressedFeedback, spacing, type ThemeColors } from '../theme';
import { MapControlGlow, type MapNoticeTone } from './MapHeaderWarning';
import { MAP_ACTION_SIZE, styles } from './MapScreen.styles';

export function iosMapTilePosition(bottom: number, side: 'left' | 'right', upper = false, inset = 0): ViewStyle {
  return { position: 'absolute', [side]: inset + spacing.md, bottom: bottom + (upper ? MAP_ACTION_SIZE + spacing.sm : 0), zIndex: 10 };
}

function iosMapTileSurface(palette: ThemeColors): [ViewStyle, ViewStyle] {
  return [styles.mapActionButton, { backgroundColor: palette.surfaceRaised, borderColor: palette.border, borderWidth: 1 }];
}

type Props = Omit<PressableProps, 'children' | 'style' | 'accessibilityLabel'> & {
  accessibilityLabel: string;
  children: (color: string) => React.ReactNode;
  active?: boolean;
  tone?: MapNoticeTone | null;
  glowTestID?: string;
};

/** One treatment for the iPhone map's four icon-only actions. */
export function IOSMapControlTile({ accessibilityLabel, children, active, tone, glowTestID, ...props }: Props): React.JSX.Element {
  const { palette, night } = useNavigationPalette();
  return (
    <Pressable accessibilityRole="button" {...props} accessibilityLabel={accessibilityLabel} style={({ pressed }) => [
      ...iosMapTileSurface(palette),
      { opacity: props.disabled ? 0.55 : 1 },
      pressed && pressedFeedback,
    ]}>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {children(active ? palette.accentInk : palette.textPrimary)}
      </View>
      {tone && glowTestID ? <MapControlGlow tone={tone} night={night} testID={glowTestID} /> : null}
    </Pressable>
  );
}

/** The rail uses the same foreground as its other glyphs, including at night. */
export function IOSMapHazardTile(props: Omit<Props, 'children'>): React.JSX.Element {
  return <IOSMapControlTile {...props}>{(color) => <RoadHazardIcon size={24} color={color} />}</IOSMapControlTile>;
}

/** Noninteractive private-group status, not a second microphone control. */
export function IOSMapStatusTile({ style, label, children }: {
  style: ViewStyle;
  label: string;
  children: (color: string) => React.ReactNode;
}): React.JSX.Element {
  const { palette } = useNavigationPalette();
  return (
    <View style={[...iosMapTileSurface(palette), style]}
      testID="ios-map-group-status" accessible accessibilityRole="text" accessibilityLabel={label} pointerEvents="none">
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {children(palette.textPrimary)}
      </View>
    </View>
  );
}
