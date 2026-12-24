import type { ThemeColors } from '../theme';
import { useNavigationPalette, typographyForPalette } from '../navigationTone';
import * as React from 'react';
import { View, Text, Pressable, Modal, Platform, StyleSheet, Animated, ScrollView, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HazardType } from '@rider-comms/shared';
import { useMapSheetSurface } from './mapSheetSurface';
import { colors as adaptiveColors, darkColors, spacing, radii, pressedFeedback, MIN_TOUCH_TARGET } from '../theme';
import { HazardIcon } from '../components/HazardIcon';
import { SHEET_GRAB_ZONE, useDragToDismiss } from '../components/useDragToDismiss';

export const HAZARD_TYPE_META: Record<HazardType, { label: string; color: string }> = {
  police: { label: 'Police', color: adaptiveColors.accent },
  hidden_police: { label: 'Hidden police', color: adaptiveColors.accent },
  police_checkpoint: { label: 'Police checkpoint', color: adaptiveColors.accent },
  camera: { label: 'Mobile speed camera', color: adaptiveColors.accent },
  accident: { label: 'Accident', color: adaptiveColors.danger },
  road_closure: { label: 'Road closure', color: adaptiveColors.danger },
};

const HAZARD_TYPE_ORDER: HazardType[] = [
  'police',
  'hidden_police',
  'police_checkpoint',
  'camera',
  'accident',
  'road_closure',
];
const POLICE_TYPES: HazardType[] = ['police', 'hidden_police', 'police_checkpoint'];
const MAP_REPORT_TYPES: HazardType[] = ['accident', 'road_closure', 'police', 'camera'];

export const HAZARD_AUTO_CLOSE_SECONDS = 10;

export function HazardReportSheet({
  visible,
  confirmBeforeSending = false,
  stayOpenWhileParked = false,
  onClose,
  onReport,
}: {
  visible: boolean;
  confirmBeforeSending?: boolean;
  stayOpenWhileParked?: boolean;
  onClose: () => void;
  onReport: (type: HazardType) => void;
}): React.JSX.Element {
  const { night, palette: colors } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  const mapSheetSurface = useMapSheetSurface();
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const narrowGrid = width < 350 || fontScale >= 1.45;
  const sheetDrag = useDragToDismiss(onClose);
  // Keep the timed picker when moving or movement is unknown. If a rider
  // leaves a confirmed parked state, dismiss the parked picker immediately.
  const [remaining, setRemaining] = React.useState(HAZARD_AUTO_CLOSE_SECONDS);
  const [pendingType, setPendingType] = React.useState<HazardType | null>(null);
  const [policeTypesOpen, setPoliceTypesOpen] = React.useState(false);
  React.useEffect(() => {
    if (!visible || !confirmBeforeSending) {
      setPendingType(null);
      setPoliceTypesOpen(false);
    }
  }, [visible, confirmBeforeSending]);
  const selectedType = confirmBeforeSending ? pendingType : null;
  const showPoliceTypes = confirmBeforeSending && policeTypesOpen;
  const choices = confirmBeforeSending ? (showPoliceTypes ? POLICE_TYPES : MAP_REPORT_TYPES) : HAZARD_TYPE_ORDER;
  const wasParked = React.useRef(false);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  React.useEffect(() => {
    if (!visible) {
      wasParked.current = false;
      return undefined;
    }
    if (stayOpenWhileParked) {
      wasParked.current = true;
      return undefined;
    }
    if (wasParked.current) {
      wasParked.current = false;
      onCloseRef.current();
      return undefined;
    }
    let seconds = HAZARD_AUTO_CLOSE_SECONDS;
    setRemaining(seconds);
    const timer = setInterval(() => {
      seconds -= 1;
      setRemaining(seconds);
      if (seconds === 0) {
        clearInterval(timer);
        onCloseRef.current();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [visible, stayOpenWhileParked]);
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.backdrop} onPress={onClose}>
        <Animated.View style={{ transform: [{ translateY: sheetDrag.translateY }] }}>
        <Pressable testID="hazard-report-surface" accessible={false} style={[styles.sheet, Platform.OS === 'ios' && [mapSheetSurface.shape, mapSheetSurface.fill], { maxHeight: height - insets.top, paddingBottom: insets.bottom + spacing.md }]} onPress={(e) => e.stopPropagation()}>
          <View {...sheetDrag.panHandlers} style={SHEET_GRAB_ZONE}><View style={styles.handle} /></View>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>Report on the road</Text>
              <Text style={styles.subtitle}>{confirmBeforeSending
                ? 'Choose a type, then confirm to share it with nearby riders.'
                : 'Tap a type to report it to nearby riders. Reports fade over time.'}</Text>
            </View>
            <Pressable style={({ pressed }) => [styles.closeButton, pressed && pressedFeedback]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close report sheet">
              <Ionicons name="close" size={20} color={colors.textPrimary} />
            </Pressable>
          </View>
          {selectedType ? (
            <View style={styles.confirmPanel}>
              <Text style={styles.confirmTitle} accessibilityRole="header">Report {HAZARD_TYPE_META[selectedType].label.toLowerCase()}?</Text>
              <View style={styles.confirmActions}>
                <Pressable accessibilityRole="button" style={styles.confirmButton} onPress={() => setPendingType(null)}>
                  <Text style={styles.typeLabel}>Choose another type</Text>
                </Pressable>
                <Pressable accessibilityRole="button" style={[styles.confirmButton, styles.sendButton]} onPress={() => { setPendingType(null); onReport(selectedType); }}>
                  <Text style={styles.sendLabel}>Send report</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <>
              {showPoliceTypes ? (
                <Pressable accessibilityRole="button" accessibilityLabel="All report types" style={styles.categoryBack} onPress={() => setPoliceTypesOpen(false)}>
                  <Ionicons name="chevron-back" size={16} color={colors.accentInk} />
                  <Text style={styles.categoryBackLabel}>All report types</Text>
                </Pressable>
              ) : null}
              <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" style={styles.gridScroll} contentContainerStyle={styles.grid}>
                {choices.map((type) => {
                  const meta = HAZARD_TYPE_META[type];
                  const opensPoliceTypes = confirmBeforeSending && !showPoliceTypes && type === 'police';
                  return (
                    <Pressable accessibilityRole="button"
                      accessibilityHint={opensPoliceTypes ? 'Shows police report types' : undefined}
                      key={type}
                      style={({ pressed }) => [styles.typeButton, (narrowGrid || (confirmBeforeSending && !showPoliceTypes)) && styles.typeButtonWide, pressed && styles.typeButtonPressed]}
                      onPress={() => {
                        if (opensPoliceTypes) setPoliceTypesOpen(true);
                        else if (confirmBeforeSending) setPendingType(type);
                        else onReport(type);
                      }}
                    >
                      <View style={styles.typeIcon}>
                        <HazardIcon type={type} size={40} />
                      </View>
                      <Text style={styles.typeLabel}>{meta.label}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </>
          )}
          {!stayOpenWhileParked ? (
            <Text style={styles.autoClose} accessibilityLiveRegion="none">
              Closes in {remaining} seconds if you don’t pick one.
            </Text>
          ) : null}
        </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors, type = typographyForPalette(colors)) => StyleSheet.create({
  autoClose: { ...type.caption, textAlign: 'center', marginTop: spacing.md },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    padding: spacing.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderColor: colors.border,
  },
  handle: { width: 40, height: 4, borderRadius: radii.pill, backgroundColor: colors.border, alignSelf: 'center', marginBottom: spacing.md },
  header: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, marginBottom: spacing.lg },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { ...type.heading, textAlign: 'left', marginBottom: spacing.xs },
  subtitle: { ...type.caption, textAlign: 'left', lineHeight: 19 },
  closeButton: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    flexShrink: 0,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  gridScroll: { flexGrow: 0, flexShrink: 1 },
  categoryBack: { flexDirection: 'row', minHeight: MIN_TOUCH_TARGET, alignItems: 'center', gap: spacing.xs, marginBottom: spacing.xs },
  categoryBackLabel: { ...type.caption, color: colors.accentInk, fontWeight: '700' },
  confirmPanel: { gap: spacing.md },
  confirmTitle: { ...type.subheading, color: colors.textPrimary },
  confirmActions: { gap: spacing.sm, flexDirection: 'row', flexWrap: 'wrap' },
  confirmButton: { backgroundColor: colors.surfaceRaised, minHeight: MIN_TOUCH_TARGET, flexGrow: 1, borderRadius: radii.md, padding: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  sendButton: { backgroundColor: colors.accent },
  sendLabel: { ...type.button, color: colors.accentText },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: spacing.sm, rowGap: spacing.sm },
  typeButton: {
    width: '31%',
    minHeight: 104,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xs,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  typeButtonWide: { width: '47%' },
  typeButtonPressed: { opacity: 0.7 },
  typeIcon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  typeLabel: { ...type.caption, color: colors.textPrimary, textAlign: 'center', fontWeight: '700' },
});

const defaultStyles = makeStyles(adaptiveColors);
const nightStyles = makeStyles(darkColors);
