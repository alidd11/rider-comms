import * as React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RiderCommsClient } from '../api/client';
import { colors as adaptiveColors, darkColors, MIN_TOUCH_TARGET, radii, spacing, type, pressedFeedback } from '../theme';
import type { ThemeColors } from '../theme';
import { useMapAttachedPalette } from '../navigationTone';
import { confirmBlock, openReportFlow } from '../safety/riderSafetyActions';

export interface VoicePeopleSheetProps {
  visible: boolean;
  onClose: () => void;
  nearbySummary?: React.ReactNode;
  voiceStatus?: React.ReactNode;
  speakerStatus?: React.ReactNode;
  client: Pick<RiderCommsClient, 'reportRider' | 'blockRider'>;
  /** Riders listed in the current view, oldest first: riderId → display name. */
  peers: ReadonlyMap<string, string>;
  reportOnly?: boolean;
  canReport?: (peerId: string) => boolean;
  mutedPeers: ReadonlySet<string>;
  statusOf: (peerId: string) => string;
  onToggleMute: (peerId: string) => void;
  onBlocked: (peerId: string) => void;
}

/** Mute, report and block for every rider heard on Nearby Voice (App Store guideline 1.2). */
export function VoicePeopleSheet({ visible, onClose, nearbySummary, voiceStatus, speakerStatus, client, peers, mutedPeers, statusOf, onToggleMute, onBlocked, reportOnly = false, canReport }: VoicePeopleSheetProps): React.JSX.Element {
  const { night, palette: colors } = useMapAttachedPalette();
  const styles = night ? nightStyles : dayStyles;
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.backdrop} onPress={onClose}>
        <Pressable accessible={false} style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={(event) => event.stopPropagation()}>
          <View style={styles.sheetHeader}>
            <View style={styles.titleGroup}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>{reportOnly ? 'Report a nearby rider' : 'Nearby riders'}</Text>
              <Text style={styles.headerSubtitle}>{reportOnly ? 'Available briefly after you leave Nearby Voice' : 'Voice and rider controls'}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}>
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="auto" contentContainerStyle={styles.sheetContent}>
            {voiceStatus}
            {speakerStatus}
            {nearbySummary}
            {peers.size === 0 ? (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIcon} accessible={false} importantForAccessibility="no">
                  <NearbyRidersIcon size={22} color={colors.accentInk} />
                </View>
                <View style={styles.peerIdentity}>
                  <Text style={styles.emptyTitle}>No riders connected</Text>
                  <Text style={styles.emptyDescription}>Riders appear here when they’re connected to Nearby Voice.</Text>
                </View>
              </View>
            ) : (
              <View style={styles.sectionHeading}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>{reportOnly ? 'Connected on voice' : 'Nearby voice controls'}</Text>
                {!reportOnly && <Text style={styles.headerSubtitle}>Mute for this session, or block to hide from each other in Nearby.</Text>}
              </View>
            )}
            {[...peers].reverse().map(([peerId, name]) => {
              const muted = mutedPeers.has(peerId);
              const target = { riderId: peerId, name, source: 'Nearby Voice' };
              return (
                <View key={peerId} style={styles.peerRow}>
                  <View style={styles.peerIdentity}>
                    <Text style={styles.peerName} numberOfLines={2}>{name}</Text>
                    {!reportOnly && <Text style={styles.peerStatus}>{statusOf(peerId)}</Text>}
                  </View>
                  {!reportOnly && <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={muted ? `Unmute ${name}` : `Mute ${name}`}
                    onPress={() => onToggleMute(peerId)}
                    style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}
                  >
                    <Ionicons name={muted ? 'volume-mute' : 'volume-high-outline'} size={20} color={colors.textSecondary} />
                  </Pressable>}
                  {(!canReport || canReport(peerId)) && <Pressable accessibilityRole="button" accessibilityLabel={`Report ${name}`} onPress={() => openReportFlow(client, target, canReport ? () => canReport(peerId) : undefined)} style={({ pressed }) => [styles.reportButton, pressed && pressedFeedback]}>
                    <Text style={styles.reportLabel}>Report</Text>
                  </Pressable>}
                  {!reportOnly && <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Block ${name}`}
                    onPress={() => confirmBlock(client, target, () => onBlocked(peerId))}
                    style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}
                  >
                    <Ionicons name="hand-left-outline" size={20} color={colors.danger} />
                  </Pressable>}
                </View>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { maxHeight: '70%', backgroundColor: colors.surface, borderTopLeftRadius: radii.lg, borderTopRightRadius: radii.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  sheetHeader: { gap: spacing.sm, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  titleGroup: { flex: 1, minWidth: 0, paddingVertical: spacing.xs },
  sheetTitle: { ...type.heading, color: colors.textPrimary },
  headerSubtitle: { ...type.caption, color: colors.textSecondary, marginTop: spacing.xs },
  sheetContent: { paddingTop: spacing.sm, paddingBottom: spacing.xs },
  emptyCard: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, marginTop: spacing.xs, padding: spacing.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radii.md },
  emptyIcon: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radii.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  emptyTitle: { ...type.subheading, color: colors.textPrimary },
  emptyDescription: { ...type.caption, color: colors.textSecondary, marginTop: spacing.xs },
  sectionHeading: { paddingTop: spacing.sm, paddingBottom: spacing.md },
  sectionTitle: { ...type.subheading, color: colors.textPrimary },
  reportButton: { minHeight: MIN_TOUCH_TARGET, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  reportLabel: { ...type.caption, color: colors.textPrimary, fontWeight: '700' },
  iconButton: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  peerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 56, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  peerIdentity: { flex: 1, minWidth: 0 },
  peerName: { ...type.body, color: colors.textPrimary },
  peerStatus: { ...type.caption, color: colors.textMuted },
});

const dayStyles = makeStyles(adaptiveColors);
const nightStyles = makeStyles(darkColors);
