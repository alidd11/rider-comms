// The riding HUD (PWA: #ridingHud): with Ride Safe on and moving, the map's
// controls give way to speed, a group chip and two glove-sized buttons.
import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { ROAD_REPORT_LABEL, RoadHazardIcon } from '../components/RoadHazardIcon';
import { Platform, Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useMovementSpeed } from '../safety/MovementSafetyContext';
import type { UnitSystem } from '../settings/SettingsContext';
import { spacing } from '../theme';
import { HUD_ACTION_HEIGHT, nightStyles, styles as dayStyles } from './MapScreen.styles';
import { GLANCE_TEXT_MAX_SCALE, useMapAttachedPalette } from '../navigationTone';

export function RidingHud({
  top,
  bottom,
  inRide,
  rosterCount,
  unitSystem,
  voiceConnected,
  voiceMuted,
  onToggleMute,
  onReport,
}: {
  top: number;
  bottom: number;
  inRide: boolean;
  rosterCount: number;
  unitSystem: UnitSystem;
  voiceConnected: boolean;
  voiceMuted: boolean;
  onToggleMute: () => void;
  onReport: () => void;
}): React.JSX.Element {
  const { night, palette: colors } = useMapAttachedPalette();
  const styles = night ? nightStyles : dayStyles;
  return (
    <>
      <View style={[styles.hudChips, { top }]} pointerEvents="none">
        <View style={styles.hudChip} accessible accessibilityRole="text" accessibilityLabel="Ride Safe is on. Distracting controls are locked while moving.">
          <Ionicons name="lock-closed" size={15} color={colors.accent} />
          <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.hudChipText}>Ride Safe</Text>
        </View>
        {inRide && (
          <View style={styles.hudChip} accessible accessibilityRole="text">
            <MaterialCommunityIcons name="account-group" size={16} color={colors.textPrimary} />
            <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.hudChipText}>{rosterCount ? `${rosterCount} in ride` : 'Group ride'}</Text>
          </View>
        )}
      </View>
      <RidingSpeed bottom={bottom} unitSystem={unitSystem} />
      <View style={[styles.hudActions, { bottom }]} testID="riding-hud">
        {voiceConnected && (
          <Pressable
            style={({ pressed }) => [styles.hudButton, voiceMuted && styles.hudButtonActive, pressed && styles.mapActionButtonPressed]}
            onPress={onToggleMute}
            accessibilityRole="button"
            accessibilityState={{ selected: voiceMuted }}
            accessibilityLabel={voiceMuted ? 'Unmute your microphone' : 'Mute your microphone'}
          >
            <RiderActionGlyph action={voiceMuted ? 'micOff' : 'mic'} size={28} color={colors.textPrimary} androidName={voiceMuted ? 'mic-off' : 'mic'} />
            {Platform.OS !== 'ios' && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.hudButtonText}>{voiceMuted ? 'Unmute' : 'Mute'}</Text>}
          </Pressable>
        )}
        <Pressable
          style={({ pressed }) => [styles.hudButton, styles.hudHazardButton, pressed && styles.mapActionButtonPressed]}
          onPress={onReport}
          accessibilityRole="button"
          accessibilityLabel={ROAD_REPORT_LABEL}
        >
          <RoadHazardIcon size={28} />
          {Platform.OS !== 'ios' && <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={[styles.hudButtonText, styles.hudHazardText]}>Hazard</Text>}
        </Pressable>
      </View>
    </>
  );
}

function RidingSpeed({ bottom, unitSystem }: { bottom: number; unitSystem: UnitSystem }): React.JSX.Element {
  const speedMps = useMovementSpeed();
  const speed = speedMps === null ? null : Math.round(speedMps * (unitSystem === 'km' ? 3.6 : 2.23694));
  const { night } = useMapAttachedPalette();
  const styles = night ? nightStyles : dayStyles;
  return (
    <View
      style={[styles.hudSpeed, { bottom: bottom + HUD_ACTION_HEIGHT + spacing.sm }]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={speed == null ? 'Current speed unavailable' : `Current speed ${speed} ${unitSystem === 'km' ? 'kilometres per hour' : 'miles per hour'}`}
    >
      <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.hudSpeedValue}>{speed == null ? '—' : speed}</Text>
      <Text maxFontSizeMultiplier={GLANCE_TEXT_MAX_SCALE} style={styles.hudSpeedUnit}>{unitSystem === 'km' ? 'km/h' : 'mph'}</Text>
    </View>
  );
}
