import { userFacingError } from '../errors/userFacingError';
import * as React from 'react';
import { useVoiceMute } from './VoiceMuteContext';
import { NearbyRidersIcon } from '../components/NearbyRidersIcon';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LiveKitRoom, useConnectionState, useRemoteParticipants } from '@livekit/react-native';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, type ProximityVoiceConnection } from '../api/client';
import { acquireVoiceAudioSession, releaseVoiceAudioSession } from '../audio/audioSession';
import { LiveKitAudioPriorityBridge } from '../audio/LiveKitAudioPriorityBridge';
import { useVoiceActivity } from '../audio/useVoiceActivity';
import { ActiveSpeakerBridge } from './ActiveSpeakerBridge';
import {
  DEFAULT_PROXIMITY_VOICE_REFRESH_MS,
  formatActiveSpeakerSummary,
  eligibleVoicePeerIds,
  nextPeerRetry,
  type PeerRetryState,
  proximityPeerVoiceStatus,
  proximityVoiceStatus,
  prunePeerSet,
  resolveProximityVoiceRetryDelay,
  resolveProximityVoiceTiming,
  shouldShowProximityVoiceBanner,
} from './proximityVoiceState';
import { useAuth } from '../auth/AuthContext';
import { useRide } from '../ride/RideContext';
import { colors as adaptiveColors, darkColors, elevation, radii, spacing, type } from '../theme';
import type { ThemeColors } from '../theme';
import { useMapAttachedPalette } from '../navigationTone';
import { useMovementSafety } from '../safety/MovementSafetyContext';
import { isVoiceTransportReconnecting, traceVoiceTransport } from './voiceTransportTrace';
import { VoicePeopleSheet } from './VoicePeopleSheet';
import { useNearbyVoiceAuthorization } from './useNearbyVoiceAuthorization';
import { useRecentVoiceReports } from './useRecentVoiceReports';

/** Riders heard this session stay listed (up to this many) so they can be
 * reported after they've moved out of range. */
const MAX_RECENT_VOICE_PEERS = 20;

function VoiceActivityBridge({
  enabled,
  openMic,
  onError,
  onSpeakingChange,
}: {
  enabled: boolean;
  openMic: boolean;
  onError: (message: string) => void;
  onSpeakingChange: (speaking: boolean) => void;
}): null {
  const speaking = useVoiceActivity(enabled, onError, 'nearby', openMic);
  React.useEffect(() => {
    onSpeakingChange(speaking);
  }, [onSpeakingChange, speaking]);
  return null;
}

/** A connected local transport does not mean the other rider is present. */
function PeerPresenceBridge({ peerId, onPresenceChange }: {
  peerId: string;
  onPresenceChange: (present: boolean) => void;
}): null {
  const participants = useRemoteParticipants();
  const connectionState = useConnectionState();
  const present = connectionState === ConnectionState.Connected
    && participants.some((participant) => participant.identity === peerId);
  const reconnecting = Platform.OS === 'ios' && isVoiceTransportReconnecting(connectionState);
  const wasReconnecting = React.useRef(false);
  const callback = React.useRef(onPresenceChange);
  callback.current = onPresenceChange;
  React.useEffect(() => {
    if (reconnecting) {
      if (!wasReconnecting.current) traceVoiceTransport('nearby', 'sdk-reconnecting');
      wasReconnecting.current = true;
      // SDK reconnecting is not an authoritative membership change. Keep
      // the previous badge until the SDK reports a stable state again.
      return;
    }
    if (wasReconnecting.current && connectionState === ConnectionState.Connected) {
      traceVoiceTransport('nearby', 'sdk-recovered');
    }
    wasReconnecting.current = false;
    callback.current(present);
  }, [connectionState, present, reconnecting]);
  React.useEffect(() => () => callback.current(false), []);
  return null;
}

type PeerRoomEvent = 'connected' | 'disconnected' | 'connection-error' | 'media-error';

function ProximityPeerRoom({
  peerId, token, url, connect, muted, openMic, onRoomEvent, onPresence, onLocalSpeaking, onRemoteSpeaking, onVoiceFailure,
}: ProximityVoiceConnection & {
  connect: boolean;
  muted: boolean;
  openMic: boolean;
  onRoomEvent: (peerId: string, token: string, event: PeerRoomEvent, reason?: DisconnectReason) => void;
  onPresence: (peerId: string, token: string, present: boolean) => void;
  onLocalSpeaking: (peerId: string, token: string, speaking: boolean) => void;
  onRemoteSpeaking: (peerId: string, token: string, speaking: boolean) => void;
  onVoiceFailure: (peerId: string, token: string, message: string) => void;
}): React.JSX.Element {
  // An authorised token is not a room-instance identity: a quick mute /
  // unmute can remount a room with the same token. LiveKit's pending connect
  // rejection can still call the old onError after teardown, so retire every
  // callback from this mounted instance before any passive SDK cleanup.
  const mounted = React.useRef(false);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // LiveKit depends on the room callbacks by reference. Rebuilding them
  // as another rider speaks would repeat its connection/listener effects.
  const connected = React.useCallback(() => { if (mounted.current) onRoomEvent(peerId, token, 'connected'); }, [onRoomEvent, peerId, token]);
  const disconnected = React.useCallback((reason?: DisconnectReason) => { if (mounted.current) onRoomEvent(peerId, token, 'disconnected', reason); }, [onRoomEvent, peerId, token]);
  const failed = React.useCallback(() => { if (mounted.current) onRoomEvent(peerId, token, 'connection-error'); }, [onRoomEvent, peerId, token]);
  const mediaFailed = React.useCallback(() => { if (mounted.current) onRoomEvent(peerId, token, 'media-error'); }, [onRoomEvent, peerId, token]);
  const presence = React.useCallback((present: boolean) => { if (mounted.current) onPresence(peerId, token, present); }, [onPresence, peerId, token]);
  const localSpeaking = React.useCallback((speaking: boolean) => { if (mounted.current) onLocalSpeaking(peerId, token, speaking); }, [onLocalSpeaking, peerId, token]);
  const remoteSpeaking = React.useCallback((ids: string[]) => { if (mounted.current) onRemoteSpeaking(peerId, token, ids.includes(peerId)); }, [onRemoteSpeaking, peerId, token]);
  const runtimeFailure = React.useCallback((message: string) => { if (mounted.current) onVoiceFailure(peerId, token, message); }, [onVoiceFailure, peerId, token]);
  return (
    <LiveKitRoom serverUrl={url} token={token} connect={connect} onConnected={connected}
      onDisconnected={disconnected} onError={failed} onMediaDeviceFailure={mediaFailed}>
      <PeerPresenceBridge peerId={peerId} onPresenceChange={presence} />
      <VoiceActivityBridge enabled={connect && !muted} openMic={openMic} onError={runtimeFailure} onSpeakingChange={localSpeaking} />
      <ActiveSpeakerBridge onSpeakerIdsChange={remoteSpeaking} />
      <LiveKitAudioPriorityBridge sourceId={`proximity:${peerId}`} />
    </LiveKitRoom>
  );
}

function HeaderIssueTone({ tone, onTone }: {
  tone: 'warning' | 'error' | null;
  onTone: (tone: 'warning' | 'error' | null) => void;
}): null {
  React.useLayoutEffect(() => {
    onTone(tone);
    return () => onTone(null);
  }, [tone, onTone]);
  return null;
}

/**
 * Connects the native app to one LiveKit room per currently authorised
 * proximity peer. Pair isolation is deliberate: even a modified client can
 * only subscribe to the other rider in that room. A private ride takes
 * priority, so the public rooms are torn down while RideBar owns voice.
 */
export function ProximityVoice({
  enabled,
  peerIds = [],
  presenceResumeVersion = 0,
  showHeaderDetails,
  showTripPeople = false,
  onCloseTripPeople,
  renderHeaderIssue,
  onHeaderIssueTone,
  summary,
}: {
  enabled: boolean;
  peerIds?: string[];
  /** Fresh server presence has been confirmed after returning to iOS. */
  presenceResumeVersion?: number;
  /** Only when the map also shows the rider avatar. */
  showHeaderDetails: boolean;
  /** The map shows this sheet from Trip details during guidance. */
  showTripPeople?: boolean;
  onCloseTripPeople?: () => void;
  /** When provided on the iPhone map, the shared header owns the warning slot. */
  renderHeaderIssue?: (issue: { message: string; warning: boolean; onRetry: () => void }) => React.ReactNode;
  onHeaderIssueTone?: (tone: 'warning' | 'error' | null) => void;
  /** Optional passive nearby count and privacy explanation, shown inside the riders sheet. */
  summary?: React.ReactNode;
}): React.JSX.Element | null {
  const { night, palette: colors } = useMapAttachedPalette();
  const styles = night ? nightStyles : dayStyles;
  const { client, riderId } = useAuth();
  const { activeRide } = useRide();
  const active = enabled && !activeRide;
  const [connections, setConnections] = React.useState<ProximityVoiceConnection[]>([]);
  const [roomConnectedPeers, setConnectedPeers] = React.useState<Set<string>>(new Set());
  const [remotePeers, setRemotePeers] = React.useState<Set<string>>(new Set());
  const [speakingPeers, setSpeakingPeers] = React.useState<Set<string>>(new Set());
  const [localSpeakingPeers, setLocalSpeakingPeers] = React.useState<Set<string>>(new Set());
  const [peerNames, setPeerNames] = React.useState<Map<string, string>>(new Map());
  const [error, setError] = React.useState<string | null>(null);
  // A duplicate rider identity is terminal for that pair until deliberate
  // retry; a routine authorization refresh must not start an eviction loop.
  const identityConflicts = React.useRef(new Set<string>());
  const [identityConflictCount, setIdentityConflictCount] = React.useState(0);
  // Staff paused Nearby Voice for everyone: say so instead of looking like nobody is in range.
  const [paused, setPaused] = React.useState(false);
  const [audioSessionError, setAudioSessionError] = React.useState<string | null>(null);
  const [authorizationExpired, setAuthorizationExpired] = React.useState(false);
  const [refreshVersion, setRefreshVersion] = React.useState(0);
  // Back-off for dropped calls: see nextPeerRetry.
  const peerRetry = React.useRef<PeerRetryState>({ count: 0, lastAt: -Infinity });
  const peerRetryTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const schedulePeerRetry = React.useCallback(() => {
    const next = nextPeerRetry(peerRetry.current, Date.now());
    peerRetry.current = next.state;
    if (peerRetryTimer.current) clearTimeout(peerRetryTimer.current);
    if (next.delayMs === 0) {
      peerRetryTimer.current = undefined;
      setRefreshVersion((version) => version + 1);
      return;
    }
    peerRetryTimer.current = setTimeout(() => {
      peerRetryTimer.current = undefined;
      setRefreshVersion((version) => version + 1);
    }, next.delayMs);
  }, []);
  React.useEffect(() => () => { if (peerRetryTimer.current) clearTimeout(peerRetryTimer.current); }, []);
  const [audioSessionRetryVersion, setAudioSessionRetryVersion] = React.useState(0);
  const [audioSessionReady, setAudioSessionReady] = React.useState(false);
  const { muted: manuallyMuted, setMuted: setManuallyMuted, reportConnected, openMicSource, setOpenMic } = useVoiceMute();
  // Riders this rider has chosen not to hear: their pair room isn't joined.
  const [mutedPeers, setMutedPeers] = React.useState<Set<string>>(new Set());
  const [recentPeers, setRecentPeers] = React.useState<Map<string, string>>(new Map());
  const [peopleOpen, setPeopleOpen] = React.useState(false);
  const { movementState, canReportWhileStopped, setNearbyMotionTracking } = useMovementSafety();
  React.useEffect(() => {
    if (Platform.OS !== 'android' || !active) return;
    setNearbyMotionTracking(true);
    return () => setNearbyMotionTracking(false);
  }, [active, setNearbyMotionTracking]);
  const headerDetailsAvailable = showHeaderDetails;
  React.useEffect(() => {
    if (!headerDetailsAvailable) setPeopleOpen(false);
  }, [headerDetailsAvailable]);
  const insets = useSafeAreaInsets();
  const eligiblePeerIds = React.useMemo(
    () => eligibleVoicePeerIds(active ? connections.map((connection) => connection.peerId) : [], mutedPeers),
    [active, connections, mutedPeers],
  );
  const connectedPeers = React.useMemo(() => prunePeerSet(roomConnectedPeers, eligiblePeerIds), [roomConnectedPeers, eligiblePeerIds]);
  const availablePeers = React.useMemo(() => prunePeerSet(remotePeers, connectedPeers), [remotePeers, connectedPeers]);
  const reportHistory = useRecentVoiceReports(riderId, active, Platform.OS === 'ios' && !activeRide, availablePeers, peerNames);
  const tripPeopleAvailable = active && showTripPeople;
  const peopleSheetVisible = (peopleOpen && headerDetailsAvailable) || tripPeopleAvailable;
  const reportAvailable = (headerDetailsAvailable || tripPeopleAvailable)
    && (Platform.OS === 'ios' || (active && movementState === 'stationary'));
  const reportAllowed = React.useRef(reportAvailable);
  reportAllowed.current = reportAvailable;
  const canReport = (id: string) => reportAllowed.current
    && (Platform.OS === 'ios' ? reportHistory.canReport(id) : canReportWhileStopped());
  const hasRecentReports = reportHistory.peers.size > 0;
  React.useEffect(() => {
    if (!active && (!reportAvailable || !hasRecentReports)) setPeopleOpen(false);
  }, [active, hasRecentReports, reportAvailable]);
  // Ignore callbacks from intentionally muted, removed or replaced rooms.
  const activeRoomTokens = React.useRef(new Map<string, string>());
  activeRoomTokens.current = new Map(connections.filter((connection) => eligiblePeerIds.has(connection.peerId))
    .map((connection) => [connection.peerId, connection.token]));
  const peerRosterKey = React.useMemo(
    () => [...peerIds].sort().join('\u0000'),
    [peerIds],
  );
  const connectionRosterKey = React.useMemo(
    () => connections.map((connection) => connection.peerId).sort().join('\u0000'),
    [connections],
  );

  const expireAuthorizationLease = React.useCallback(() => {
    traceVoiceTransport('nearby', 'authorization-expired');
    setConnections([]);
    activeRoomTokens.current.clear();
    setConnectedPeers(new Set());
    setRemotePeers(new Set());
    setSpeakingPeers(new Set());
    setLocalSpeakingPeers(new Set());
    setPeerNames(new Map());
    setError(null);
    setAuthorizationExpired(true);
  }, []);
  const {
    startRequest, acceptResponse, hasAuthorized, resumeVersion,
  } = useNearbyVoiceAuthorization(active, expireAuthorizationLease);

  const handlePeerSpeaking = React.useCallback((peerId: string, token: string, speaking: boolean) => {
    if (activeRoomTokens.current.get(peerId) !== token) return;
    setSpeakingPeers((current) => {
      const next = new Set(current);
      if (speaking) next.add(peerId);
      else next.delete(peerId);
      if (next.size === current.size && [...next].every((id) => current.has(id))) return current;
      return next;
    });
  }, []);

  const handleLocalSpeaking = React.useCallback((peerId: string, token: string, speaking: boolean) => {
    if (activeRoomTokens.current.get(peerId) !== token) return;
    setLocalSpeakingPeers((current) => {
      const next = new Set(current);
      if (speaking) next.add(peerId);
      else next.delete(peerId);
      if (next.size === current.size && [...next].every((id) => current.has(id))) return current;
      return next;
    });
  }, []);

  const handlePeerRoomEvent = React.useCallback((peerId: string, token: string, event: PeerRoomEvent, reason?: DisconnectReason) => {
    if (activeRoomTokens.current.get(peerId) !== token) return;
    if (event === 'connected') {
      setError(null);
      setConnectedPeers((current) => current.has(peerId) ? current : new Set(current).add(peerId));
      return;
    }
    if (event === 'media-error') {
      traceVoiceTransport('nearby', 'media-unavailable');
      setAudioSessionError('Microphone or audio device became unavailable.');
      return;
    }
    if (event === 'connection-error') {
      traceVoiceTransport('nearby', 'sdk-connect-error');
      setError('Couldn’t connect to Nearby Voice.');
    } else {
      traceVoiceTransport('nearby', 'sdk-disconnected', reason);
    }
    handlePeerSpeaking(peerId, token, false);
    handleLocalSpeaking(peerId, token, false);
    activeRoomTokens.current.delete(peerId);
    setRemotePeers((current) => {
      const next = new Set(current);
      next.delete(peerId);
      return next;
    });
    setConnectedPeers((current) => {
      const next = new Set(current);
      next.delete(peerId);
      return next;
    });
    // Remove the failed credential so the refresh cannot preserve it.
    setConnections((current) => current.filter((item) => item.peerId !== peerId || item.token !== token));
    if (event === 'disconnected' && reason === DisconnectReason.DUPLICATE_IDENTITY) {
      identityConflicts.current.add(peerId);
      setIdentityConflictCount(identityConflicts.current.size);
      return;
    }
    schedulePeerRetry();
  }, [handleLocalSpeaking, handlePeerSpeaking, schedulePeerRetry]);

  const handlePeerPresence = React.useCallback((peerId: string, token: string, present: boolean) => {
    if (activeRoomTokens.current.get(peerId) !== token) return;
    setRemotePeers((current) => {
      if (current.has(peerId) === present) return current;
      const next = new Set(current);
      if (present) next.add(peerId); else next.delete(peerId);
      return next;
    });
  }, []);

  const handleVoiceFailure = React.useCallback((peerId: string, token: string, message: string) => {
    if (activeRoomTokens.current.get(peerId) !== token) return;
    setAudioSessionError(message || 'Microphone is unavailable.');
  }, []);

  React.useEffect(() => {
    if (!active) {
      // Turning Nearby off cancels any delayed reconnect.
      if (peerRetryTimer.current) clearTimeout(peerRetryTimer.current);
      peerRetryTimer.current = undefined;
      peerRetry.current = { count: 0, lastAt: -Infinity };
      identityConflicts.current.clear();
      setIdentityConflictCount(0);
      setConnections([]);
      activeRoomTokens.current.clear();
      setConnectedPeers(new Set());
      setRemotePeers(new Set());
      setSpeakingPeers(new Set());
      setLocalSpeakingPeers(new Set());
      setPeerNames(new Map());
      setError(null);
      setAudioSessionError(null);
      setAuthorizationExpired(false);
      setMutedPeers(new Set());
      setRecentPeers(new Map());
      setPeopleOpen(false);
      // The shared mute is explicit rider intent. Leaving Nearby or entering
      // a private ride must not turn the microphone back on.
      return;
    }

    let cancelled = false;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let normalRefreshMs = DEFAULT_PROXIMITY_VOICE_REFRESH_MS;
    let consecutiveRefreshFailures = 0;

    async function refresh() {
      let nextRefreshMs = normalRefreshMs;
      const request = startRequest();
      try {
        const response = await client.getChannelVoiceToken();
        const timing = resolveProximityVoiceTiming(
          response.refreshAfterMs,
          response.authorizationLeaseMs,
        );
        normalRefreshMs = timing.refreshAfterMs;
        nextRefreshMs = normalRefreshMs;
        consecutiveRefreshFailures = 0;
        if (!cancelled && acceptResponse(request, timing.authorizationLeaseMs)) {
          const authorisedPeerIds = new Set(response.connections.map((connection) => connection.peerId));
          // A pair that is no longer authorized is gone, not quarantined.
          // A currently authorized conflicting pair stays disconnected.
          identityConflicts.current = prunePeerSet(identityConflicts.current, authorisedPeerIds);
          setIdentityConflictCount(identityConflicts.current.size);
          if ([...activeRoomTokens.current.keys()].some((peerId) => !authorisedPeerIds.has(peerId))) {
            traceVoiceTransport('nearby', 'authorization-removed-peer');
          }
          // Keep the existing credential for unchanged peers so connected
          // rooms are not needlessly remounted every refresh. New peers get
          // a fresh token; removed peers disappear and disconnect at once.
          setConnections((current) => {
            const previous = new Map(current.map((connection) => [connection.peerId, connection]));
            return response.connections
              .filter((connection) => !identityConflicts.current.has(connection.peerId))
              .map((connection) => previous.get(connection.peerId) ?? connection);
          });
          setConnectedPeers((current) => prunePeerSet(current, authorisedPeerIds));
          setRemotePeers((current) => prunePeerSet(current, authorisedPeerIds));
          setSpeakingPeers((current) => prunePeerSet(current, authorisedPeerIds));
          setLocalSpeakingPeers((current) => prunePeerSet(current, authorisedPeerIds));
          setPeerNames((current) => new Map(
            [...current].filter(([peerId]) => authorisedPeerIds.has(peerId)),
          ));
          setPaused(response.paused === true);
          setAuthorizationExpired(false);
          setError(null);
        }
      } catch (cause) {
        consecutiveRefreshFailures += 1;
        const shouldRetrySoon = !(cause instanceof ApiError)
          || cause.status === 408
          || cause.status >= 500;
        nextRefreshMs = shouldRetrySoon
          ? resolveProximityVoiceRetryDelay(consecutiveRefreshFailures, normalRefreshMs)
          : normalRefreshMs;
        if (!cancelled && !hasAuthorized()) {
          setError(userFacingError(cause, 'Nearby Voice isn’t available.'));
        }
        // If a previous authorization is still leased, preserve that existing
        // pair through a transient backend miss. Retry sooner at first, then
        // back off to the normal server cadence while the independent lease
        // timer still fails closed if authorization cannot be renewed.
      } finally {
        if (!cancelled) {
          refreshTimer = setTimeout(() => void refresh(), nextRefreshMs);
        }
      }
    }

    void refresh();
    return () => {
      cancelled = true;
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [
    acceptResponse,
    active,
    client,
    hasAuthorized,
    peerRosterKey,
    presenceResumeVersion,
    refreshVersion,
    resumeVersion,
    startRequest,
  ]);

  React.useEffect(() => {
    if (!active || !connectionRosterKey) {
      setPeerNames(new Map());
      return;
    }
    let cancelled = false;
    const ids = connectionRosterKey.split('\u0000').filter(Boolean);
    void Promise.all(ids.map(async (peerId) => {
      try {
        const profile = await client.getPublicProfile(peerId);
        return [peerId, profile.displayName || profile.handle || 'Nearby rider'] as const;
      } catch {
        return [peerId, 'Nearby rider'] as const;
      }
    })).then((entries) => {
      if (cancelled) return;
      setPeerNames(new Map(entries));
      setRecentPeers((current) => {
        const next = new Map(current);
        for (const [peerId, name] of entries) { next.delete(peerId); next.set(peerId, name); }
        while (next.size > MAX_RECENT_VOICE_PEERS) next.delete(next.keys().next().value as string);
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [active, client, connectionRosterKey]);

  const needsAudioSession = eligiblePeerIds.size > 0;
  React.useEffect(() => {
    if (!needsAudioSession) {
      setAudioSessionReady(false);
      setAudioSessionError(null);
      return;
    }

    let stopped = false;
    setAudioSessionReady(false);
    setAudioSessionError(null);
    void acquireVoiceAudioSession('proximity')
      .then(() => {
        if (!stopped) {
          setAudioSessionReady(true);
          setAudioSessionError(null);
        }
      })
      .catch(() => {
        if (!stopped) {
          setAudioSessionReady(false);
          setAudioSessionError('Microphone or Bluetooth audio is unavailable.');
        }
      });

    return () => {
      stopped = true;
      traceVoiceTransport('nearby', 'audio-session-released');
      void releaseVoiceAudioSession('proximity').catch(() => {});
    };
  }, [audioSessionRetryVersion, needsAudioSession]);

  const proximityConnected = active && connectedPeers.size > 0;
  React.useEffect(() => {
    reportConnected('proximity', proximityConnected);
    return () => reportConnected('proximity', false);
  }, [proximityConnected, reportConnected]);

  const openMic = openMicSource === 'proximity' && proximityConnected;
  if (!active) {
    if (!reportAvailable || !hasRecentReports) return null;
    return (
      <>
        <Pressable accessibilityRole="button" accessibilityLabel="Report a nearby rider"
          onPress={() => setPeopleOpen(true)} style={({ pressed }) => [styles.peopleButton, { top: insets.top + spacing.sm }, pressed && styles.statusPressed]}>
          <Ionicons name="flag-outline" size={17} color={colors.textPrimary} />
          <Text style={styles.reportShortcutLabel} maxFontSizeMultiplier={1.2}>Report</Text>
        </Pressable>
        <VoicePeopleSheet reportOnly visible={peopleOpen} onClose={() => setPeopleOpen(false)} client={client}
          peers={reportHistory.peers} canReport={canReport} mutedPeers={mutedPeers}
          statusOf={() => ''} onToggleMute={() => {}} onBlocked={reportHistory.forget} />
      </>
    );
  }

  const speakingPeerIds = [...speakingPeers].filter((peerId) => availablePeers.has(peerId));
  const speakingNames = speakingPeerIds.map((peerId) => peerNames.get(peerId) ?? 'Nearby rider');
  const speakingSummary = formatActiveSpeakerSummary(speakingNames);
  const localSpeaking = !manuallyMuted && [...localSpeakingPeers].some((peerId) => availablePeers.has(peerId));
  const hasIdentityConflict = identityConflictCount > 0;
  const partialConnectionIssue = Boolean((error || hasIdentityConflict) && connectedPeers.size > 0 && !audioSessionError && !authorizationExpired);
  const statusHasIssue = Boolean(error || audioSessionError || authorizationExpired || hasIdentityConflict);
  const statusText = hasIdentityConflict && !audioSessionError && !authorizationExpired
    ? availablePeers.size > 0
      ? `Nearby Voice · ${availablePeers.size} available · Connection elsewhere`
      : 'Nearby Voice connected elsewhere'
    : partialConnectionIssue
    ? `Nearby Voice · ${availablePeers.size} available · Reconnecting`
    : paused && !statusHasIssue && connectedPeers.size === 0
      ? 'Nearby Voice is paused right now'
      : proximityVoiceStatus({
      error: Boolean(error || audioSessionError),
      authorizationExpired,
      manuallyMuted,
      localSpeaking,
      remoteSpeakingNames: speakingNames,
      connectedCount: availablePeers.size,
      pendingCount: eligiblePeerIds.size,
      transportCount: connectedPeers.size,
      mutedCount: connections.length - eligiblePeerIds.size,
    });
  const voiceControlEnabled = connectedPeers.size > 0 || statusHasIssue;
  const voiceControlLabel = audioSessionError
    ? 'Nearby Voice unavailable. Tap to retry.'
    : authorizationExpired
      ? 'Nearby Voice reconnecting. Tap to retry.'
      : (error || hasIdentityConflict)
        ? connectedPeers.size > 0
          ? `${statusText} — tap to retry disconnected riders`
          : 'Nearby Voice unavailable. Tap to retry.'
        : connectedPeers.size > 0
          ? manuallyMuted
            ? `${statusText} — tap to unmute microphone`
            : speakingNames.length > 0
              ? `${statusText} — tap to mute microphone`
              : `${statusText} · Tap to mute microphone`
          : openMic && !manuallyMuted ? 'Open mic · ' + statusText : statusText;
  const displayStatusText = statusHasIssue
    ? `${statusText} · Tap to retry`
    : statusText;
  const handleVoiceControlPress = () => {
    if (hasIdentityConflict) {
      identityConflicts.current.clear();
      setIdentityConflictCount(0);
      if (!audioSessionError && !authorizationExpired) {
        setError(null);
        // Only the disconnected pairs need new authorisation. Keep the
        // existing healthy rooms and preserve the explicit microphone mute.
        setRefreshVersion((version) => version + 1);
        return;
      }
    }
    if (audioSessionError || authorizationExpired || (error && connectedPeers.size === 0)) {
      setError(null);
      setAudioSessionError(null);
      setConnections([]);
      activeRoomTokens.current.clear();
      setConnectedPeers(new Set());
      setRemotePeers(new Set());
      setSpeakingPeers(new Set());
      setLocalSpeakingPeers(new Set());
      setPeerNames(new Map());
      setAudioSessionRetryVersion((version) => version + 1);
      setRefreshVersion((version) => version + 1);
      return;
    }
    if (error && connectedPeers.size > 0) {
      // A single pair-room failure must not tear down healthy nearby rooms.
      // retryPeer() already removed the failed credential; a fresh
      // authorization fetch can restore only that peer.
      setError(null);
      setRefreshVersion((version) => version + 1);
      return;
    }
    if (connectedPeers.size > 0) {
      setManuallyMuted((muted) => !muted);
    }
  };

  const changePeerMute = (peerId: string, muted: boolean) => {
    activeRoomTokens.current.delete(peerId);
    setMutedPeers((current) => {
      const next = new Set(current);
      if (muted) next.add(peerId); else next.delete(peerId);
      return next;
    });
    const withoutPeer = (current: Set<string>) => {
      const next = new Set(current);
      next.delete(peerId);
      return next;
    };
    setConnectedPeers(withoutPeer);
    setRemotePeers(withoutPeer);
    setSpeakingPeers(withoutPeer);
    setLocalSpeakingPeers(withoutPeer);
    if (!muted) {
      // A credential retained while muted may already have expired.
      setConnections((current) => current.filter((item) => item.peerId !== peerId));
      setRefreshVersion((version) => version + 1);
    }
  };

  const voiceStatus = shouldShowProximityVoiceBanner(voiceControlEnabled, paused) ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={voiceControlLabel}
      accessibilityState={{ disabled: !voiceControlEnabled }}
      disabled={!voiceControlEnabled}
      onPress={handleVoiceControlPress}
      style={({ pressed }) => [
        styles.status,
        partialConnectionIssue ? styles.statusWarning : statusHasIssue && styles.statusError,
        pressed && voiceControlEnabled && styles.statusPressed,
      ]}
    >
      <View style={[styles.dot, partialConnectionIssue ? styles.dotWarning : statusHasIssue && styles.dotError]} />
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={[styles.text, styles.statusText, partialConnectionIssue ? styles.textWarning : statusHasIssue && styles.textError]}
      >
        {displayStatusText}
      </Text>
    </Pressable>
  ) : null;
  const useSharedIssue = Boolean(renderHeaderIssue) && statusHasIssue;
  const issueWarning = partialConnectionIssue || (authorizationExpired && !audioSessionError);
  const headerIssueTone = headerDetailsAvailable && useSharedIssue ? (issueWarning ? 'warning' : 'error') : null;
  const speakerStatus = speakingSummary ? (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={speakingSummary}
      style={styles.speakingSummary}
    >
      <Ionicons name="mic" size={14} color={colors.accentInk} />
      <Text numberOfLines={1} ellipsizeMode="tail" style={styles.speakingSummaryText}>
        {speakingSummary}
      </Text>
    </View>
  ) : null;

  return (
    <>
      {headerDetailsAvailable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Nearby riders and voice controls"
          accessibilityHint="Opens nearby riders, voice status and privacy details"
          onPress={() => setPeopleOpen(true)}
          style={({ pressed }) => [styles.peopleButton, { top: insets.top + spacing.sm }, pressed && styles.statusPressed]}
        >
          <NearbyRidersIcon size={21} color={statusHasIssue ? colors.danger : localSpeaking || speakingSummary ? colors.success : colors.textPrimary} />
        </Pressable>
      ) : null}
      {onHeaderIssueTone && <HeaderIssueTone tone={headerIssueTone} onTone={onHeaderIssueTone} />}
      {useSharedIssue ? renderHeaderIssue?.({ message: statusText, warning: issueWarning, onRetry: handleVoiceControlPress }) : null}
      <View
        pointerEvents="box-none"
        style={[styles.host, { top: insets.top + 72 }]}
        accessibilityLiveRegion="polite"
      >
        {!useSharedIssue && (statusHasIssue || (!showHeaderDetails && !peopleSheetVisible)) ? voiceStatus : null}
        {!showHeaderDetails && !peopleSheetVisible ? speakerStatus : null}
      </View>
      <VoicePeopleSheet
        visible={peopleSheetVisible}
        onClose={() => {
          if (showTripPeople) onCloseTripPeople?.();
          setPeopleOpen(false);
        }}
        nearbySummary={<>{summary}{proximityConnected && setOpenMic && (
          <Pressable accessibilityRole="switch" accessibilityLabel="Open mic" accessibilityState={{ checked: openMic, disabled: manuallyMuted }} disabled={manuallyMuted}
            onPress={() => setOpenMic('proximity', !openMic)} style={styles.status}>
            <Text style={styles.text}>{openMic ? 'Open mic · Transmits until muted' : 'Speech activation · Tap for Open mic'}</Text>
          </Pressable>
        )}</>}
        voiceStatus={statusHasIssue && !useSharedIssue ? null : voiceStatus}
        speakerStatus={speakerStatus}
        client={client}
        peers={recentPeers}
        canReport={canReport}
        mutedPeers={mutedPeers}
        statusOf={(peerId) => proximityPeerVoiceStatus({
          muted: mutedPeers.has(peerId),
          hasVoiceAccess: connections.some((connection) => connection.peerId === peerId),
          peerPresent: availablePeers.has(peerId),
          transportConnected: connectedPeers.has(peerId),
        })}
        onToggleMute={(peerId) => changePeerMute(peerId, !mutedPeers.has(peerId))}
        onBlocked={(peerId) => {
          reportHistory.forget(peerId);
          changePeerMute(peerId, true);
          setRefreshVersion((version) => version + 1);
        }}
      />
      {connections.filter((connection) => eligiblePeerIds.has(connection.peerId)).map((connection) => (
        <ProximityPeerRoom key={`${connection.peerId}:${connection.token}`} {...connection}
          connect={audioSessionReady} muted={manuallyMuted} openMic={openMic} onRoomEvent={handlePeerRoomEvent}
          onPresence={handlePeerPresence} onLocalSpeaking={handleLocalSpeaking} onRemoteSpeaking={handlePeerSpeaking}
          onVoiceFailure={handleVoiceFailure} />
      ))}
    </>
  );
}

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  host: { position: 'absolute', left: spacing.lg, right: spacing.lg, zIndex: 11 },
  status: {
    alignSelf: 'stretch', minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.border,
    borderRadius: radii.lg, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    ...elevation.raised,
  },
  statusError: { borderColor: colors.danger },
  statusWarning: { borderColor: colors.warning },
  statusPressed: { opacity: 0.7 },
  speakingSummary: {
    alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    minHeight: 30, marginTop: spacing.xs, paddingHorizontal: spacing.sm, borderRadius: radii.pill,
    backgroundColor: colors.accentSoft,
  },
  speakingSummaryText: { ...type.caption, color: colors.accentInk, fontWeight: '700', maxWidth: '88%' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.success },
  dotError: { backgroundColor: colors.danger },
  dotWarning: { backgroundColor: colors.warning },
  text: { ...type.caption, color: colors.textSecondary, fontWeight: '700' },
  statusText: { maxWidth: '82%' },
  peopleButton: {
    position: 'absolute', right: spacing.md, zIndex: 10,
    width: 50, height: 50, borderRadius: 25,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: colors.surface, ...elevation.raised,
  },
  reportShortcutLabel: { color: colors.textPrimary, fontSize: 10, fontWeight: '700' },
  textError: { color: colors.danger },
  textWarning: { color: colors.warning },
});

const dayStyles = makeStyles(adaptiveColors);
const nightStyles = makeStyles(darkColors);
