import * as React from 'react';
import { View, Text, Pressable, Modal, StyleSheet, Animated, ScrollView, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HazardType } from '@rider-comms/shared';
import { colors, spacing, radii, type, pressedFeedback, MIN_TOUCH_TARGET } from '../theme';
import { HazardIcon } from '../components/HazardIcon';
import { SHEET_GRAB_ZONE, useDragToDismiss } from '../components/useDragToDismiss';

export const HAZARD_TYPE_META: Record<HazardType, { label: string; color: string }> = {
  police: { label: 'Police', color: colors.accent },
  hidden_police: { label: 'Hidden police', color: colors.accent },
  police_checkpoint: { label: 'Police checkpoint', color: colors.accent },
  camera: { label: 'Mobile speed camera', color: colors.accent },
  accident: { label: 'Accident', color: colors.danger },
  road_closure: { label: 'Road closure', color: colors.danger },
};

const HAZARD_TYPE_ORDER: HazardType[] = [
  'police',
  'hidden_police',
  'police_checkpoint',
  'camera',
  'accident',
  'road_closure',
];

export const HAZARD_AUTO_CLOSE_SECONDS = 10;

export function HazardReportSheet({
  visible,
  stayOpenWhileParked = false,
  onClose,
  onReport,
}: {
  visible: boolean;
  stayOpenWhileParked?: boolean;
  onClose: () => void;
  onReport: (type: HazardType) => void;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const narrowGrid = width < 350 || fontScale >= 1.45;
  const sheetDrag = useDragToDismiss(onClose);
  // Keep the timed picker when moving or movement is unknown. If a rider
  // leaves a confirmed parked state, dismiss the parked picker immediately.
  const [remaining, setRemaining] = React.useState(HAZARD_AUTO_CLOSE_SECONDS);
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
        <Pressable accessible={false} style={[styles.sheet, { maxHeight: height - insets.top, paddingBottom: insets.bottom + spacing.md }]} onPress={(e) => e.stopPropagation()}>
          <View {...sheetDrag.panHandlers} style={SHEET_GRAB_ZONE}><View style={styles.handle} /></View>
          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>Report on the road</Text>
              <Text style={styles.subtitle}>Tap a type to report it to nearby riders. Reports fade over time.</Text>
            </View>
            <Pressable style={({ pressed }) => [styles.closeButton, pressed && pressedFeedback]} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close report sheet">
              <Ionicons name="close" size={20} color={colors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView style={styles.gridScroll} contentContainerStyle={styles.grid}>
            {HAZARD_TYPE_ORDER.map((type) => {
              const meta = HAZARD_TYPE_META[type];
              return (
                <Pressable accessibilityRole="button"
                  key={type}
                  style={({ pressed }) => [styles.typeButton, narrowGrid && styles.typeButtonWide, pressed && styles.typeButtonPressed]}
                  onPress={() => onReport(type)}
                >
                  <View style={styles.typeIcon}>
                    <HazardIcon type={type} size={40} />
                  </View>
                  <Text style={styles.typeLabel}>{meta.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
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

const styles = StyleSheet.create({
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
