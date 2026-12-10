import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { iosMusicPlayer, type MusicPlayerBridge, type MusicSnapshot } from '../audio/musicPlayback';
import { pressedFeedback, spacing } from '../theme';
import { useNavigationPalette } from '../navigationTone';
import { mapSheetSurface } from './mapSheetSurface';
import { styles as mapStyles } from './MapScreen.styles';

export function NavigationMusicControls({ canControl = true }: { canControl?: boolean } = {}): React.JSX.Element | null {
  const [bridge] = React.useState(iosMusicPlayer);
  const [open, setOpen] = React.useState(false);
  const { palette } = useNavigationPalette();
  React.useEffect(() => {
    if (!canControl) setOpen(false);
  }, [canControl]);
  if (!bridge) return null;
  const expanded = canControl && open;
  return (
    <View style={styles.dock} pointerEvents="box-none">
      {expanded && (
        <View style={[mapSheetSurface.shape, styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>Apple Music</Text>
          <MusicPlayer bridge={bridge} />
        </View>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel="Apple Music" accessibilityState={{ expanded, disabled: !canControl }}
        accessibilityHint={canControl ? 'Shows controls for your current track' : 'Park to use music controls'}
        disabled={!canControl} onPress={() => setOpen(value => !value)}
        style={({ pressed }) => [mapStyles.mapActionButton, !canControl && styles.disabled, pressed && pressedFeedback]}>
        <RiderActionGlyph action="music" color={palette.textPrimary} />
      </Pressable>
    </View>
  );
}

function MusicPlayer({ bridge }: { bridge: MusicPlayerBridge }) {
  const { palette } = useNavigationPalette();
  const [snapshot, setSnapshot] = React.useState<MusicSnapshot | null>(null);
  const [working, setWorking] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const mounted = React.useRef(false);
  const inFlight = React.useRef(false);

  const refresh = React.useCallback(async (operation: () => Promise<MusicSnapshot>) => {
    if (!mounted.current || inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setFailed(false);
    try {
      const state = await operation();
      if (mounted.current) setSnapshot(state);
    } catch {
      if (mounted.current) setFailed(true);
    } finally {
      inFlight.current = false;
      if (mounted.current) setWorking(false);
    }
  }, []);

  React.useEffect(() => {
    mounted.current = true;
    const listener = bridge.addListener('onPlaybackChange', state => {
      if (mounted.current) setSnapshot(state);
    });
    void refresh(() => bridge.snapshot());
    return () => { mounted.current = false; listener.remove(); };
  }, [bridge, refresh]);

  if (!snapshot && working) return <ActivityIndicator accessibilityLabel="Checking Apple Music" />;
  if (failed) return (
    <View>
      <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>Couldn’t read Apple Music.</Text>
      <Pressable accessibilityRole="button" onPress={() => void refresh(() => bridge.snapshot())} style={styles.button}>
        <Text style={{ color: palette.textPrimary }}>Try again</Text>
      </Pressable>
    </View>
  );
  if (!snapshot) return null;
  if (snapshot.status === 'unrequested') return (
    <Pressable accessibilityRole="button" disabled={working} accessibilityState={{ disabled: working }}
      onPress={() => void refresh(() => bridge.authorize())} style={styles.button}>
      <Text style={{ color: palette.textPrimary }}>Allow music controls</Text>
    </Pressable>
  );
  if (snapshot.status !== 'ready') return (
    <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>
      {snapshot.status === 'denied' ? 'Music access is off. You can allow it in iPhone Settings.' : 'Start a track in Apple Music, then reopen these controls.'}
    </Text>
  );
  return (
    <View>
      <Text numberOfLines={2} accessibilityLiveRegion="polite" style={{ color: palette.textPrimary }}>{snapshot.title}</Text>
      {snapshot.artist ? <Text numberOfLines={1} style={{ color: palette.textSecondary }}>{snapshot.artist}</Text> : null}
      <View style={styles.controls}>
        {([
          ['previous', 'Previous track', 'play-skip-back'],
          snapshot.playing ? ['pause', 'Pause music', 'pause'] as const : ['play', 'Play music', 'play'] as const,
          ['next', 'Next track', 'play-skip-forward'],
        ] as const).map(([action, label, icon]) => (
          <Pressable key={action} accessibilityRole="button" accessibilityLabel={label} disabled={working}
            accessibilityState={{ disabled: working }}
            onPress={() => void refresh(() => bridge.control(action))}
            style={({ pressed }) => [styles.button, styles.control, pressed && pressedFeedback]}>
            <Ionicons name={icon} size={21} color={palette.textPrimary} />
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, alignSelf: 'flex-end' },
  panel: { width: 208, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  title: { fontWeight: '600', marginBottom: spacing.xs },
  disabled: { opacity: 0.65 },
  button: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  controls: { flexDirection: 'row', gap: spacing.sm },
  control: { minWidth: 48, justifyContent: 'center' },
});
