import type { ThemeColors } from '../theme';
import { useNavigationPalette, typographyForPalette } from '../navigationTone';
import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { HazardReport } from '@rider-comms/shared';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors as adaptiveColors, darkColors, elevation, MIN_TOUCH_TARGET, radii, spacing } from '../theme';
import { HazardMarkerIcon } from './HazardIcon';
import { HAZARD_TYPE_META } from '../screens/HazardReportSheet';
import { useMapSheetSurface } from '../screens/mapSheetSurface';

export function hazardAgeLabel(timestampMs: number, nowMs = Date.now()): string {
  const minutes = Math.max(0, Math.round((nowMs - timestampMs) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

export function HazardDetailCard({
  hazard,
  fused = false,
  bottomInset,
  onDismiss,
  onVote,
  notice,
}: {
  hazard: HazardReport;
  fused?: boolean;
  /** Confirms the rider's own report, e.g. "Accident reported." */
  notice?: string | null;
  bottomInset: number;
  onDismiss: () => void;
  onVote: (hazardId: string, direction: 'confirm' | 'deny') => void | Promise<void>;
}): React.JSX.Element {
  const { night, palette: colors } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  const mapSheetSurface = useMapSheetSurface();
  const meta = HAZARD_TYPE_META[hazard.type];
  return (
    <View
      testID="map-hazard-panel"
      style={[styles.card, fused ? [mapSheetSurface.shape, mapSheetSurface.dock, { paddingBottom: bottomInset }] : { bottom: bottomInset }]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${meta.label}. Reported ${hazardAgeLabel(hazard.createdAt)}.`}
    >
      <View style={styles.head}>
        <View style={styles.icon}>
          <HazardMarkerIcon type={hazard.type} size={32} selected />
        </View>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={styles.title}>{meta.label}</Text>
          <Text style={styles.meta}>Reported {hazardAgeLabel(hazard.createdAt)}</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss road report"
          hitSlop={4}
          style={({ pressed }) => [styles.dismiss, pressed && styles.dismissPressed]}
          onPress={onDismiss}
        >
          <Ionicons name="close" size={19} color={colors.textSecondary} />
        </Pressable>
      </View>
      {notice ? (
        <View style={styles.notice}>
          <Ionicons name="checkmark-circle" size={16} color={colors.success} />
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}
      <View style={styles.feedback}>
        <Text style={styles.feedbackPrompt}>Can you confirm this report?</Text>
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Still there, ${hazard.confirmations} confirmations`}
            style={({ pressed }) => [styles.voteButton, pressed && styles.votePressed]}
            onPress={() => void onVote(hazard.id, 'confirm')}
          >
            <Text style={styles.voteLabel}>Still there</Text>
            <View style={[styles.count, styles.confirmCount]}>
              <Text style={[styles.countText, { color: colors.accentInk }]}>{hazard.confirmations}</Text>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Gone, ${hazard.denials} reports`}
            accessibilityHint="Casts a vote. It doesn’t remove the report."
            style={({ pressed }) => [styles.voteButton, pressed && styles.votePressed]}
            onPress={() => void onVote(hazard.id, 'deny')}
          >
            <Text style={styles.voteLabel}>Gone</Text>
            <View style={[styles.count, styles.denyCount]}>
              <Text style={[styles.countText, { color: colors.danger }]}>{hazard.denials}</Text>
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors, type = typographyForPalette(colors)) => StyleSheet.create({
  card: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    zIndex: 11,
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    ...elevation.raised,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  icon: {
    width: 42,
    height: 42,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.accentSoft,
  },
  copy: { minWidth: 0, flex: 1 },
  title: { ...type.subheading, color: colors.textPrimary, fontWeight: '800' },
  meta: { ...type.caption, color: colors.textMuted, marginTop: 2 },
  dismiss: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: MIN_TOUCH_TARGET / 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surfaceRaised,
  },
  dismissPressed: { opacity: 0.7 },
  feedback: { gap: spacing.xs, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  feedbackPrompt: { ...type.caption, color: colors.textMuted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noticeText: { ...type.caption, flex: 1, color: colors.textPrimary, fontWeight: '700' },
  voteButton: {
    minWidth: 108,
    minHeight: MIN_TOUCH_TARGET,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: 11,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.surfaceRaised,
  },
  votePressed: { opacity: 0.7 },
  voteLabel: { ...type.caption, color: colors.textPrimary, fontWeight: '800' },
  count: {
    minWidth: 24,
    height: 24,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.surfaceRaised,
  },
  confirmCount: { backgroundColor: colors.accentSoft },
  denyCount: { backgroundColor: colors.dangerSurface },
  countText: { ...type.caption, color: colors.textSecondary, fontWeight: '800', lineHeight: 17 },
});

const defaultStyles = makeStyles(adaptiveColors);
const nightStyles = makeStyles(darkColors);
