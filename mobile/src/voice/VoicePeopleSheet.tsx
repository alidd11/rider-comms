import * as React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RiderCommsClient } from '../api/client';
import { colors, MIN_TOUCH_TARGET, radii, spacing, type, pressedFeedback } from '../theme';
import { confirmBlock, openReportFlow } from '../safety/riderSafetyActions';

export interface VoicePeopleSheetProps {
  visible: boolean;
  onClose: () => void;
  nearbySummary?: React.ReactNode;
  voiceStatus?: React.ReactNode;
  speakerStatus?: React.ReactNode;
  client: Pick<RiderCommsClient, 'reportRider' | 'blockRider'>;
  /** Riders heard this session, oldest first: riderId → display name. */
  peers: ReadonlyMap<string, string>;
  mutedPeers: ReadonlySet<string>;
  statusOf: (peerId: string) => string;
  onToggleMute: (peerId: string) => void;
  onBlocked: (peerId: string) => void;
}

/** Mute, report and block for every rider heard on Nearby Voice (App Store guideline 1.2). */
export function VoicePeopleSheet({ visible, onClose, nearbySummary, voiceStatus, speakerStatus, client, peers, mutedPeers, statusOf, onToggleMute, onBlocked }: VoicePeopleSheetProps): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.backdrop} onPress={onClose}>
        <Pressable accessible={false} style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={(event) => event.stopPropagation()}>
          <View style={styles.sheetHeader}>
            <View style={styles.titleGroup}>
              <Text accessibilityRole="header" style={styles.sheetTitle}>Nearby riders</Text>
              <Text style={styles.headerSubtitle}>Voice and rider controls</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}>
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.sheetContent}>
            {voiceStatus}
            {speakerStatus}
            {nearbySummary}
            {peers.size === 0 ? (
              <View style={styles.emptyCard}>
                <View style={styles.emptyIcon} accessible={false} importantForAccessibility="no">
                  <Ionicons name="people-outline" size={22} color={colors.accentInk} />
                </View>
                <View style={styles.peerIdentity}>
                  <Text style={styles.emptyTitle}>No riders on voice yet.</Text>
                  <Text style={styles.emptyDescription}>Riders appear here after you connect on Nearby Voice.</Text>
                </View>
              </View>
            ) : (
              <View style={styles.sectionHeading}>
                <Text accessibilityRole="header" style={styles.sectionTitle}>Recent on voice</Text>
                <Text style={styles.headerSubtitle}>Mute for this session, or block to hide from each other in Nearby.</Text>
              </View>
            )}
            {[...peers].reverse().map(([peerId, name]) => {
              const muted = mutedPeers.has(peerId);
              const target = { riderId: peerId, name, source: 'Nearby Voice' };
              return (
                <View key={peerId} style={styles.peerRow}>
                  <View style={styles.peerIdentity}>
                    <Text style={styles.peerName} numberOfLines={2}>{name}</Text>
                    <Text style={styles.peerStatus}>{statusOf(peerId)}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={muted ? `Unmute ${name}` : `Mute ${name}`}
                    onPress={() => onToggleMute(peerId)}
                    style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}
                  >
                    <Ionicons name={muted ? 'volume-mute' : 'volume-high-outline'} size={20} color={colors.textSecondary} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Report ${name}`} onPress={() => openReportFlow(client, target)} style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}>
                    <Ionicons name="flag-outline" size={20} color={colors.textSecondary} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Block ${name}`}
                    onPress={() => confirmBlock(client, target, () => onBlocked(peerId))}
                    style={({ pressed }) => [styles.iconButton, pressed && pressedFeedback]}
                  >
                    <Ionicons name="hand-left-outline" size={20} color={colors.danger} />
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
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
  iconButton: { width: MIN_TOUCH_TARGET, height: MIN_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' },
  peerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 56, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  peerIdentity: { flex: 1, minWidth: 0 },
  peerName: { ...type.body, color: colors.textPrimary },
  peerStatus: { ...type.caption, color: colors.textMuted },
});
