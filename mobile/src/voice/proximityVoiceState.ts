import { voiceRetryDelayMs } from './voiceRetry.ts';
export const DEFAULT_PROXIMITY_VOICE_REFRESH_MS = 20_000;
export const DEFAULT_PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS = 60_000;

function validPositiveMs(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function resolveProximityVoiceRetryDelay(
  consecutiveFailures: number,
  normalRefreshMs = DEFAULT_PROXIMITY_VOICE_REFRESH_MS,
): number {
  const refreshCap = validPositiveMs(normalRefreshMs)
    ? normalRefreshMs
    : DEFAULT_PROXIMITY_VOICE_REFRESH_MS;
  const failures = Number.isFinite(consecutiveFailures)
    ? Math.max(1, Math.floor(consecutiveFailures))
    : 1;
  // 5s, 10s, then cap at the normal server cadence. This gives a rider
  // multiple recovery attempts inside the authorization lease without
  // creating a tight retry loop during a backend outage.
  const retryMs = 5_000 * (2 ** Math.min(2, failures - 1));
  return Math.min(refreshCap, retryMs);
}

export function resolveProximityVoiceTiming(
  refreshAfterMs: number | undefined,
  authorizationLeaseMs: number | undefined,
): { refreshAfterMs: number; authorizationLeaseMs: number } {
  const requestedRefresh = validPositiveMs(refreshAfterMs)
    ? refreshAfterMs
    : DEFAULT_PROXIMITY_VOICE_REFRESH_MS;
  const fallbackLease = Math.max(
    DEFAULT_PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS,
    requestedRefresh * 3,
  );
  const lease = validPositiveMs(authorizationLeaseMs)
    ? authorizationLeaseMs
    : fallbackLease;
  // Never make a server-advertised authorization window longer on the client.
  // If a future server shortens the lease below its refresh cadence, refresh
  // earlier instead so re-authorization still happens before expiry.
  const refresh = Math.min(requestedRefresh, Math.max(1, Math.floor(lease / 2)));
  return { refreshAfterMs: refresh, authorizationLeaseMs: lease };
}

export function prunePeerSet(current: ReadonlySet<string>, authorisedPeerIds: ReadonlySet<string>): Set<string> {
  const next = new Set<string>();
  for (const peerId of current) {
    if (authorisedPeerIds.has(peerId)) next.add(peerId);
  }
  return next;
}

/** Only unmuted, currently authorised peers may own an audio session. */
export function eligibleVoicePeerIds(peerIds: readonly string[], mutedPeers: ReadonlySet<string>): Set<string> {
  return new Set(peerIds.filter((peerId) => !mutedPeers.has(peerId)));
}

export function formatActiveSpeakerSummary(names: readonly string[]): string | null {
  const visibleNames = names.map((name) => name.trim()).filter(Boolean);
  if (visibleNames.length === 0) return null;
  if (visibleNames.length === 1) return `${visibleNames[0]} is speaking`;
  if (visibleNames.length === 2) return `${visibleNames[0]} and ${visibleNames[1]} are speaking`;
  return `${visibleNames[0]} and ${visibleNames.length - 1} others are speaking`;
}

/** A missing voice authorization says nothing about a rider's distance. */
export function proximityPeerVoiceStatus({
  muted, hasVoiceAccess, peerPresent, transportConnected,
}: {
  muted: boolean;
  hasVoiceAccess: boolean;
  peerPresent: boolean;
  transportConnected: boolean;
}): string {
  if (muted) return 'Muted';
  if (!hasVoiceAccess) return 'Not on voice';
  if (peerPresent) return 'On voice';
  return transportConnected ? 'Waiting for rider' : 'Connecting';
}

/** Show a status banner only when it offers a control or explains a service pause. */
export function shouldShowProximityVoiceBanner(actionable: boolean, paused: boolean): boolean {
  return actionable || paused;
}

export function proximityVoiceStatus({
  error,
  authorizationExpired,
  manuallyMuted,
  localSpeaking,
  remoteSpeakingNames,
  connectedCount,
  pendingCount,
  transportCount = 0,
  mutedCount = 0,
}: {
  error: boolean;
  authorizationExpired: boolean;
  manuallyMuted: boolean;
  localSpeaking: boolean;
  remoteSpeakingNames: readonly string[];
  connectedCount: number;
  pendingCount: number;
  transportCount?: number;
  mutedCount?: number;
}): string {
  if (error) return 'Nearby Voice unavailable';
  if (authorizationExpired) return 'Nearby Voice · reconnecting';
  if (localSpeaking) return 'Nearby Voice · You speaking';
  if (remoteSpeakingNames.length === 1) {
    return `Nearby Voice · ${remoteSpeakingNames[0]} speaking${manuallyMuted ? ' · Mic muted' : ''}`;
  }
  if (remoteSpeakingNames.length > 1) {
    return `Nearby Voice · ${remoteSpeakingNames[0]} + ${remoteSpeakingNames.length - 1} speaking${manuallyMuted ? ' · Mic muted' : ''}`;
  }
  if (manuallyMuted && (connectedCount > 0 || transportCount > 0)) return 'Nearby Voice · Mic muted';
  if (connectedCount === 1) return 'Nearby Voice · Listening';
  if (connectedCount > 1) return `Nearby Voice · Listening · ${connectedCount} riders`;
  if (transportCount > 0) return 'Nearby Voice · waiting for rider';
  if (pendingCount > 0) return 'Connecting Nearby Voice';
  if (mutedCount > 0) return 'Nearby Voice · Riders muted';
  return 'Nearby Voice · waiting for riders';
}

/** How long a run of dropped Nearby calls counts as one outage. */
export const PEER_RETRY_WINDOW_MS = 60_000;

export interface PeerRetryState { count: number; lastAt: number }

/**
 * When to fetch fresh credentials after a Nearby call drops. A one-off drop
 * reconnects at once; repeated drops within a minute wait 2 s, 4 s, 8 s and
 * so on up to a minute, so a LiveKit outage doesn't become a tight
 * fail-and-reconnect loop (the web app backs off the same way).
 */
export function nextPeerRetry(state: PeerRetryState, now: number): { delayMs: number; state: PeerRetryState } {
  const count = now - state.lastAt > PEER_RETRY_WINDOW_MS ? 0 : state.count;
  const delayMs = count === 0 ? 0 : voiceRetryDelayMs(count - 1);
  return { delayMs, state: { count: count + 1, lastAt: now } };
}
