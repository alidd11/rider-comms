import { staffMfa } from '../staffMfa.ts';
import type { RegroupPoint } from '@rider-comms/shared';
import type http from 'node:http';
import { bearerToken, sendJson } from '../serverHttp.ts';
import type { AccountDeletionStore } from '../accountDeletionStore.ts';
import type { AuthStore } from '../authStore.ts';
import type { BillingStore } from '../billingStore.ts';
import type { DirectionsProvider } from '../directionsCache.ts';
import type { FriendStore } from '../friendStore.ts';
import type { HazardStore } from '../hazardStore.ts';
import type { HideoutStore } from '../hideoutStore.ts';
import { VOICE_TOKEN_MAX_TTL_SECONDS, type LiveKitCredentials } from '../liveKitToken.ts';
import type { MessageStore } from '../messageStore.ts';
import type { ModerationStore } from '../moderationStore.ts';
import type { AdminStatsStore } from '../adminStatsStore.ts';
import type { RequestMetrics } from '../requestMetrics.ts';
import type { PlaceAlongRoute, PlaceAlongRouteRequest, PlaceAutocompleteRequest, PlaceSearchRequest, PlaceSuggestion, PlaceSummary } from '../placesProvider.ts';
import type { PresenceStore } from '../presenceStore.ts';
import type { ProfileStore } from '../profileStore.ts';
import type { PushNotifier } from '../pushNotifier.ts';
import type { PushStore } from '../pushStore.ts';
import type { RateLimitStore } from '../rateLimitStore.ts';
import type { RideMemberLocation, RideStore } from '../rideStore.ts';
import type { ScenicRouteStore } from '../scenicRouteStore.ts';
import type { SocialActivityStore } from '../socialActivityStore.ts';
import type { SocialEventStore } from '../socialEventStore.ts';
import type { SocialRateLimitStore } from '../socialRateLimitStore.ts';
import type { SocialMediaService } from '../socialMediaService.ts';
import type { SocialPostStore } from '../socialPostStore.ts';

/**
 * Route modules share this context. Each handler returns NOT_HANDLED when no
 * route in its group matched; any other return value (including the
 * `undefined` of a bare `return;` after a rate-limit response was sent)
 * means the request was answered. createApp (server.ts) calls the groups in
 * a fixed order, which matters where an exact path must win over a
 * parameterised one (e.g. /rides/current before /rides/:id).
 */
export const NOT_HANDLED = Symbol('not_handled');

export interface VoiceMemberships {
  rideIds: string[];
  pairedRiderIds: string[];
}

/** The voice rooms a rider may be connected to: every ride they belong to
 * and every Nearby pair. Read before deleting their rows. */
export async function voiceMembershipsOf(
  deps: Pick<RouteDeps, 'rideStore' | 'presenceStore'>,
  riderId: string,
): Promise<VoiceMemberships> {
  const [rideIds, pairedRiderIds] = await Promise.all([
    deps.rideStore.getRideIdsForMember(riderId),
    deps.presenceStore.getPairedRiderIds(riderId),
  ]);
  return { rideIds, pairedRiderIds };
}

/** Eject a rider from all of those rooms now. Token expiry alone doesn't
 * disconnect an existing LiveKit connection. */
export async function ejectFromVoice(
  deps: Pick<RouteDeps, 'revokeRideVoiceParticipants' | 'revokeProximityVoiceParticipants'>,
  riderId: string,
  memberships: VoiceMemberships,
): Promise<void> {
  await Promise.all([
    ...memberships.rideIds.map((rideId) => deps.revokeRideVoiceParticipants(rideId, [riderId])),
    ...memberships.pairedRiderIds.map((peerId) => deps.revokeProximityVoiceParticipants(riderId, peerId)),
  ]);
}

/** Counts a content-filter rejection for the staff dashboard. Never fails the request. */
export function countFilterRejection(stats: Pick<AdminStatsStore, 'increment'>): void {
  void stats.increment('filter_rejections').catch(() => { /* A missed dashboard count must never fail a request. */ });
}

/** Long-lived dependencies, built once per createApp call. */
export interface RouteDeps {
  supportReplyTestFetch?: typeof fetch;
  rideStore: RideStore;
  pushStore: PushStore;
  pushNotifier: Pick<PushNotifier, 'notify'> & Partial<Pick<PushNotifier, 'broadcast'>>;
  presenceStore: PresenceStore;
  profileStore: ProfileStore;
  friendStore: FriendStore;
  messageStore: MessageStore;
  hideoutStore: HideoutStore;
  authStore: AuthStore;
  moderationStore: ModerationStore;
  adminStatsStore: Pick<AdminStatsStore, 'overview' | 'searchRiders' | 'riderSummary' | 'increment' | 'recordMilestone'>;
  hazardStore: HazardStore;
  scenicRouteStore: ScenicRouteStore;
  billingStore: Pick<BillingStore, 'status' | 'verifyPurchase' | 'refresh'>;
  accountDeletionStore: Pick<AccountDeletionStore, 'deleteRider'>;
  rateLimitStore: Pick<RateLimitStore, 'consume'>;
  socialRateLimitStore: Pick<SocialRateLimitStore, 'consume'>;
  socialActivityStore: Pick<SocialActivityStore, 'touch' | 'getFriendActivity'>;
  socialEventStore: Pick<SocialEventStore, 'waitForEvents'> & Partial<Pick<SocialEventStore, 'close'>>;
  readinessCheck: () => Promise<void>;
  directionsProvider: DirectionsProvider;
  placesProvider: (request: PlaceSearchRequest) => Promise<PlaceSummary[]>;
  placesAlongRouteProvider: (request: PlaceAlongRouteRequest) => Promise<PlaceAlongRoute[]>;
  placeSuggestionsProvider: (request: PlaceAutocompleteRequest) => Promise<PlaceSuggestion[]>;
  placeDetailsProvider: (placeId: string, sessionToken: string) => Promise<PlaceSummary>;
  liveKitCredentials: LiveKitCredentials | null | undefined;
  revokeRideVoiceParticipants: (rideId: string, riderIds: Iterable<string>) => Promise<void>;
  revokeProximityVoiceParticipants: (riderA: string, riderB: string) => Promise<void>;
  visibleRideLocationsFor: (actorId: string, locations: RideMemberLocation[]) => Promise<RideMemberLocation[]>;
  socialPostStore: SocialPostStore;
  /** Null when Social media storage isn't configured: Social stays read-only. */
  socialMedia: SocialMediaService | null;
  /** Uploads and new posts; off unless SOCIAL_POSTING_ENABLED=true, even with storage. */
  socialPostingEnabled: boolean;
  requestMetrics: RequestMetrics;
}

/** Context for routes that run before authentication. */
export interface PublicRouteContext extends RouteDeps {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
  /** Client address, as resolved for rate limiting and logs. */
  address: string;
}

/** Context for routes that require a signed-in rider. */
export interface RouteContext extends PublicRouteContext {
  actorId: string;
  /** Non-empty path segments, e.g. ['rides', ':id', 'leave']. */
  s: string[];
}

export const HAZARD_TYPES = ['police', 'accident', 'road_closure', 'camera', 'hidden_police', 'police_checkpoint'] as const;
export const VEHICLE_CATEGORIES = ['motorcycle_small', 'motorcycle_large', 'scooter', 'car', 'van'] as const;
export const ROAD_TYPES = ['rural', 'mountain', 'coastal', 'urban', 'mixed'] as const;
export const DIFFICULTIES = ['easy', 'moderate', 'challenging'] as const;

// Ride rosters are capped at MAX_RIDE_MEMBERS (20, see rideStore.ts); a
// generous ceiling above that keeps this a defensive bound, not a real limit.
export const MAX_PROFILE_BATCH_SIZE = 50;
export const MAX_PRESENCE_ACCURACY_METERS = 100;
export const MAX_PRESENCE_FIX_AGE_MS = 30_000;
export const MAX_PRESENCE_FUTURE_SKEW_MS = 5_000;
export const PROXIMITY_VOICE_TOKEN_TTL_SECONDS = VOICE_TOKEN_MAX_TTL_SECONDS;
/** Nearby Voice calls a rider holds at once: both riders must select each
 * other among their closest eligible peers. Each call is its own pair room. */
export const MAX_NEARBY_VOICE_PEERS = 8;
export const PROXIMITY_VOICE_REFRESH_MS = 20_000;
// LiveKit token expiry only gates joining; it does not eject an already
// connected participant. Treat public proximity authorization as a renewable
// client lease so a stale pair cannot remain connected indefinitely if the
// backend/presence path stops confirming that they are still allowed together.
export const PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS = PROXIMITY_VOICE_TOKEN_TTL_SECONDS * 1000;

export function rideBody(ride: { id: string; createdBy: string; createdAt: number; memberIds: Set<string>; regroup?: RegroupPoint | null }) {
  return { rideId: ride.id, createdBy: ride.createdBy, createdAt: ride.createdAt, memberIds: [...ride.memberIds], regroup: ride.regroup ?? null };
}
export async function publicProfile(profileStore: ProfileStore, friendStore: FriendStore, actorId: string, targetId: string) {
  const profile = await profileStore.getOrCreate(targetId);
  const isFriend = actorId === targetId ? false : await friendStore.isFriendOf(actorId, targetId);
  const canSee = (visibility: 'public' | 'friends' | 'private') => visibility === 'public' || (visibility === 'friends' && isFriend) || actorId === targetId;
  return {
    riderId: profile.riderId,
    displayName: profile.displayName,
    handle: profile.handle,
    avatarId: profile.avatarId,
    bio: profile.bio,
    instagramUsername: canSee(profile.instagramVisibility) ? profile.instagramUsername : '',
    tiktokUsername: canSee(profile.tiktokVisibility) ? profile.tiktokUsername : '',
  };
}

/** Staff changes (decisions, suspensions, staff roles) need the password re-entered within this window. */
export const STAFF_REAUTH_WINDOW_MS = 15 * 60_000;

/** Refuses a staff change unless this session re-entered its password recently; true when refused. */
export async function refuseWithoutRecentReauth(ctx: Pick<RouteContext, 'req' | 'res' | 'authStore'>): Promise<boolean> {
  if (await ctx.authStore.recentlyReauthenticated(bearerToken(ctx.req), STAFF_REAUTH_WINDOW_MS)) return false;
  sendJson(ctx.res, 403, { error: 'reauth_required', windowMs: STAFF_REAUTH_WINDOW_MS });
  return true;
}

/** Staff who turned on two-step sign-in must pass a code on this session
 * before any staff request. True when the request was refused. */
export async function refuseWithoutStaffCode(ctx: Pick<RouteContext, 'req' | 'res' | 'actorId'>): Promise<boolean> {
  if (!(await staffMfa.sessionNeedsCode(ctx.actorId, bearerToken(ctx.req)))) return false;
  sendJson(ctx.res, 403, { error: 'mfa_required' });
  return true;
}
