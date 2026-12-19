import { Platform } from 'react-native';
import { ConnectionState, DisconnectReason } from 'livekit-client';
import { reportPrivateDiagnostic } from '../errors/privateDiagnostics';

type VoiceMode = 'group' | 'nearby';
type VoiceTransportEvent = 'sdk-reconnecting' | 'sdk-recovered' | 'sdk-disconnected'
  | 'sdk-connect-error' | 'media-unavailable' | 'authorization-expired'
  | 'authorization-removed-peer' | 'audio-session-released';
const eventCount: Record<VoiceMode, number> = { group: 0, nearby: 0 };

export function isVoiceTransportReconnecting(state: ConnectionState): boolean {
  return state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting;
}

function reasonCategory(reason?: DisconnectReason): string {
  switch (reason) {
    case DisconnectReason.CLIENT_INITIATED: return 'client';
    case DisconnectReason.DUPLICATE_IDENTITY: return 'same-identity';
    case DisconnectReason.PARTICIPANT_REMOVED: return 'participant-removed';
    case DisconnectReason.ROOM_DELETED:
    case DisconnectReason.ROOM_CLOSED: return 'room-closed';
    case DisconnectReason.SERVER_SHUTDOWN: return 'server-shutdown';
    case DisconnectReason.STATE_MISMATCH: return 'state-mismatch';
    case DisconnectReason.JOIN_FAILURE: return 'join-failure';
    default: return 'unclassified';
  }
}

/** Bounded device-console traces. No credential, peer, or raw SDK error data. */
export function traceVoiceTransport(mode: VoiceMode, event: VoiceTransportEvent, reason?: DisconnectReason): void {
  if (Platform.OS !== 'ios' || eventCount[mode] >= 20) return;
  eventCount[mode] += 1;
  const category = event === 'sdk-disconnected' ? reasonCategory(reason) : undefined;
  console.info('Rider Comms voice transport', { mode, event, ...(category ? { reason: category } : {}) });
  if (event === 'sdk-disconnected') reportPrivateDiagnostic('voice-disconnected', mode, category);
  else if (event === 'sdk-reconnecting') reportPrivateDiagnostic('voice-reconnecting', mode);
  else if (event === 'sdk-recovered') reportPrivateDiagnostic('voice-recovered', mode);
  else if (event === 'sdk-connect-error') reportPrivateDiagnostic('voice-connect-error', mode);
  else if (event === 'media-unavailable') reportPrivateDiagnostic('voice-media-unavailable', mode);
  else if (event === 'authorization-expired') reportPrivateDiagnostic('voice-authorization-expired', mode);
}
