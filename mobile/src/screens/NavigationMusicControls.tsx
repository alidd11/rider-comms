import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { ActivityIndicator, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { iosMusicPlayer, type MusicPlayerBridge, type MusicSnapshot, type MusicPlaylist } from '../audio/musicPlayback';
import { useParkedMusicAccess } from '../audio/useParkedMusicAccess';
import { pressedFeedback, spacing } from '../theme';
import { useNavigationPalette } from '../navigationTone';
import { mapSheetSurface } from './mapSheetSurface';
import { styles as mapStyles } from './MapScreen.styles';

export function NavigationMusicControls({ canControl = true, verifyParked = true, placement }: { canControl?: boolean; verifyParked?: boolean; placement?: 'upper-right' | 'lower-left' } = {}): React.JSX.Element | null {
  const [bridge] = React.useState(iosMusicPlayer);
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);
  const { palette } = useNavigationPalette();
  React.useEffect(() => {
    if (!canControl) setOpen(false);
  }, [canControl]);
  if (!bridge) return null;
  const expanded = canControl && open;
  return (
    <View style={[styles.dock, placement === 'upper-right' && styles.dockTop, placement === 'lower-left' && styles.dockLeft]} pointerEvents="box-none">
      {expanded && (
        <View style={[mapSheetSurface.shape, styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>Apple Music</Text>
          {verifyParked ? <ParkedMusicPanel bridge={bridge} close={close} /> : <MusicPlayer bridge={bridge} />}
        </View>
      )}
      <Pressable accessibilityRole="button" accessibilityLabel="Apple Music" accessibilityState={{ expanded, disabled: !canControl }}
        accessibilityHint={canControl ? 'Opens playback controls when you’re parked' : 'Park to use music controls'}
        disabled={!canControl} onPress={() => setOpen(value => !value)}
        style={({ pressed }) => [mapStyles.mapActionButton, { backgroundColor: palette.surfaceRaised, borderColor: palette.border }, !canControl && styles.disabled, pressed && pressedFeedback]}>
        <RiderActionGlyph action="music" color={expanded ? palette.accent : palette.textPrimary} />
      </Pressable>
    </View>
  );
}

function ParkedMusicPanel({ bridge, close }: { bridge: MusicPlayerBridge; close: () => void }) {
  const parkedAccess = useParkedMusicAccess(close);
  const { palette } = useNavigationPalette();
  return parkedAccess === 'parked' ? <MusicPlayer bridge={bridge} /> : (
    <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>
      {parkedAccess === 'checking' ? 'Checking that you’re parked…'
        : parkedAccess === 'permission' ? 'Allow location in iPhone Settings to confirm you’re parked.'
          : parkedAccess === 'moving' ? 'Park before using music controls.'
            : 'Can’t confirm you’re parked. Close and reopen Music to try again.'}
    </Text>
  );
}

function MusicPlayer({ bridge }: { bridge: MusicPlayerBridge }) {
  const { palette } = useNavigationPalette();
  const [snapshot, setSnapshot] = React.useState<MusicSnapshot | null>(null);
  const [working, setWorking] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [playlists, setPlaylists] = React.useState<MusicPlaylist[] | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const mounted = React.useRef(false);
  const inFlight = React.useRef(false);

  const run = React.useCallback(async (operation: () => Promise<void>, error?: string) => {
    if (!mounted.current || inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setFailed(false);
    setActionError(null);
    try {
      await operation();
    } catch {
      if (mounted.current) {
        if (error) setActionError(error);
        else setFailed(true);
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setWorking(false);
    }
  }, []);

  const refresh = React.useCallback((operation: () => Promise<MusicSnapshot>, error?: string) =>
    run(async () => {
      const state = await operation();
      if (mounted.current) setSnapshot(state);
    }, error), [run]);

  React.useEffect(() => {
    mounted.current = true;
    const listener = bridge.addListener('onPlaybackChange', state => {
      if (mounted.current) setSnapshot(state);
    });
    void refresh(() => bridge.snapshot());
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh(() => bridge.snapshot());
    });
    return () => { mounted.current = false; listener.remove(); foreground.remove(); };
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
    <View style={styles.body}>
      <Text style={{ color: palette.textSecondary }}>Allow access to see what’s playing and play your library playlists.</Text>
      <Pressable accessibilityRole="button" disabled={working} accessibilityState={{ disabled: working }}
        onPress={() => void refresh(() => bridge.authorize())} style={styles.button}>
        <Text style={{ color: palette.accent }}>Allow music controls</Text>
      </Pressable>
    </View>
  );

  const openMusic = () => void run(() => Linking.openURL('https://music.apple.com/'), 'Couldn’t open Apple Music.');
  const browse = () => {
    if (playlists !== null) {
      setPlaylists(null);
      setActionError(null);
    } else {
      void run(async () => {
        const result = await bridge.libraryPlaylists();
        if (mounted.current) setPlaylists(result);
      }, 'Couldn’t load your playlists.');
    }
  };
  const playPlaylist = (id: string) => void refresh(async () => {
    const state = await bridge.playPlaylist(id);
    if (mounted.current) setPlaylists(null);
    return state;
  }, 'Couldn’t play this playlist.');
  const actionStyle = [styles.button, styles.rowAction];
  if (snapshot.status === 'denied') return (
    <View style={styles.body}>
      <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>Music access is off. You can allow it in iPhone Settings.</Text>
      <Pressable accessibilityRole="button" disabled={working} onPress={() => void run(() => Linking.openSettings(), 'Couldn’t open iPhone Settings.')} style={actionStyle}>
        <Text style={{ color: palette.accent }}>Open Settings</Text>
      </Pressable>
      {actionError ? <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>{actionError}</Text> : null}
    </View>
  );
  return (
    <View style={styles.body}>
      {snapshot.status === 'ready' ? <>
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
      </> : <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>Nothing is playing. Choose a playlist or start a track in Music.</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel="Library playlists" disabled={working} accessibilityState={{ expanded: playlists !== null, disabled: working }}
        onPress={browse} style={actionStyle}>
        <Ionicons name="list" size={18} color={palette.accent} />
        <Text style={{ color: palette.accent }}>Library playlists</Text>
      </Pressable>
      {playlists?.length === 0 ? <Text style={{ color: palette.textSecondary }}>No library playlists found.</Text> : null}
      {playlists && playlists.length > 0 ? (
        <ScrollView style={styles.playlists} keyboardShouldPersistTaps="handled" alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="never">
        {playlists.map(({ id, title }) => (
          <Pressable key={id} accessibilityRole="button" accessibilityLabel={`Play ${title}`}
            disabled={working} onPress={() => playPlaylist(id)} style={actionStyle}>
            <Ionicons name="play-outline" size={18} color={palette.textPrimary} />
            <Text numberOfLines={1} style={[styles.trackLabel, { color: palette.textPrimary }]}>{title}</Text>
          </Pressable>
        ))}
        </ScrollView>
      ) : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Open Apple Music" disabled={working} onPress={openMusic} style={actionStyle}>
        <Ionicons name="open-outline" size={18} color={palette.accent} />
        <Text style={{ color: palette.accent }}>Open Apple Music</Text>
      </Pressable>
      {actionError ? <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>{actionError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, alignSelf: 'flex-end' },
  dockTop: { alignItems: 'flex-start' },
  dockLeft: { flexDirection: 'row-reverse', alignSelf: 'flex-start' },
  panel: { width: 222, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  body: { gap: spacing.xs },
  trackLabel: { flex: 1 },
  playlists: { maxHeight: 132 },
  rowAction: { minHeight: 44 },
  title: { fontWeight: '600', marginBottom: spacing.xs },
  disabled: { opacity: 0.65 },
  button: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  controls: { flexDirection: 'row', gap: spacing.sm },
  control: { minWidth: 48, justifyContent: 'center' },
});
