import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors, darkColors, MIN_TOUCH_TARGET, spacing } from '../theme';
import { navigationGuidancePanelColors } from '../navigationTone';
import { styles as mapStyles } from './MapScreen.styles';

export const MAP_HEADER_BUTTON_SIZE = 50;

export function MapHeaderWarning({ message, top, action, onAction, onHeight, warning = false, night = false, showGlow = true, fused = false }: {
  message: string;
  top: number;
  action?: 'retry' | 'dismiss';
  onAction?: () => void;
  onHeight: (height: number) => void;
  warning?: boolean;
  night?: boolean;
  showGlow?: boolean;
  fused?: boolean;
}): React.JSX.Element {
  const tone = mapNoticeColor(warning ? 'warning' : 'error', night);
  return (
    <>
      {showGlow && <MapHeaderEdgeGlow tone={tone} testID="map-warning-glow" />}
      <MapNoticeSurface testID="map-header-warning" top={top} night={night} fused={fused} onHeight={onHeight} reserveTrailing={Boolean(action)}>
        <Ionicons name={warning ? 'warning-outline' : 'alert-circle-outline'} size={18}
          color={navigationGuidancePanelColors.text} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <Text accessibilityRole="alert" accessibilityLiveRegion={warning ? 'polite' : 'assertive'} style={[mapNoticeTypography.body, styles.message]}>{message}</Text>
        {action ? (
          <Pressable onPress={onAction} style={({ pressed }) => [styles.action, pressed && styles.pressed]}
            accessibilityRole="button" accessibilityLabel={action === 'retry' ? 'Retry Nearby Voice' : 'Dismiss map message'}>
            <Ionicons name={action === 'retry' ? 'refresh' : 'close'} size={20} color={navigationGuidancePanelColors.text} />
          </Pressable>
        ) : null}
      </MapNoticeSurface>
    </>
  );
}

export type MapNoticeTone = 'positive' | 'warning' | 'error';

export function selectMapNoticeTone(...tones: (MapNoticeTone | null)[]): MapNoticeTone | null {
  return tones.includes('error') ? 'error' : tones.includes('warning') ? 'warning' : tones.includes('positive') ? 'positive' : null;
}

export function mapNoticeColor(tone: MapNoticeTone, night: boolean): string {
  const palette = night ? darkColors : colors;
  return tone === 'positive' ? palette.success : tone === 'warning' ? palette.warning : palette.danger;
}

/** An inset halo only on the action receiving feedback. It never takes taps
 * or announces a second status alongside the control's existing label. */
export function MapControlGlow({ tone, night, testID }: {
  tone: MapNoticeTone | null;
  night: boolean;
  testID: string;
}): React.JSX.Element | null {
  if (!tone) return null;
  const color = mapNoticeColor(tone, night);
  return (
    <View testID={testID} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={styles.controlGlow}>
      <View style={[styles.controlHalo, { borderColor: color }]} />
      <View testID={`${testID}-rim`} style={[styles.controlRim, { borderColor: color }]} />
    </View>
  );
}

export function mapHeaderPanelColor(night: boolean): string {
  return night ? navigationGuidancePanelColors.night : navigationGuidancePanelColors.day;
}

export function MapHeaderEdgeGlow({ tone, testID }: { tone: string; testID: string }): React.JSX.Element {
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      testID={testID} style={styles.glow}>
      <View style={[styles.halo, { borderColor: tone }]} />
      <View style={[styles.middle, { borderColor: tone }]} />
      <View testID={`${testID}-rim`} style={[styles.rim, { borderColor: tone }]} />
    </View>
  );
}

const side = spacing.md + MAP_HEADER_BUTTON_SIZE + spacing.sm;
const screenEdges = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;
export const mapNoticeTypography = StyleSheet.create({
  title: { color: navigationGuidancePanelColors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  body: { color: navigationGuidancePanelColors.text, fontSize: 16, lineHeight: 22 },
});

const styles = StyleSheet.create({
  // The outer pixels are clipped by the physical screen corners, so keep all
  // glow layers several points inside the canvas. The overlay never takes taps.
  glow: { ...screenEdges, top: 6, left: 6, right: 6, bottom: 6, zIndex: 25 },
  controlGlow: { ...screenEdges, top: 1, left: 1, right: 1, bottom: 1 },
  controlHalo: { ...screenEdges, borderRadius: 12, borderWidth: 5, opacity: 0.24 },
  controlRim: { ...screenEdges, borderRadius: 12, borderWidth: 2, opacity: 0.95 },
  halo: { ...screenEdges, borderRadius: 52, borderWidth: 10, opacity: 0.16 },
  middle: { ...screenEdges, borderRadius: 52, borderWidth: 5, opacity: 0.30 },
  rim: { ...screenEdges, borderRadius: 52, borderWidth: 2, opacity: 0.86 },
  message: { flex: 1, minWidth: 0, paddingVertical: spacing.xs, fontWeight: '600' },
  action: { width: MIN_TOUCH_TARGET, minHeight: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.65 },
});

/** When fused, the navigation-panel backdrop spans the safe area. Only the
 * content action receives touches; the avatar and map remain independent. */
export function MapNoticeSurface({ children, testID, top, night, fused = false, onHeight, announcement = false, reserveTrailing = true }: {
  children: React.ReactNode;
  testID: string;
  top: number;
  night: boolean;
  fused?: boolean;
  onHeight?: (height: number) => void;
  announcement?: boolean;
  reserveTrailing?: boolean;
}): React.JSX.Element {
  React.useEffect(() => () => onHeight?.(0), [onHeight]);
  const color = mapHeaderPanelColor(night);
  const measure = onHeight
    ? ({ nativeEvent }: import('react-native').LayoutChangeEvent) => onHeight(Math.ceil(nativeEvent.layout.height))
    : undefined;
  if (!fused) {
    return <View testID={testID} pointerEvents="box-none" onLayout={measure}
      style={[surface.card, announcement && surface.announcement, { top, backgroundColor: color }]}>{children}</View>;
  }
  return (
    <View testID={`${testID}-surface`} pointerEvents="box-none"
      style={[mapStyles.navigationBannerFused, surface.shell, { paddingTop: top }]}>
      <View testID={`${testID}-backdrop`} pointerEvents="none" accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[screenEdges, surface.backdrop, { backgroundColor: color }]} />
      <View testID={testID} pointerEvents="box-none" onLayout={measure} style={[surface.fusedRow, !reserveTrailing && surface.noTrailingControl]}>{children}</View>
    </View>
  );
}

const surface = StyleSheet.create({
  card: {
    position: 'absolute', left: side, right: side, zIndex: 12,
    flexDirection: 'row', alignItems: 'center', minHeight: MAP_HEADER_BUTTON_SIZE,
    paddingLeft: spacing.sm, gap: spacing.xs, borderRadius: 18,
  },
  announcement: { zIndex: 9 },
  shell: { position: 'absolute', zIndex: 12 },
  backdrop: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  fusedRow: {
    marginHorizontal: side, flexDirection: 'row', alignItems: 'center',
    minHeight: MAP_HEADER_BUTTON_SIZE, paddingLeft: spacing.sm, gap: spacing.sm,
    paddingTop: spacing.sm, paddingBottom: spacing.xs,
  },
  noTrailingControl: { marginRight: spacing.lg },
});
