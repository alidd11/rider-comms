import { createHash } from 'node:crypto';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';

/**
 * Voice transport (spec Sections 4/5/7): mints a short-lived LiveKit room
 * token for a rider. This module only signs tokens — it never talks to a
 * LiveKit server itself, so it has nothing to fake in a sandbox without one:
 * given real credentials, the JWT this produces is a real, valid LiveKit
 * token. What's actually unverified is everything downstream of it (a
 * running LiveKit deployment, and the native client actually connecting).
 */
export interface LiveKitCredentials {
  apiKey: string;
  apiSecret: string;
  url: string;
}

export const VOICE_TOKEN_MAX_TTL_SECONDS = 60;
export const RIDE_VOICE_TOKEN_TTL_SECONDS = VOICE_TOKEN_MAX_TTL_SECONDS;

export interface LiveKitRoomAdmin {
  revokeRideParticipant(rideId: string, identity: string, revokedAt?: number): Promise<void>;
  revokeProximityParticipant(riderA: string, riderB: string, identity: string, revokedAt?: number): Promise<void>;
}

/** The media client connects over WS(S), while LiveKit's RoomServiceClient
 * requires the corresponding HTTP(S) API origin. Keep that provider-specific
 * transport conversion here rather than teaching Rider Comms to emulate room
 * administration itself. */
export function liveKitRoomServiceUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
  else if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('LIVEKIT_URL must use wss, ws, https, or http');
  }
  return parsed.toString().replace(/\/$/, '');
}

export function createLiveKitRoomAdmin(credentials: LiveKitCredentials): LiveKitRoomAdmin {
  const rooms = new RoomServiceClient(
    liveKitRoomServiceUrl(credentials.url),
    credentials.apiKey,
    credentials.apiSecret,
    // Blocking a rider or leaving a ride waits for revocation; if LiveKit is
    // unreachable, give up sooner than the SDK's 10 s default (the failure
    // is logged and the request still succeeds).
    { requestTimeout: 5 },
  );
  const revokeParticipant = async (roomName: string, identity: string, revokedAt = Date.now()): Promise<void> => {
    try {
      await rooms.removeParticipant(
        roomName,
        identity,
        { revokeTokenTs: BigInt(Math.floor(revokedAt / 1000)) },
      );
    } catch (error) {
      // Not in that call (or the room is already gone): nothing to hang up.
      if (isNotFound(error)) return;
      throw error;
    }
  };
  return {
    revokeRideParticipant: async (rideId, identity, revokedAt = Date.now()) => {
      await revokeParticipant(rideRoomName(rideId), identity, revokedAt);
    },
    revokeProximityParticipant: async (riderA, riderB, identity, revokedAt = Date.now()) => {
      await revokeParticipant(proximityRoomName(riderA, riderB), identity, revokedAt);
    },
  };
}

function isNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, status } = error as { code?: unknown; status?: unknown };
  return code === 'not_found' || status === 404;
}

export function getLiveKitCredentialsFromEnv(env: NodeJS.ProcessEnv = process.env): LiveKitCredentials | null {
  const apiKey = env.LIVEKIT_API_KEY;
  const apiSecret = env.LIVEKIT_API_SECRET;
  const url = env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !url) return null;
  return { apiKey, apiSecret, url };
}

/** Private ride groups (Section 5) each get their own room, one per ride. */
export function rideRoomName(rideId: string): string {
  return `ride:${rideId}`;
}

/**
 * A public proximity conversation is isolated to exactly two authorised
 * riders. The opaque digest avoids exposing either rider ID through the
 * LiveKit room name while the canonical ordering gives both clients the
 * same room. This makes LiveKit's room boundary the privacy boundary: a
 * modified client cannot subscribe to a third rider because that rider is
 * never in this room.
 */
export function proximityRoomName(riderA: string, riderB: string): string {
  const pair = [riderA, riderB].sort().join('\u0000');
  return `proximity:${createHash('sha256').update(pair).digest('hex').slice(0, 32)}`;
}

export interface VoiceToken {
  token: string;
  url: string;
}

export async function mintVoiceToken(
  credentials: LiveKitCredentials,
  identity: string,
  roomName: string,
  ttl: number
): Promise<VoiceToken> {
  // Both product routes renew 60-second authorization. Never allow a
  // forgotten or falsy TTL to fall back to the SDK's six-hour token.
  if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > VOICE_TOKEN_MAX_TTL_SECONDS) {
    throw new Error(`Voice token TTL must be between 1 and ${VOICE_TOKEN_MAX_TTL_SECONDS} seconds`);
  }
  const accessToken = new AccessToken(credentials.apiKey, credentials.apiSecret, {
    identity,
    ttl,
  });
  accessToken.addGrant({
    room: roomName,
    roomJoin: true,
    canPublish: true,
    canPublishSources: [TrackSource.MICROPHONE],
    canPublishData: false,
    canSubscribe: true,
  });
  const token = await accessToken.toJwt();
  return { token, url: credentials.url };
}
