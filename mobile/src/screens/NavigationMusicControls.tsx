import * as React from 'react';
import { RiderActionGlyph } from '../components/RiderActionGlyph';
import { ActivityIndicator, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { iosMusicPlayer, type MusicPlayerBridge, type MusicSnapshot, type MusicPlaylist } from '../audio/musicPlayback';
import { MIN_TOUCH_TARGET, pressedFeedback, spacing } from '../theme';
import { useNavigationPalette } from '../navigationTone';
import { mapSheetSurface } from './mapSheetSurface';
import { type MapNoticeTone } from './MapHeaderWarning';
import { IOSMapControlTile } from './IOSMapControlTile';

type ReportIssue = (message: string | null, warning?: boolean) => void;

export type MusicTopDock = {
  stripeTop: number;
  button: Pick<ViewStyle, 'top' | 'right' | 'bottom' | 'left'>;
  safeLeft?: number;
  safeRight?: number;
  onHeight?: (height: number) => void;
};

export function NavigationMusicControls({ canControl = true, playbackOnly = false, onHeaderIssue, showStatusGlow = true, topDock }: {
  canControl?: boolean;
  playbackOnly?: boolean;
  topDock?: MusicTopDock;
  onHeaderIssue?: ReportIssue;
  showStatusGlow?: boolean;
} = {}): React.JSX.Element | null {
  const [bridge] = React.useState(iosMusicPlayer);
  const [open, setOpen] = React.useState(false);
  const [tone, setTone] = React.useState<MapNoticeTone | null>(null);
  const { palette } = useNavigationPalette();
  React.useEffect(() => {
    if (!canControl) setOpen(false);
  }, [canControl]);
  if (!bridge) return null;
  const expanded = canControl && open;
  const compact = Boolean(topDock);
  const contents = expanded
    ? <MusicPlayer key={playbackOnly ? 'guidance' : 'browsing'} bridge={bridge}
      playbackOnly={playbackOnly} playbackDock={playbackOnly ? topDock : undefined}
      onTone={setTone} onHeaderIssue={onHeaderIssue} compact={compact} />
    : null;
  const button = (
    <IOSMapControlTile accessibilityLabel="Apple Music" accessibilityState={{ expanded, disabled: !canControl }}
      accessibilityHint={expanded ? 'Closes playback controls' : canControl ? 'Opens playback controls' : 'Playback controls unavailable'}
      disabled={!canControl} onPress={() => setOpen(value => !value)} active={expanded}
      tone={expanded && showStatusGlow ? tone : null} glowTestID="map-music-glow">
      {(color) => <RiderActionGlyph action="music" color={color} />}
    </IOSMapControlTile>
  );
  if (topDock) {
    return (
      <View pointerEvents="box-none" style={styles.topDock} testID="music-top-dock">
        {playbackOnly ? contents : expanded && <MusicStripe dock={topDock}>{contents}</MusicStripe>}
        <View pointerEvents="box-none" style={[styles.dockButton, topDock.button]} testID="music-dock-button">{button}</View>
      </View>
    );
  }
  return (
    <View style={styles.dock} pointerEvents="box-none">
      {expanded && (
        <View style={[mapSheetSurface.shape, styles.panel, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <Text accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>Apple Music</Text>
          {contents}
        </View>
      )}
      {button}
    </View>
  );
}

function MusicStripe({ dock, children }: { dock: MusicTopDock; children: React.ReactNode }): React.JSX.Element {
  const { palette } = useNavigationPalette();
  const { onHeight } = dock;
  React.useEffect(() => () => onHeight?.(0), [onHeight]);
  return (
    <View testID="music-top-stripe" style={[styles.topStripe, {
      top: dock.stripeTop,
      paddingLeft: Math.max(spacing.sm, dock.safeLeft ?? 0),
      paddingRight: Math.max(spacing.sm, dock.safeRight ?? 0),
      backgroundColor: palette.surface,
      borderColor: palette.border,
    }]} onLayout={event => onHeight?.(Math.ceil(event.nativeEvent.layout.height))}>
      {children}
    </View>
  );
}

type ReportTone = (tone: MapNoticeTone | null) => void;

function MusicPlayer({ bridge, playbackOnly, playbackDock, onTone, onHeaderIssue, compact }: {
  bridge: MusicPlayerBridge;
  playbackOnly: boolean;
  playbackDock?: MusicTopDock;
  onTone: ReportTone;
  onHeaderIssue?: ReportIssue;
  compact: boolean;
}) {
  const { palette } = useNavigationPalette();
  const [snapshot, setSnapshot] = React.useState<MusicSnapshot | null>(null);
  const [working, setWorking] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [playlists, setPlaylists] = React.useState<MusicPlaylist[] | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const closePlaylists = React.useCallback(() => {
    setPlaylists(null);
    setActionError(null);
  }, []);
  const session = React.useRef(0);
  const mounted = React.useRef(false);
  const inFlight = React.useRef(false);
  const playbackRevision = React.useRef(0);

  const run = React.useCallback(async (
    operation: (access: { isCurrent: () => boolean; isCurrentPlayback: () => boolean }) => Promise<void>,
    error?: string,
  ) => {
    if (!mounted.current || inFlight.current) return;
    const activeSession = session.current;
    const revision = playbackRevision.current;
    const isCurrent = () => mounted.current && session.current === activeSession;
    const isCurrentPlayback = () => isCurrent() && playbackRevision.current === revision;
    inFlight.current = true;
    setWorking(true);
    setFailed(false);
    setActionError(null);
    try {
      await operation({ isCurrent, isCurrentPlayback });
    } catch {
      if (isCurrent()) {
        if (error) setActionError(error);
        else if (isCurrentPlayback()) setFailed(true);
      }
    } finally {
      if (isCurrent()) {
        inFlight.current = false;
        setWorking(false);
      }
    }
  }, []);

  const refresh = React.useCallback((operation: () => Promise<MusicSnapshot>, error?: string, onComplete?: () => void) =>
    run(async ({ isCurrent, isCurrentPlayback }) => {
      const state = await operation();
      if (isCurrentPlayback()) setSnapshot(state);
      if (isCurrent()) onComplete?.();
    }, error), [run]);

  React.useEffect(() => {
    mounted.current = true;
    const activeSession = ++session.current;
    const listener = bridge.addListener('onPlaybackChange', state => {
      if (!mounted.current || session.current !== activeSession) return;
      // Native events are authoritative over a snapshot request already in flight.
      playbackRevision.current += 1;
      setSnapshot(state);
      setFailed(false);
    });
    void refresh(() => bridge.snapshot());
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active' && mounted.current && session.current === activeSession) void refresh(() => bridge.snapshot());
    });
    return () => {
      mounted.current = false;
      inFlight.current = false;
      listener.remove();
      foreground.remove();
    };
  }, [bridge, refresh]);

  const guidanceIssue = !playbackOnly ? null
    : snapshot?.status === 'unrequested' ? 'Set up Apple Music before starting navigation.'
      : snapshot?.status === 'denied' ? 'Apple Music access is off.'
        : snapshot?.status === 'empty' ? 'Nothing is playing in Apple Music.' : null;
  const tone = failed || actionError || snapshot?.status === 'denied'
    ? 'error' : working || guidanceIssue ? 'warning' : snapshot?.status === 'ready' ? 'positive' : null;
  React.useEffect(() => { onTone(tone); }, [onTone, tone]);
  const issue = failed ? 'Couldn’t read Apple Music.' : actionError ?? guidanceIssue;
  React.useEffect(() => {
    if (issue && issue === guidanceIssue && snapshot?.status !== 'denied') {
      onHeaderIssue?.(issue, true);
    }
    else onHeaderIssue?.(issue);
  }, [guidanceIssue, onHeaderIssue, issue, snapshot?.status]);
  React.useEffect(() => () => onHeaderIssue?.(null), [onHeaderIssue]);

  if (playbackOnly && snapshot?.status !== 'ready') return null;
  if (failed && playbackOnly) return null;
  if (!snapshot && working) return <ActivityIndicator accessibilityLabel="Checking Apple Music" />;
  if (failed) return (
    <View>
      {!onHeaderIssue && <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>Couldn’t read Apple Music.</Text>}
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
        <Text style={{ color: palette.accentInk }}>Allow music controls</Text>
      </Pressable>
    </View>
  );

  const openMusic = () => void run(() => Linking.openURL('https://music.apple.com/'), 'Couldn’t open Apple Music.');
  const browse = () => {
    if (playlists !== null) {
      setPlaylists(null);
      setActionError(null);
    } else {
      void run(async ({ isCurrent }) => {
        const result = await bridge.libraryPlaylists();
        if (isCurrent()) setPlaylists(result);
      }, 'Couldn’t load your playlists.');
    }
  };
  const playPlaylist = (id: string) => {
    void refresh(() => bridge.playPlaylist(id), 'Couldn’t play this playlist.', closePlaylists);
  };
  const actionStyle = [styles.button, styles.rowAction];
  if (snapshot.status === 'denied') return (
    <View style={styles.body}>
      <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>Music access is off. You can allow it in iPhone Settings.</Text>
      <Pressable accessibilityRole="button" disabled={working} onPress={() => void run(() => Linking.openSettings(), 'Couldn’t open iPhone Settings.')} style={actionStyle}>
        <Text style={{ color: palette.accentInk }}>Open Settings</Text>
      </Pressable>
      {actionError && !onHeaderIssue ? <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>{actionError}</Text> : null}
    </View>
  );
  const track = snapshot.status === 'ready' ? (
    <View style={compact ? styles.trackLabel : undefined}>
      <Text numberOfLines={compact ? 1 : 2} accessibilityLiveRegion="polite" style={{ color: palette.textPrimary }}>{snapshot.title}</Text>
      {snapshot.artist ? <Text numberOfLines={1} style={{ color: palette.textSecondary }}>{snapshot.artist}</Text> : null}
    </View>
  ) : (
    <Text accessibilityLiveRegion="polite" style={[compact && styles.trackLabel, { color: palette.textSecondary }]}>
      {compact ? 'Nothing playing' : 'Nothing is playing. Choose a playlist or start a track in Music.'}
    </Text>
  );
  const playback = snapshot.status === 'ready' && (
    <View style={compact ? styles.compactControls : styles.controls}>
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
  );
  if (playbackOnly) return playbackDock
    ? <MusicStripe dock={playbackDock}><View testID="music-stripe-playback" style={styles.stripePlayback}>{track}{playback}</View></MusicStripe>
    : <>{track}{playback}</>;
  const libraryButton = (
    <Pressable accessibilityRole="button" accessibilityLabel="Library playlists" disabled={working} accessibilityState={{ expanded: playlists !== null, disabled: working }}
      onPress={browse} style={compact ? [styles.button, styles.control] : actionStyle}>
      <Ionicons name="list" size={18} color={palette.accentInk} />
      {!compact ? <Text style={{ color: palette.accentInk }}>Library playlists</Text> : null}
    </Pressable>
  );
  return (
    <View style={styles.body}>
      {compact ? <View testID="music-stripe-playback" style={styles.stripePlayback}>{track}{playback}{libraryButton}</View>
        : <>{track}{playback}{libraryButton}</>}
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
      {(!compact || playlists !== null || actionError === 'Couldn’t load your playlists.') ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Open Apple Music" disabled={working} onPress={openMusic} style={actionStyle}>
          <Ionicons name="open-outline" size={18} color={palette.accentInk} />
          <Text style={{ color: palette.accentInk }}>Open Apple Music</Text>
        </Pressable>
      ) : null}
      {actionError && !onHeaderIssue ? <Text accessibilityLiveRegion="polite" style={{ color: palette.textSecondary }}>{actionError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, alignSelf: 'flex-end' },
  topDock: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 14 },
  dockButton: { position: 'absolute' },
  topStripe: {
    position: 'absolute', left: 0, right: 0, paddingVertical: spacing.xs,
    minHeight: MIN_TOUCH_TARGET, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomLeftRadius: 16, borderBottomRightRadius: 16,
  },
  stripePlayback: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  compactControls: { flexDirection: 'row' },
  panel: { width: 222, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  body: { gap: spacing.xs },
  trackLabel: { flex: 1, minWidth: 0 },
  playlists: { maxHeight: 132 },
  rowAction: { minHeight: 44 },
  title: { fontWeight: '600', marginBottom: spacing.xs },
  button: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  controls: { flexDirection: 'row', gap: spacing.sm },
  control: { minWidth: 48, justifyContent: 'center' },
});
