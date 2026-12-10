import { StyleSheet } from 'react-native';
import { colors } from '../theme';

/** The iPhone map swaps content in an edge-to-edge bottom surface instead
 * of mixing an inset floating card with a flush browsing drawer. */
export const mapSheetSurface = StyleSheet.create({
  shape: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderColor: colors.border,
  },
  fill: { backgroundColor: colors.background },
  dock: { left: 0, right: 0, bottom: 0 },
});

export const COMPACT_MAP_SHEET_MIN_HEIGHT = 700;

export function mapSheetTopInset(windowHeight: number, safeTop: number): number {
  return Math.max(safeTop + 56, Math.round(windowHeight * 0.22));
}
