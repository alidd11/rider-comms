import { IOSMapControlTile } from '../screens/IOSMapControlTile';
import { userFacingError } from '../errors/userFacingError';
// Public/private LiveKit voice and hands-free VOX have been confirmed on
// physical devices. The current sensitivity envelope is intentionally
// conservative for helmet/intercom use; broader wind/engine/headset testing
// is still required before treating the tuning as production-final. Token
// fetches remain server-authorised, and useVoiceActivity.ts creates and mutes
// the real microphone track before publication so LiveKitRoom never
// auto-publishes an open mic.
import * as React from 'react';
import { useVoiceMute } from '../voice/VoiceMuteContext';
import { View, Text, Pressable, Modal, Alert, AppState, Platform, Share, ScrollView, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useRoute } from '@react-navigation/native';
import * as Clipboard from 'expo-clipboard';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { LiveKitRoom, useConnectionState } from '@livekit/react-native';
import { DisconnectReason } from 'livekit-client';
import { isVoiceTransportReconnecting, traceVoiceTransport } from '../voice/voiceTransportTrace';
import { ApiError } from '../api/client';
import { audioEngine } from '../audio/audioEngine';
import { LiveKitAudioPriorityBridge } from '../audio/LiveKitAudioPriorityBridge';
import { acquireVoiceAudioSession, releaseVoiceAudioSession } from '../audio/audioSession';
import { microphoneErrorMessage, preflightVoiceMicrophone } from '../audio/microphone';
import { useVoiceActivity } from '../audio/useVoiceActivity';
import { useAuth } from '../auth/AuthContext';
import { ActiveSpeakerBridge } from '../voice/ActiveSpeakerBridge';
import { voiceRetryDelayMs } from '../voice/voiceRetry';
import { pressedFeedback } from '../theme';
import { defaultStyles, nightStyles } from './RideBar.styles';
import { useNavigationPalette } from '../navigationTone';
import { useRide } from './RideContext';
import { buildRideInviteLink } from './rideInvite';
import { haptics } from '../haptics';

/**
 * Configures + starts the native audio session (device routing — see
 * audioSession.ts) once private ride voice is enabled, and stops it on leave.
 * Must run before LiveKitRoom's `connect` flips true, which is why this
 * fires on `active` (voice being enabled) rather than waiting on the voice
 * token to resolve — the token fetch and the audio session setup happen
 * in parallel, not one after the other.
 */
function useVoiceAudioSession(active: boolean, retryKey: number): { ready: boolean; error: string | null } {
  const [state, setState] = React.useState<{ ready: boolean; error: string | null }>({ ready: false, error: null });

  React.useEffect(() => {
    if (!active) {
      setState({ ready: false, error: null });
      return;
    }

    let stopped = false;
    setState({ ready: false, error: null });
    void acquireVoiceAudioSession('private-ride')
      .then(() => {
        if (!stopped) setState({ ready: true, error: null });
      })
      .catch(() => {
        if (!stopped) {
          setState({
            ready: false,
            error: 'Audio routing is unavailable. Check microphone permission and your Bluetooth connection.',
          });
        }
      });

    return () => {
      if (stopped) return;
      stopped = true;
      traceVoiceTransport('group', 'audio-session-released');
      void releaseVoiceAudioSession('private-ride').catch(() => {});
    };
  }, [active, retryKey]);

  return state;
}

function useRideVoiceToken(
  rideId: string | undefined,
  refreshKey: number,
): { token?: string; url?: string; error?: string; retryable?: boolean } {
  const { client } = useAuth();
  const request = React.useMemo(() => ({ rideId, client, refreshKey }), [rideId, client, refreshKey]);
  const [state, setState] = React.useState<{ request?: typeof request; token?: string; url?: string; error?: string; retryable?: boolean }>({});

  React.useEffect(() => {
    if (!request.rideId) { setState({}); return; }
    let cancelled = false;
    // The render-level request fence also hides the previous token before
    // this effect runs, so retry callbacks cannot reconnect an old room
    // while a new credential is still being authorised.
    setState({ request });
    request.client.getRideVoiceToken(request.rideId)
      .then((res) => { if (!cancelled) setState({ request, token: res.token, url: res.url }); })
      .catch((err) => {
        if (cancelled) return;
        const retryable = !(err instanceof ApiError)
          || err.status === 408
          || err.status === 429
          || err.status >= 500;
        const code = err instanceof ApiError
          && typeof err.body === 'object'
          && err.body
          && 'error' in (err.body as Record<string, unknown>)
          ? String((err.body as Record<string, unknown>).error)
          : '';
        setState({
          request,
          error: code === 'email_verification_required'
            ? 'Verify your email before using ride voice.'
            : userFacingError(err, 'Couldn’t connect to voice.'),
          retryable,
        });
      });
    return () => { cancelled = true; };
  }, [request]);

  return state.request === request ? state : {};
}

const CHANNELS: Array<{ key: 'nav' | 'chat'; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { key: 'nav', label: 'Navigation', icon: 'navigate' },
  { key: 'chat', label: 'Group Chat', icon: 'people' },
];

function GainBar({ value }: { value: number }): React.JSX.Element {
  const { night } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  return (
    <View style={styles.gainTrack}>
      <View style={[styles.gainFill, { width: `${Math.round(value * 100)}%` }]} />
    </View>
  );
}

/**
 * Bridges real VOX detection (which needs LiveKit room context, so it can
 * only run inside `<LiveKitRoom>`) out to the AudioEngine/UI state that
 * lives in the outer RideBar component, which renders that same
 * `<LiveKitRoom>`. Renders nothing itself.
 */
function VoiceActivityBridge({
  enabled,
  openMic,
  onSpeakingChange,
  onError,
}: {
  enabled: boolean;
  openMic: boolean;
  onSpeakingChange: (speaking: boolean) => void;
  onError: (message: string) => void;
}): null {
  const isSpeaking = useVoiceActivity(enabled, onError, 'group', openMic);
  React.useEffect(() => {
    onSpeakingChange(isSpeaking);
  }, [isSpeaking, onSpeakingChange]);
  return null;
}

function GroupVoiceTransport({ onReconnecting }: { onReconnecting: (reconnecting: boolean) => void }): null {
  const state = useConnectionState();
  const reconnecting = isVoiceTransportReconnecting(state);
  React.useEffect(() => {
    if (Platform.OS === 'ios') onReconnecting(reconnecting);
  }, [onReconnecting, reconnecting]);
  return null;
}

/**
 * Floating "mini-player"-style bar for an active ride, visible over every
 * tab (like a now-playing bar) instead of taking over the whole
 * screen — tap it to expand the full mixer + leave-ride controls.
 */
export function RideBar({ controlsVisible = true, rideDetailsVisible = false, mapVoiceTile }: {
  controlsVisible?: boolean; rideDetailsVisible?: boolean; mapVoiceTile?: ViewStyle;
} = {}): React.JSX.Element | null {
  const { activeRide } = useRide();
  const { riderId } = useAuth();
  // A different ride/account must not inherit a previous microphone opt-in.
  return activeRide
    ? <ActiveRideBar key={JSON.stringify([riderId, activeRide.rideId])} controlsVisible={controlsVisible} rideDetailsVisible={rideDetailsVisible} mapVoiceTile={mapVoiceTile} initiallyVoiceEnabled={activeRide.isHost} />
    : null;
}

function ActiveRideBar({ controlsVisible, rideDetailsVisible, initiallyVoiceEnabled, mapVoiceTile }: {
  controlsVisible: boolean; rideDetailsVisible: boolean; initiallyVoiceEnabled: boolean; mapVoiceTile?: ViewStyle;
}): React.JSX.Element | null {
  const { night, palette: colors } = useNavigationPalette();
  const styles = night ? nightStyles : defaultStyles;
  const { activeRide, leaveRide, enableGuestRideVoice, roster, shareRideLocation, setRideLocationSharing, rideLocationsUnreachable } = useRide();
  const { client, riderId } = useAuth();
  const insets = useSafeAreaInsets();
  const [expanded, setExpanded] = React.useState(false);
  const [leaveBusy, setLeaveBusy] = React.useState(false);
  const leavePending = React.useRef(false);
  const [gains, setGains] = React.useState(audioEngine.getGains());
  const [talking, setTalking] = React.useState(false);
  const [remoteSpeakerIds, setRemoteSpeakerIds] = React.useState<Set<string>>(new Set());
  const [memberNames, setMemberNames] = React.useState<Map<string, string>>(new Map());
  const { muted: manuallyMuted, setMuted: setManuallyMuted, reportConnected, openMicSource, setOpenMic } = useVoiceMute();
  const [locationShareBusy, setLocationShareBusy] = React.useState(false);
  const [locationShareError, setLocationShareError] = React.useState<string | null>(null);
  const [codeCopied, setCodeCopied] = React.useState(false);
  const codeCopiedTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [voiceRetryVersion, setVoiceRetryVersion] = React.useState(0);
  const [audioSessionRetryVersion, setAudioSessionRetryVersion] = React.useState(0);
  const voiceRetryTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const route = useRoute();
  const focused = useIsFocused();
  const hasRenderedControls = controlsVisible || Boolean(mapVoiceTile);
  const canShowControls = focused && hasRenderedControls;
  React.useEffect(() => {
    if (!canShowControls) setExpanded(false);
  }, [canShowControls]);
  const voiceEnabled = initiallyVoiceEnabled || activeRide?.guestVoiceEnabled === true;
  // Map stays mounted behind the other tabs. Other bars can expose voice
  // controls but must not create a second connection with the same identity.
  const ownsVoice = route.name === 'Map';
  const [identityConflict, setIdentityConflict] = React.useState(false);
  const identityConflictRef = React.useRef(false);
  const connectVoice = ownsVoice && voiceEnabled && !identityConflict;
  const [voiceStarting, setVoiceStarting] = React.useState(false);
  const [voicePermissionError, setVoicePermissionError] = React.useState<string | null>(null);
  const voiceStartPending = React.useRef(false);
  const canTurnOnVoice = React.useRef(false);
  canTurnOnVoice.current = canShowControls;
  const mounted = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const enableVoice = React.useCallback(async () => {
    if (!activeRide || !canTurnOnVoice.current || voiceStartPending.current) return;
    voiceStartPending.current = true;
    setVoiceStarting(true);
    setVoicePermissionError(null);
    try {
      await preflightVoiceMicrophone();
      if (mounted.current && canTurnOnVoice.current) {
        enableGuestRideVoice(activeRide.rideId);
      }
    } catch (error) {
      if (mounted.current && canTurnOnVoice.current) setVoicePermissionError(microphoneErrorMessage(error));
    } finally {
      if (mounted.current) setVoiceStarting(false);
      voiceStartPending.current = false;
    }
  }, [activeRide, enableGuestRideVoice]);
  const voice = useRideVoiceToken(connectVoice ? activeRide?.rideId : undefined, voiceRetryVersion);
  const audioSession = useVoiceAudioSession(connectVoice, audioSessionRetryVersion);
  const audioSessionError = audioSession.error;
  // Token and native routing readiness are prerequisites, not a connected
  // transport. Scope SDK status to the attempt that actually emitted it.
  const roomConnectRequested = connectVoice && Boolean(voice.token && voice.url && audioSession.ready);
  const roomAttempt = React.useMemo(() => ({ token: voice.token, url: voice.url, version: voiceRetryVersion }), [voice.token, voice.url, voiceRetryVersion]);
  const [roomState, setRoomState] = React.useState<{ attempt: typeof roomAttempt; status: 'connected' | 'disconnected' | 'error'; error?: string } | null>(null);
  const currentRoomState = roomState?.attempt === roomAttempt ? roomState : null;
  const roomStatus = currentRoomState?.status ?? 'connecting';
  const roomError = identityConflict
    ? 'Voice is connected elsewhere for this account. Retry once the other connection is closed.'
    : currentRoomState?.error ?? null;
  const currentRoomAttempt = React.useRef<object | null>(null);
  const [reconnectingAttempt, setReconnectingAttempt] = React.useState<object | null>(null);
  currentRoomAttempt.current = roomConnectRequested ? roomAttempt : null;
  const isCurrentRoom = React.useCallback(() => mounted.current && currentRoomAttempt.current === roomAttempt, [roomAttempt]);
  const transportReconnecting = roomConnectRequested && reconnectingAttempt === roomAttempt && roomStatus === 'connected';
  const roomIsConnected = roomConnectRequested && roomStatus === 'connected' && !transportReconnecting;
  React.useEffect(() => {
    if (!ownsVoice) return;
    reportConnected('ride', roomIsConnected);
    return () => reportConnected('ride', false);
  }, [ownsVoice, reportConnected, roomIsConnected]);
  const handleSpeakingChange = React.useCallback((speaking: boolean) => {
    // This is the local rider's VOX state. Remote speaking state comes from
    // LiveKit's room-level ActiveSpeakersChanged event below.
    if (isCurrentRoom()) setTalking(speaking);
  }, [isCurrentRoom]);
  const handleActiveSpeakerIds = React.useCallback((speakerIds: string[]) => {
    if (!isCurrentRoom()) return;
    const next = new Set(speakerIds.filter((identity) => identity && identity !== riderId));
    setRemoteSpeakerIds((current) => {
      if (next.size === current.size && [...next].every((id) => current.has(id))) return current;
      return next;
    });
  }, [riderId, isCurrentRoom]);
  // Reconnects back off (voiceRetry.ts); a connection resets the count.
  const voiceRetryAttempts = React.useRef(0);
  const scheduleVoiceRetry = React.useCallback(() => {
    if (identityConflictRef.current || voiceRetryTimer.current) return;
    const delay = voiceRetryDelayMs(voiceRetryAttempts.current);
    voiceRetryAttempts.current += 1;
    voiceRetryTimer.current = setTimeout(() => {
      voiceRetryTimer.current = undefined;
      setVoiceRetryVersion((version) => version + 1);
    }, delay);
  }, []);

  // Back in the app (the phone was locked, or the rider switched apps):
  // don't sit out a backoff that may have grown to a minute.
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || !voiceRetryTimer.current) return;
      clearTimeout(voiceRetryTimer.current);
      voiceRetryTimer.current = undefined;
      setVoiceRetryVersion((version) => version + 1);
    });
    return () => subscription.remove();
  }, []);

  const handleVoiceRuntimeError = React.useCallback((message: string) => {
    if (!isCurrentRoom()) return;
    setRoomState({ attempt: roomAttempt, status: 'error', error: message || 'Microphone is unavailable.' });
    setTalking(false);
    setRemoteSpeakerIds(new Set());
    setOpenMic?.('ride', false);
  }, [isCurrentRoom, roomAttempt, setOpenMic]);

  // LiveKit keys its connection effect on onError and its room listeners
  // on all of these handlers. Keep them stable for the life of this attempt.
  const handleTransportStatus = React.useCallback((reconnecting: boolean) => {
    if (!isCurrentRoom()) return;
    setReconnectingAttempt(reconnecting ? roomAttempt : null);
    if (reconnecting) {
      setTalking(false);
      setRemoteSpeakerIds(new Set());
      setOpenMic?.('ride', false);
    }
  }, [isCurrentRoom, roomAttempt, setOpenMic]);
  const wasTransportReconnecting = React.useRef(false);
  React.useEffect(() => {
    if (transportReconnecting) traceVoiceTransport('group', 'sdk-reconnecting');
    else if (wasTransportReconnecting.current && roomStatus === 'connected' && roomConnectRequested) {
      traceVoiceTransport('group', 'sdk-recovered');
    }
    wasTransportReconnecting.current = transportReconnecting;
  }, [roomStatus, transportReconnecting, roomConnectRequested]);

  const handleRoomConnected = React.useCallback(() => {
    if (!isCurrentRoom()) return;
    if (voiceRetryTimer.current) {
      clearTimeout(voiceRetryTimer.current);
      voiceRetryTimer.current = undefined;
    }
    voiceRetryAttempts.current = 0;
    setRoomState({ attempt: roomAttempt, status: 'connected' });
  }, [isCurrentRoom, roomAttempt]);
  const handleRoomDisconnected = React.useCallback((reason?: DisconnectReason) => {
    if (!isCurrentRoom()) return;
    traceVoiceTransport('group', 'sdk-disconnected', reason);
    setRoomState({ attempt: roomAttempt, status: 'disconnected' });
    setTalking(false);
    setOpenMic?.('ride', false);
    setRemoteSpeakerIds(new Set());
    if (reason === DisconnectReason.DUPLICATE_IDENTITY) {
      // LiveKit expelled this connection because the same rider joined
      // elsewhere. Retrying automatically makes both devices evict each
      // other indefinitely. Relinquish the room and wait for a deliberate
      // retry (which obtains fresh server authorization).
      identityConflictRef.current = true;
      currentRoomAttempt.current = null;
      if (voiceRetryTimer.current) clearTimeout(voiceRetryTimer.current);
      voiceRetryTimer.current = undefined;
      setTalking(false);
      setIdentityConflict(true);
      return;
    }
    scheduleVoiceRetry();
  }, [isCurrentRoom, roomAttempt, scheduleVoiceRetry, setOpenMic]);
  const handleRoomError = React.useCallback(() => {
    if (!isCurrentRoom()) return;
    traceVoiceTransport('group', 'sdk-connect-error');
    handleVoiceRuntimeError('Voice connection dropped. Reconnecting…');
    scheduleVoiceRetry();
  }, [handleVoiceRuntimeError, isCurrentRoom, scheduleVoiceRetry]);
  const handleRoomMediaFailure = React.useCallback(() => {
    if (!isCurrentRoom()) return;
    traceVoiceTransport('group', 'media-unavailable');
    handleVoiceRuntimeError('Microphone or audio device became unavailable.');
  }, [handleVoiceRuntimeError, isCurrentRoom]);

  // Audio-session permission/device failures are not safe to hammer in an
  // automatic loop: the rider may need to reconnect Bluetooth or change an
  // OS permission first. When stationary, the existing voice control becomes
  // an explicit retry action. Re-acquire native audio routing only when that
  // setup itself failed; ordinary token/LiveKit retries keep a healthy audio
  // session leased so Bluetooth/music playback is not needlessly disrupted.
  const retryVoiceManually = React.useCallback(() => {
    identityConflictRef.current = false;
    setIdentityConflict(false);
    voiceRetryAttempts.current = 0;
    if (voiceRetryTimer.current) {
      clearTimeout(voiceRetryTimer.current);
      voiceRetryTimer.current = undefined;
    }
    setTalking(false);
    setRemoteSpeakerIds(new Set());
    setRoomState(null);
    // Retry only the connection; only the explicit Unmute control opens the mic.
    if (audioSessionError) setAudioSessionRetryVersion((version) => version + 1);
    setVoiceRetryVersion((version) => version + 1);
  }, [audioSessionError]);

  // A token request can fail before LiveKitRoom ever exists, so neither
  // onError nor onDisconnected can start the normal reconnect loop. Retry
  // transient/network/rate-limit/server failures through the same fresh-token
  // path; do not hammer permanent 4xx authorisation/membership failures.
  React.useEffect(() => {
    if (!activeRide?.rideId || !voice.error || voice.retryable !== true) return;
    scheduleVoiceRetry();
  }, [activeRide?.rideId, scheduleVoiceRetry, voice.error, voice.retryable]);

  React.useEffect(() => () => {
    if (voiceRetryTimer.current) clearTimeout(voiceRetryTimer.current);
  }, []);

  React.useEffect(() => {
    return audioEngine.onGainsChanged(setGains);
  }, []);

  React.useEffect(() => {
    setRoomState(null);
    setRemoteSpeakerIds(new Set());
  }, [activeRide?.rideId]);

  const rosterKey = React.useMemo(() => [...roster].sort().join('\u0000'), [roster]);
  React.useEffect(() => {
    if (!activeRide?.rideId || !rosterKey) {
      setMemberNames(new Map());
      return;
    }
    let cancelled = false;
    const ids = rosterKey.split('\u0000').filter((id) => id && id !== riderId);
    void Promise.all(ids.map(async (id) => {
      try {
        const profile = await client.getPublicProfile(id);
        return [id, profile.displayName || profile.handle || 'Rider'] as const;
      } catch {
        return [id, 'Rider'] as const;
      }
    })).then((entries) => {
      if (!cancelled) setMemberNames(new Map(entries));
    });
    return () => { cancelled = true; };
  }, [activeRide?.rideId, client, riderId, rosterKey]);

  React.useEffect(() => {
    return () => {
      if (codeCopiedTimeout.current) clearTimeout(codeCopiedTimeout.current);
    };
  }, []);

  if (!activeRide) return null;

  const handleShareCode = async () => {
    const code = activeRide.code;
    if (!code) return;
    try {
      await Share.share({ message: `Join my Rider Comms group ride with code ${code}\n${buildRideInviteLink(code)}` });
    } catch {
      // Ignore share-sheet dismissal; copy remains available separately.
    }
  };

  const handleCopyCode = async () => {
    const code = activeRide.code;
    if (!code) return;
    await Clipboard.setStringAsync(code);
    haptics.success();
    setCodeCopied(true);
    if (codeCopiedTimeout.current) clearTimeout(codeCopiedTimeout.current);
    codeCopiedTimeout.current = setTimeout(() => setCodeCopied(false), 2000);
  };

  const isHost = activeRide.isHost;
  const leaveLabel = isHost ? 'End ride' : 'Leave ride';
  const leaveStatus = leaveBusy ? (isHost ? 'Ending ride…' : 'Leaving ride…') : leaveLabel;
  const performLeave = async () => {
    if (leavePending.current || !mounted.current) return;
    leavePending.current = true;
    setLeaveBusy(true);
    const success = await leaveRide();
    leavePending.current = false;
    if (!mounted.current) return;
    setLeaveBusy(false);
    if (success) setExpanded(false);
    else Alert.alert(
      isHost ? 'Couldn’t end ride' : 'Couldn’t leave ride',
      'Check your connection and try again.',
    );
  };

  const handleLeave = () => {
    if (leavePending.current) return;
    Alert.alert(
      `${leaveLabel}?`,
      isHost
        ? 'This ends the ride for everyone.'
        : 'You’ll leave the group and stop sharing your location with it.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: leaveLabel, style: 'destructive', onPress: () => { void performLeave(); } },
      ]
    );
  };

  const toggleRideLocation = async () => {
    setLocationShareBusy(true);
    setLocationShareError(null);
    const ok = await setRideLocationSharing(!shareRideLocation);
    if (!ok) setLocationShareError('Couldn’t update ride location sharing. Check location permission and try again.');
    setLocationShareBusy(false);
  };

  const voiceFailure = audioSessionError ?? voice.error ?? roomError;
  const remoteSpeakerNames = [...remoteSpeakerIds].map((id) => memberNames.get(id) ?? 'Rider');
  const remoteSpeakerSummary = remoteSpeakerNames.length === 0
    ? null
    : remoteSpeakerNames.length === 1
      ? remoteSpeakerNames[0]
      : `${remoteSpeakerNames[0]} + ${remoteSpeakerNames.length - 1}`;
  const localSpeaking = roomIsConnected && !manuallyMuted && talking;
  const remoteSpeakerLabel = roomIsConnected && remoteSpeakerSummary ? `${remoteSpeakerSummary} speaking` : null;
  const voiceLabel = !voiceEnabled
    ? 'Voice off'
    : voiceFailure
      ? 'Voice unavailable'
      : !ownsVoice
        ? manuallyMuted ? 'Mic muted' : 'Voice enabled'
        : roomStatus === 'disconnected'
          ? 'Voice disconnected'
          : transportReconnecting
            ? manuallyMuted ? 'Reconnecting voice · Mic muted' : 'Reconnecting voice'
            : !roomIsConnected
              ? 'Connecting voice'
              : manuallyMuted
                ? 'Mic muted'
                : 'Voice connected';
  // Keep speaker activity visible in the persistent ride UI without
  // disguising the rider's own mute state or stale local VOX.
  const activeSpeakerLabel = roomIsConnected && !manuallyMuted && openMicSource === 'ride'
    ? 'Open mic · ' + (remoteSpeakerLabel ?? 'Voice connected')
    : voiceLabel === 'Mic muted' && remoteSpeakerLabel
    ? `${voiceLabel} · ${remoteSpeakerLabel}`
    : voiceLabel === 'Voice connected'
      ? remoteSpeakerLabel ?? (localSpeaking ? 'You speaking' : null)
      : null;

  return (
    <LiveKitRoom
      key={`${activeRide.rideId}:${voice.token ?? 'pending'}`}
      serverUrl={voice.url}
      token={voice.token}
      connect={roomConnectRequested}
      onConnected={handleRoomConnected}
      onDisconnected={handleRoomDisconnected}
      onError={handleRoomError}
      onMediaDeviceFailure={handleRoomMediaFailure}
    >
      {connectVoice && (
        <>
          {Platform.OS === 'ios' && roomConnectRequested ? <GroupVoiceTransport onReconnecting={handleTransportStatus} /> : null}
          <VoiceActivityBridge
            enabled={roomConnectRequested && !manuallyMuted}
            openMic={roomIsConnected && openMicSource === 'ride'}
            onSpeakingChange={handleSpeakingChange}
            onError={handleVoiceRuntimeError}
          />
          <ActiveSpeakerBridge onSpeakerIdsChange={handleActiveSpeakerIds} />
          <LiveKitAudioPriorityBridge sourceId={`ride:${activeRide.rideId}`} />
        </>
      )}

      {mapVoiceTile && focused ? (
        <View testID="ios-map-group-voice-tile" pointerEvents="box-none" style={mapVoiceTile}>
          <IOSMapControlTile
            accessibilityLabel="Group ride microphone"
            accessibilityHint={roomIsConnected ? 'Tap to mute or unmute the private ride microphone' : 'Opens private ride voice controls'}
            accessibilityValue={{ text: activeSpeakerLabel ?? voiceLabel }}
            accessibilityState={{ selected: roomIsConnected && !manuallyMuted, disabled: !roomIsConnected && !canShowControls }}
            disabled={!roomIsConnected && !canShowControls}
            onPress={() => {
              if (roomIsConnected) setManuallyMuted((muted) => !muted);
              else if (canTurnOnVoice.current) setExpanded(true);
            }}
            onLongPress={canShowControls ? () => setExpanded(true) : undefined}
            accessibilityActions={canShowControls ? [{ name: 'longpress', label: 'Ride controls' }] : undefined}
            onAccessibilityAction={(event) => {
              if (event.nativeEvent.actionName === 'longpress' && canTurnOnVoice.current) setExpanded(true);
            }}
            active={roomIsConnected && !manuallyMuted}
            tone={voiceFailure ? 'warning' : null} glowTestID="ios-map-group-voice-glow"
          >
            {() => <Ionicons name={!roomIsConnected || manuallyMuted ? 'mic-off-outline' : 'mic-outline'} size={24} color={colors.accentInk} />}
          </IOSMapControlTile>
        </View>
      ) : null}

      {hasRenderedControls ? (
        <>
          {!mapVoiceTile && <Pressable
            accessibilityRole="button"
            accessibilityLabel={rideDetailsVisible ? 'Open ride voice controls' : 'Open ride controls'}
            accessibilityValue={{ text: activeSpeakerLabel ?? voiceLabel }}
            accessibilityHint={rideDetailsVisible || Platform.OS === 'ios' ? 'Shows voice and leave-ride controls' : 'Shows voice, location sharing and leave-ride controls'}
            style={({ pressed }) => [styles.bar, pressed && styles.barPressed]}
            onPress={() => { if (canTurnOnVoice.current) setExpanded(true); }}
          >
            <View style={[styles.liveDot, voiceFailure && styles.errorDot]} />
            <MaterialCommunityIcons name="motorbike" size={18} color={colors.accentInk} />
            <View style={styles.barCopy}>
              <Text numberOfLines={1} style={styles.barText}>{rideDetailsVisible ? 'Ride voice' : `In ride${activeRide.code ? ` · ${activeRide.code}` : ''}`}</Text>
              {!expanded && (
                <Text numberOfLines={1} style={[styles.voiceStatusText, voiceFailure && styles.voiceError]}>{activeSpeakerLabel ?? voiceLabel}</Text>
              )}
            </View>
            {(shareRideLocation || Platform.OS === 'ios') && rideLocationsUnreachable ? (
              <View
                style={styles.locationLivePill}
                accessible
                accessibilityLabel="Can’t reach Rider Comms. Group positions are out of date."
                accessibilityLiveRegion="polite"
              >
                <Ionicons name="cloud-offline" size={13} color={colors.warning} />
                <Text style={styles.locationStaleText}>Offline</Text>
              </View>
            ) : shareRideLocation ? (
              <View style={styles.locationLivePill}>
                <Ionicons name="location" size={13} color={colors.success} />
                <Text style={styles.locationLiveText}>Live</Text>
              </View>
            ) : null}
            <Ionicons name="chevron-up" size={18} color={colors.textSecondary} />
          </Pressable>}

          <Modal visible={expanded && canShowControls} animationType="slide" transparent={rideDetailsVisible}
            presentationStyle={rideDetailsVisible ? 'overFullScreen' : 'pageSheet'} onRequestClose={() => setExpanded(false)}>
            <View style={rideDetailsVisible ? [styles.voiceSheetBackdrop, {
              paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: insets.bottom,
            }] : styles.sheetFrame}>
              <View accessibilityViewIsModal testID={rideDetailsVisible ? 'compact-ride-voice-sheet' : 'full-ride-controls-sheet'}
                style={rideDetailsVisible ? styles.voiceSheet : styles.sheetFrame}>
                <ScrollView alwaysBounceVertical={false} alwaysBounceHorizontal={false} overScrollMode="never" contentInsetAdjustmentBehavior="never"
                  style={rideDetailsVisible ? styles.voiceSheetScroll : undefined} contentContainerStyle={styles.sheet}>
                  <View style={styles.sheetHeader}>
                    <View style={styles.statusRow}>
                      <View style={styles.liveDot} />
                      <Text style={styles.statusText}>{rideDetailsVisible ? 'Ride voice' : 'In ride'}</Text>
                    </View>
                    <Pressable accessibilityRole="button" accessibilityLabel="Collapse ride controls" onPress={() => setExpanded(false)} style={({ pressed }) => [styles.closeButton, pressed && pressedFeedback]}>
                      <Ionicons name="chevron-down" size={22} color={colors.textSecondary} />
                    </Pressable>
                  </View>

                  {!rideDetailsVisible && activeRide.code && (
                    <View style={styles.codeCard}>
                      <View style={styles.codeCardHead}>
                        <Text style={styles.codeLabel}>{codeCopied ? 'Copied to clipboard' : 'Share code'}</Text>
                        <View style={styles.codeCardActions}>
                          <Pressable
                            style={({ pressed }) => [styles.codeCardAction, pressed && pressedFeedback]}
                            onPress={() => void handleCopyCode()}
                            accessibilityRole="button"
                            accessibilityLabel="Copy ride code"
                          >
                            <Ionicons name={codeCopied ? 'checkmark' : 'copy-outline'} size={18} color={codeCopied ? colors.success : colors.accentInk} />
                          </Pressable>
                          <Pressable
                            style={({ pressed }) => [styles.codeCardAction, pressed && pressedFeedback]}
                            onPress={() => void handleShareCode()}
                            accessibilityRole="button"
                            accessibilityLabel="Share ride code"
                          >
                            <Ionicons name="share-outline" size={18} color={colors.accentInk} />
                          </Pressable>
                        </View>
                      </View>
                      <Text style={styles.codeValue}>{activeRide.code}</Text>
                    </View>
                  )}
                  <Text style={[styles.voiceStatusText, voiceFailure && styles.voiceError]}>{activeSpeakerLabel ?? voiceLabel}</Text>
                  {(voicePermissionError ?? voiceFailure) && <Text style={styles.voiceError}>{voicePermissionError ?? voiceFailure}</Text>}

                  {!rideDetailsVisible && Platform.OS !== 'ios' && (
                    <>
                      <View style={styles.locationCard}>
                        <View style={styles.locationCardCopy}>
                          <Text style={styles.locationCardTitle}>Share my live location</Text>
                          <Text style={styles.locationCardBody}>
                            {shareRideLocation
                              ? 'On. Riders in this ride can see where you are.'
                              : 'Off. Riders in this ride can’t see where you are.'}
                          </Text>
                        </View>
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityState={{ checked: shareRideLocation, disabled: locationShareBusy }}
                          accessibilityLabel="Share my live location with this ride"
                          disabled={locationShareBusy}
                          onPress={() => void toggleRideLocation()}
                          style={[styles.locationSwitch, shareRideLocation && styles.locationSwitchOn]}
                        >
                          <View style={[styles.locationSwitchKnob, shareRideLocation && styles.locationSwitchKnobOn]} />
                        </Pressable>
                      </View>
                      {locationShareError && <Text style={styles.voiceError}>{locationShareError}</Text>}
                    </>
                  )}

                  {roomIsConnected && setOpenMic && (
                    <Pressable accessibilityRole="switch" accessibilityLabel="Open mic" accessibilityState={{ checked: openMicSource === 'ride', disabled: manuallyMuted }} disabled={manuallyMuted}
                      style={styles.talkButton} onPress={() => setOpenMic('ride', openMicSource !== 'ride')}>
                      <Text style={styles.talkButtonText}>{openMicSource === 'ride' ? 'Open mic · Transmits until muted' : 'Speech activation · Tap for Open mic'}</Text>
                    </Pressable>
                  )}
                  <View style={styles.mixerCard}>
                    <Text style={styles.mixerLabel}>Directions play over voice chat</Text>
                    {CHANNELS.map(({ key, label, icon }) => (
                      <View key={key} style={styles.gainRow}>
                        <Ionicons name={icon} size={18} color={colors.textSecondary} style={styles.gainIcon} />
                        <Text style={styles.gainLabel}>{label}</Text>
                        <GainBar value={gains[key]} />
                      </View>
                    ))}
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={!voiceEnabled ? 'Turn on ride voice' : voiceFailure
                      ? 'Retry voice connection'
                      : manuallyMuted
                        ? 'Unmute your microphone'
                        : 'Mute your microphone'}
                    accessibilityState={{ busy: voiceStarting, disabled: voiceStarting }}
                    style={({ pressed }) => [
                      styles.talkButton,
                      localSpeaking && !voiceFailure && styles.talkButtonActive,
                      pressed && styles.talkButtonPressed,
                    ]}
                    disabled={voiceStarting}
                    onPress={() => {
                      if (!voiceEnabled) void enableVoice();
                      else if (voiceFailure) retryVoiceManually();
                      else setManuallyMuted((muted) => !muted);
                    }}
                  >
                    <Ionicons
                      name={voiceFailure ? 'refresh' : !voiceEnabled || manuallyMuted ? 'mic-off' : localSpeaking ? 'mic' : 'mic-outline'}
                      size={22}
                      color={colors.textPrimary}
                    />
                    <Text style={styles.talkButtonText}>
                      {!voiceEnabled ? (voiceStarting ? 'Checking microphone…' : 'Turn on voice') : voiceFailure
                        ? 'Retry voice'
                        : manuallyMuted ? 'Unmute microphone' : 'Mute microphone'}
                    </Text>
                  </Pressable>

                  <Pressable accessibilityRole="button" accessibilityLabel={leaveStatus} accessibilityState={{ disabled: leaveBusy, busy: leaveBusy }} disabled={leaveBusy} style={({ pressed }) => [styles.leaveButton, pressed && styles.leaveButtonPressed]} onPress={handleLeave}>
                    <Ionicons name="exit-outline" size={20} color={colors.danger} />
                    <Text style={styles.leaveButtonText}>{leaveStatus}</Text>
                  </Pressable>
                </ScrollView>
              </View>
            </View>
          </Modal>
        </>
      ) : null}
    </LiveKitRoom>
  );
}
