import type { PasskeyCredential, PasskeyOptions } from '../auth/nativeRiderPasskeys';
import { DECISION_ID, parseDecisionNotices, type DecisionNotice } from './decisionNotices.ts';
import { APPEAL_STATEMENT_LIMIT, type AppealResult, suspensionAppealFromResponse } from './suspensionAppeal.ts';
import type {
  BillingPlatform,
  BillingStatus,
  RegroupPoint,
  SharedRideRoute,
  DirectMessage,
  Difficulty,
  FriendActivity,
  FriendRequest,
  FriendSummary,
  HazardReport,
  HazardType,
  Hideout,
  ProfileUpdate,
  RiderProfile,
  RideHistoryEntry,
  RoadType,
  ScenicRoute,
  SocialEventPage,
  VehicleCategory,
} from '@rider-comms/shared';
import type { NativeMapsProvider } from './mapkitPlaces';
import type { InAppNavigationRoute, RouteCoordinate } from './directions';

export type ScenicRouteInput = Omit<ScenicRoute, 'id' | 'createdBy' | 'createdAt'>;
export interface ScenicRouteFilters { vehicleCategory?: VehicleCategory; roadType?: RoadType; maxDifficulty?: Difficulty }

// Older servers may omit the per-platform verifier status. That is not
// proof that this device's store can verify a new purchase.
export type NativeBillingStatus = BillingStatus & {
  purchasesEnabledByPlatform?: Partial<Record<BillingPlatform, boolean>>;
};

export interface MemberInboxItem {
  id: string;
  title: string;
  body: string;
  kind: 'update' | 'offer';
  startsAt: number;
  endsAt: number;
  readAt: number | null;
}

export interface MemberInboxSnapshot {
  items: MemberInboxItem[];
  offersEnabled: boolean;
}

export type PrivateSupportCaseSummary = { reference: string; updatedAt: number };
export type PrivateSupportCase = {
  case: { reference: string; availableSince: number; messageContentAvailable: boolean; followUpAvailable: boolean };
  messages: Array<{ publishedAt: number; message: string }>;
};
const SUPPORT_CASE_REFERENCE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type VerifyPurchaseRequest =
  | { platform: 'apple'; transactionId: string }
  | { platform: 'google'; purchaseToken: string; productId: string };
/** The notice staff scheduled in the Staff Hub (GET /announcements/current). */
export interface Announcement { id: string; title: string; body: string; tone: 'info' | 'warning'; endsAt: number }
export interface GuestSession { riderId: string; token: string }
export interface LoginSession extends GuestSession { emailVerified: boolean; termsAccepted?: boolean }
export interface SignUpSession extends LoginSession { emailVerificationSent: boolean }
export interface AccountSessionSummary { id: string; deviceName: string; createdAt: string; lastSeenAt: string; expiresAt: string; current: boolean }
export interface CreateRideResponse { rideId: string; code: string; expiresAt: number; createdBy: string; memberIds: string[] }
export interface JoinRideResponse { rideId: string }
export interface RideResponse { rideId: string; createdBy: string; createdAt: number; memberIds: string[]; shareRideLocation: boolean; code: string | null; regroup?: RegroupPoint | null; sharedRoute?: SharedRideRoute | null }
export interface RideMemberLocation { riderId: string; lat: number; lon: number; updatedAt: number; batteryLow?: boolean }
export interface PresenceResponse { inZoneWith: string[]; transitions: Array<{ a: string; b: string; type: 'entered' | 'left' }>; radiusMiles: number }
export interface PlaceSummary { id: string; name: string; address: string; lat: number; lon: number; appleIdentifier?: string; phone?: string; website?: string }
/** A place along the route; travelSeconds is the time via it to the end. */
export interface PlaceAlongRoute extends PlaceSummary { travelSeconds?: number }

export interface PlaceSuggestionSummary {
  id: string;
  name: string;
  address: string;
  distanceMeters?: number;
  mapCoordinate?: RouteCoordinate;
}
export interface VoiceTokenResponse { token: string; url: string }
export interface ProximityVoiceConnection extends VoiceTokenResponse { peerId: string }
/** `paused` is set while staff have paused Nearby Voice; connections is then empty. */
export interface ProximityVoiceResponse { connections: ProximityVoiceConnection[]; refreshAfterMs: number; authorizationLeaseMs: number; paused?: boolean }
export interface BlockedRider { riderId: string; displayName: string; handle: string; blockedAt: number }
export interface PublicRiderProfile {
  riderId: string;
  displayName: string;
  handle: string;
  avatarId: string;
  /** Empty when the rider hasn't written one. Older servers leave it out. */
  bio?: string;
  instagramUsername: string;
  tiktokUsername: string;
}
export interface ConversationSummary {
  friend: FriendSummary;
  lastMessage: DirectMessage;
  unreadCount: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body: unknown) { super(`API error ${status}: ${JSON.stringify(body)}`); this.status = status; this.body = body; }
}
export class RiderCommsClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly token?: string;
  private readonly onUnauthorized?: () => void;
  private readonly placesProvider?: NativeMapsProvider;
  /**
   * onUnauthorized runs when the server rejects this client's session (401),
   * so a session revoked on another device, by a password reset or by account
   * deletion signs the app out, as the web app does. A wrong password at
   * reauthenticate is also a 401, but the session is still valid.
   */
  constructor(baseUrl: string, fetchImpl: typeof fetch = fetch, token?: string, onUnauthorized?: () => void, placesProvider?: NativeMapsProvider) {
    this.baseUrl = baseUrl.replace(/\/$/, ''); this.fetchImpl = fetchImpl; this.token = token; this.onUnauthorized = onUnauthorized; this.placesProvider = placesProvider;
  }
  private async request<T>(method: string, path: string, body?: unknown, timeoutMs = 10_000, signal?: AbortSignal, appealAuthorization?: string): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (appealAuthorization) headers.Authorization = appealAuthorization;
    else if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    try {
      const res = await this.fetchImpl(`${this.baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, redirect: 'error', credentials: 'omit', cache: 'no-store' });
      if (res.status === 204 && res.ok) return undefined as T;
      const contentType = res.headers?.get?.('content-type') ?? '';
      const json = contentType.includes('application/json') || !res.headers ? await res.json() : { error: await res.text() };
      if (!res.ok) {
        if (path.startsWith('/account/decisions')) {
          if (res.status === 401 && this.token) this.onUnauthorized?.();
          throw new ApiError(res.status, null);
        }
        if (appealAuthorization) throw new ApiError(res.status, null);
        if ((path === '/auth/login' || path === '/auth/apple/complete') && res.status === 403
            && (json as { error?: unknown } | null)?.error === 'account_suspended') {
          const appeal = suspensionAppealFromResponse(res.status, json, this.submitScopedAppeal.bind(this));
          throw appeal ?? new ApiError(res.status, { error: 'account_suspended' });
        }
        const wrongPassword = (json as { error?: unknown } | null)?.error === 'invalid_credentials';
        if (res.status === 401 && this.token && !wrongPassword) this.onUnauthorized?.();
        throw new ApiError(res.status, json);
      }
      return json as T;
    } finally { clearTimeout(timeout); signal?.removeEventListener('abort', abort); }
  }
  private async submitScopedAppeal(path: string, authorization: string, statement: string, signal: AbortSignal): Promise<AppealResult> {
    return this.sendAppeal(path, statement, signal, authorization);
  }
  private async sendAppeal(path: string, statement: string, signal: AbortSignal, authorization?: string): Promise<AppealResult> {
    try {
      const result = await this.request<{ ok?: unknown }>('POST', path, { statement }, 10_000, signal, authorization);
      return result?.ok === true ? 'submitted' : 'unavailable';
    } catch (error) {
      if (!(error instanceof ApiError)) return 'unavailable';
      if (error.status === 409) return 'already_submitted';
      if (error.status === 404 || error.status === 410) return 'expired';
      if (error.status === 400) return 'invalid_statement';
      return error.status === 429 ? 'rate_limited' : 'unavailable';
    }
  }
  signUp(username: string, email: string, password: string, deviceName = 'Rider Comms mobile'): Promise<SignUpSession> { return this.request('POST', '/auth/signup', { username, email, password, deviceName, acceptTerms: true }); }
  logIn(username: string, password: string, deviceName = 'Rider Comms mobile'): Promise<LoginSession> { return this.request('POST', '/auth/login', { username, password, deviceName }); }
  passkeyAvailability(signal: AbortSignal): Promise<{ enabled: boolean }> {
    return this.request('GET', '/auth/passkeys/availability', undefined, 10_000, signal);
  }
  beginPasskeySignIn(signal: AbortSignal): Promise<{ options: PasskeyOptions }> {
    return this.request('POST', '/auth/passkeys/sign-in/challenge', {}, 10_000, signal);
  }
  completePasskeySignIn(challenge: string, credential: PasskeyCredential, signal: AbortSignal): Promise<LoginSession> {
    return this.request('POST', '/auth/passkeys/sign-in/complete', { challenge, credential }, 10_000, signal);
  }
  listPasskeys(signal: AbortSignal): Promise<{ passkeys: Array<{ id: string; createdAt: string; lastUsedAt: string | null }> }> {
    return this.request('GET', '/auth/passkeys', undefined, 10_000, signal);
  }
  beginPasskeyEnrollment(signal: AbortSignal): Promise<{ options: PasskeyOptions }> {
    return this.request('POST', '/auth/passkeys/enrol/challenge', {}, 10_000, signal);
  }
  completePasskeyEnrollment(credential: PasskeyCredential, signal: AbortSignal): Promise<{ registered: true }> {
    return this.request('POST', '/auth/passkeys/enrol/complete', { credential }, 10_000, signal);
  }
  removePasskey(id: string, signal: AbortSignal): Promise<{ removed: true }> {
    return this.request('POST', '/auth/passkeys/remove', { id }, 10_000, signal);
  }
  appleAvailability(): Promise<{ enabled: boolean }> { return this.request('GET', '/auth/apple/availability'); }
  issueAppleChallenge(purpose: 'login' | 'signup', signal: AbortSignal): Promise<{ challengeId: string; nonce: string }> {
    return this.request('POST', '/auth/apple/challenge', { purpose }, 10_000, signal);
  }
  completeAppleSignIn(
    proof: { purpose: 'login' | 'signup'; challengeId: string; identityToken: string; authorizationCode: string },
    signup: { username: string; acceptTerms: true; ageConfirmed: true } | null,
    signal: AbortSignal,
  ): Promise<LoginSession> {
    const { purpose, challengeId, identityToken, authorizationCode } = proof;
    return this.request('POST', '/auth/apple/complete', {
      purpose, challengeId, identityToken, authorizationCode,
      ...(purpose === 'signup' && signup ? { username: signup.username, acceptTerms: true, ageConfirmed: true } : {}),
      deviceName: 'Rider Comms mobile',
    }, 25_000, signal);
  }
  appleLinkStatus(signal: AbortSignal): Promise<{ status: 'ready' | 'connected' | 'unavailable' }> {
    return this.request('GET', '/auth/apple/link/status', undefined, 10_000, signal);
  }
  issueAppleLink(signal: AbortSignal): Promise<{ challengeId: string; nonce: string }> {
    return this.request('POST', '/auth/apple/link/challenge', {}, 10_000, signal);
  }
  completeAppleLink(
    { challengeId, identityToken, authorizationCode }: { challengeId: string; identityToken: string; authorizationCode: string }, signal: AbortSignal,
  ): Promise<{ connected: true }> {
    return this.request('POST', '/auth/apple/link/complete', { challengeId, identityToken, authorizationCode }, 25_000, signal);
  }
  issueAppleStepUp(signal: AbortSignal): Promise<{ challengeId: string; nonce: string }> {
    return this.request('POST', '/auth/apple/step-up/challenge', {}, 10_000, signal);
  }
  completeAppleStepUp(
    { challengeId, identityToken, authorizationCode }: { challengeId: string; identityToken: string; authorizationCode: string }, signal: AbortSignal,
  ): Promise<{ reauthenticated: true }> {
    return this.request('POST', '/auth/apple/step-up/complete', { challengeId, identityToken, authorizationCode }, 25_000, signal);
  }
  requestPasswordReset(email: string): Promise<{ accepted: true }> { return this.request('POST', '/auth/password-reset/request', { email }); }
  resetPassword(token: string, password: string): Promise<{ reset: true }> { return this.request('POST', '/auth/password-reset/confirm', { token, password }); }
  resendVerification(): Promise<{ sent: boolean }> { return this.request('POST', '/auth/resend-verification', {}); }
  logOut(): Promise<void> { return this.request('POST', '/auth/logout', {}); }
  getMe(): Promise<{ riderId: string; username: string | null; emailVerified: boolean; termsAccepted?: boolean; termsVersion?: string; confirmationMethod?: 'apple' | 'password' | null }> { return this.request('GET', '/auth/me'); }
  getStaffAccess(): Promise<{ riderId: string; role: string; permissions: string[] }> { return this.request('GET', '/admin/me'); }
  acceptTerms(version: string): Promise<{ accepted: true }> { return this.request('POST', '/auth/accept-terms', { version }); }
  getSessions(): Promise<{ sessions: AccountSessionSummary[] }> { return this.request('GET', '/auth/sessions'); }
  revokeSession(id: string): Promise<void> { return this.request('DELETE', `/auth/sessions/${encodeURIComponent(id)}`); }
  reauthenticate(password: string, signal?: AbortSignal): Promise<{ reauthenticated: true; validForMs: number }> { return this.request('POST', '/auth/reauthenticate', { password }, 10_000, signal); }
  exportAccountData(): Promise<Record<string, unknown>> { return this.request('GET', '/auth/export'); }
  deleteAccount(): Promise<Record<string, never>> { return this.request('DELETE', '/auth/me'); }
  getBilling(): Promise<NativeBillingStatus> { return this.request('GET', '/billing'); }
  /** The store can be slow to answer the server, so this waits longer. */
  verifyPurchase(request: VerifyPurchaseRequest): Promise<NativeBillingStatus> { return this.request('POST', '/billing/verify', request, 20_000); }
  syncRecentRides(entries: readonly RideHistoryEntry[], signal?: AbortSignal): Promise<unknown> {
    return this.request('POST', '/auth/recent-rides/sync', { entries }, 10_000, signal);
  }
  getRideHostAllowance(signal?: AbortSignal): Promise<unknown> {
    return this.request('GET', '/rides/hosting-allowance', undefined, 6_000, signal);
  }
  createRide(): Promise<CreateRideResponse> { return this.request('POST', '/rides', {}); }
  joinRide(code: string): Promise<JoinRideResponse> { return this.request('POST', '/rides/join', { code }); }
  getRide(id: string): Promise<RideResponse> { return this.request('GET', `/rides/${encodeURIComponent(id)}`); }
  getCurrentRide(): Promise<{ ride: RideResponse | null }> { return this.request('GET', '/rides/current'); }
  getCurrentAnnouncement(): Promise<{ announcement: Announcement | null }> { return this.request('GET', '/announcements/current'); }
  leaveRide(id: string): Promise<Record<string, never>> { return this.request('POST', `/rides/${encodeURIComponent(id)}/leave`, {}); }
  endRide(id: string): Promise<Record<string, never>> { return this.request('DELETE', `/rides/${encodeURIComponent(id)}`); }
  removeRideMember(id: string, memberId: string): Promise<RideResponse> { return this.request('DELETE', `/rides/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`); }
  setSharedRideRoute(id: string, route: Omit<SharedRideRoute, 'setAt'> | null): Promise<{ sharedRoute: SharedRideRoute | null }> {
    const path = `/rides/${encodeURIComponent(id)}/route`;
    return route ? this.request('PUT', path, route) : this.request('DELETE', path);
  }
  setRideRegroup(id: string, point: { lat: number; lon: number; label: string }): Promise<{ regroup: RegroupPoint }> { return this.request('PUT', `/rides/${encodeURIComponent(id)}/regroup`, point); }
  clearRideRegroup(id: string): Promise<{ regroup: null }> { return this.request('DELETE', `/rides/${encodeURIComponent(id)}/regroup`); }
  setRideLocationSharing(id: string, enabled: boolean): Promise<{ enabled: boolean }> { return this.request('PUT', `/rides/${encodeURIComponent(id)}/location-sharing`, { enabled }); }
  updateRideLocation(id: string, lat: number, lon: number, batteryLow = false): Promise<{ locations: RideMemberLocation[] }> { return this.request('POST', `/rides/${encodeURIComponent(id)}/location`, { lat, lon, batteryLow }); }
  getRideLocations(id: string): Promise<{ locations: RideMemberLocation[] }> { return this.request('GET', `/rides/${encodeURIComponent(id)}/locations`); }
  updatePresence(lat: number, lon: number, accuracyMeters: number, recordedAt: number, now = Date.now()): Promise<PresenceResponse> {
    // fixAgeMs is measured on this device's clock, so the server's freshness
    // check doesn't depend on the phone and server clocks agreeing.
    const fixAgeMs = Math.max(0, now - recordedAt);
    return this.request('POST', '/presence', { lat, lon, accuracyMeters, recordedAt, fixAgeMs });
  }
  leavePresence(): Promise<Record<string, never>> { return this.request('DELETE', '/presence'); }
  getDrivingRoute(
    origin: RouteCoordinate,
    destination: RouteCoordinate,
    avoid: { highways: boolean; tolls: boolean; ferries?: boolean } = { highways: false, tolls: false, ferries: false },
    via?: RouteCoordinate | null,
    /** The ordered stops on a curated route. An ad-hoc `via` stays first. */
    waypoints?: readonly RouteCoordinate[],
  ): Promise<InAppNavigationRoute> {
    if (this.placesProvider) return this.placesProvider.getDrivingRoute(origin, destination, avoid, via, waypoints);
    return this.request('POST', '/directions', {
      origin: { lat: origin.lat, lon: origin.lon },
      destination: { lat: destination.lat, lon: destination.lon },
      avoid: { highways: avoid.highways, tolls: avoid.tolls, ferries: avoid.ferries === true },
      ...(waypoints?.length ? { waypoints: [...(via ? [via] : []), ...waypoints].map((point) => ({ lat: point.lat, lon: point.lon })) } : via ? { via: { lat: via.lat, lon: via.lon } } : {}),
    }, 12_000);
  }
  /** Cycling must never fall back to the driving endpoint. */
  async getCyclingRoute(
    origin: RouteCoordinate,
    destination: RouteCoordinate,
    via?: RouteCoordinate | null,
    waypoints?: readonly RouteCoordinate[],
  ): Promise<InAppNavigationRoute> {
    if (!this.placesProvider) throw new ApiError(503, { error: 'apple_cycling_unavailable' });
    return this.placesProvider.getCyclingRoute(origin, destination, via, waypoints);
  }
  /** Petrol (or a café) along the rest of the route, with the time via each. */
  searchAlongRoute(query: string, path: readonly RouteCoordinate[]): Promise<{ places: PlaceAlongRoute[] }> {
    if (this.placesProvider) return this.placesProvider.searchAlongRoute(query, path);
    return this.request('POST', '/places/along-route', { query, path: path.map((point) => ({ lat: point.lat, lon: point.lon })) });
  }
  /** Places by name, biased towards the rider (for kinds Google has no type for). */
  searchPlaces(query: string, near: RouteCoordinate): Promise<{ places: PlaceSummary[] }> {
    if (this.placesProvider) return this.placesProvider.searchPlaces(query, near);
    return this.request('POST', '/places/search', { query, near: { lat: near.lat, lon: near.lon } });
  }
  /** Whether this rider may use Rider Social; rejects (403) when not. */
  getSocialBootstrap(): Promise<{ entitlement: string }> {
    return this.request('GET', '/social/bootstrap');
  }
  searchNearbyPlaces(includedTypes: readonly string[], near: RouteCoordinate): Promise<{ places: PlaceSummary[] }> {
    if (this.placesProvider) return this.placesProvider.searchNearbyPlaces(includedTypes, near);
    return this.request('POST', '/places/nearby', { includedTypes, near: { lat: near.lat, lon: near.lon } });
  }
  /** Search as you type: suggestions within one search session. */
  suggestPlaces(input: string, near: RouteCoordinate | null, sessionToken: string): Promise<{ suggestions: PlaceSuggestionSummary[]; unconfirmed?: PlaceSuggestionSummary[] }> {
    if (this.placesProvider) return this.placesProvider.suggestPlaces(input, near, sessionToken);
    if (!near) return Promise.resolve({ suggestions: [] });
    return this.request('POST', '/places/autocomplete', { input, near: { lat: near.lat, lon: near.lon }, sessionToken });
  }
  /** The place a rider picked from suggestions; this ends the session. */
  placeDetails(placeId: string, sessionToken: string): Promise<{ place: PlaceSummary }> {
    if (this.placesProvider) return this.placesProvider.placeDetails(placeId, sessionToken);
    return this.request('POST', '/places/details', { placeId, sessionToken });
  }
  getRideVoiceToken(rideId: string): Promise<VoiceTokenResponse> { return this.request('POST', '/voice/token', { target: 'ride', rideId }); }
  getChannelVoiceToken(): Promise<ProximityVoiceResponse> { return this.request('POST', '/voice/token', { target: 'channel' }); }
  getProfile(id: string): Promise<RiderProfile> { return this.request('GET', `/riders/${encodeURIComponent(id)}/profile`); }
  getPublicProfile(id: string): Promise<PublicRiderProfile> { return this.request('GET', `/profiles/${encodeURIComponent(id)}`); }
  getPublicProfiles(riderIds: readonly string[]): Promise<Record<string, PublicRiderProfile>> {
    return this.request<{ profiles: Record<string, PublicRiderProfile> }>('POST', '/profiles/batch', { riderIds })
      .then((response) => response.profiles);
  }
  updateProfile(id: string, update: ProfileUpdate): Promise<RiderProfile> { return this.request('PUT', `/riders/${encodeURIComponent(id)}/profile`, update); }
  sendFriendRequest(toRiderId: string): Promise<FriendRequest> { return this.request('POST', '/friends/requests', { toRiderId }); }
  getFriendRequests(id: string, options: { before?: string; limit?: number } = {}): Promise<{ incoming: FriendRequest[]; outgoing: FriendRequest[]; profiles: Record<string, FriendSummary>; nextCursor: string | null }> {
    const query = new URLSearchParams({ limit: String(options.limit ?? 100) });
    if (options.before) query.set('before', options.before);
    return this.request('GET', `/riders/${encodeURIComponent(id)}/friend-requests?${query}`);
  }
  acceptFriendRequest(id: string): Promise<{ friend: FriendSummary }> { return this.request('POST', `/friends/requests/${encodeURIComponent(id)}/accept`, {}); }
  declineFriendRequest(id: string): Promise<Record<string, never>> { return this.request('POST', `/friends/requests/${encodeURIComponent(id)}/decline`, {}); }
  cancelFriendRequest(id: string): Promise<Record<string, never>> { return this.request('DELETE', `/friends/requests/${encodeURIComponent(id)}`); }
  getFriends(id: string, options: { before?: string; limit?: number } = {}): Promise<{ friends: FriendSummary[]; nextCursor: string | null }> {
    const query = new URLSearchParams({ limit: String(options.limit ?? 100) });
    if (options.before) query.set('before', options.before);
    return this.request('GET', `/riders/${encodeURIComponent(id)}/friends?${query}`);
  }
  removeFriend(id: string, friendId: string): Promise<Record<string, never>> { return this.request('DELETE', `/riders/${encodeURIComponent(id)}/friends/${encodeURIComponent(friendId)}`); }
  getFriendActivity(): Promise<{ activity: FriendActivity[] }> { return this.request('GET', '/friends/activity'); }
  /** clientMessageId is this app's own id for the message: sending it again
   * after a lost reply returns the copy the server already saved. */
  sendMessage(toRiderId: string, text: string, clientMessageId?: string): Promise<DirectMessage> {
    return this.request('POST', '/messages', clientMessageId === undefined ? { toRiderId, text } : { toRiderId, text, clientMessageId });
  }
  getMessages(withRiderId: string, options: { before?: string; limit?: number } = {}): Promise<{ messages: DirectMessage[]; nextCursor: string | null; peerReadThroughMessageId: string | null }> {
    const query = new URLSearchParams({ withRiderId });
    if (options.before) query.set('before', options.before);
    if (options.limit !== undefined) query.set('limit', String(options.limit));
    return this.request('GET', `/messages?${query.toString()}`);
  }
  getConversations(options: { before?: string; limit?: number } = {}): Promise<{ conversations: ConversationSummary[]; nextCursor: string | null }> {
    const query = new URLSearchParams({ limit: String(options.limit ?? 50) });
    if (options.before) query.set('before', options.before);
    return this.request('GET', `/conversations?${query.toString()}`);
  }
  getUnreadMessageCount(): Promise<{ unreadCount: number }> { return this.request('GET', '/messages/unread-count'); }
  sendTyping(toRiderId: string): Promise<Record<string, never>> { return this.request('POST', '/messages/typing', { toRiderId }); }
  deleteMessage(messageId: string): Promise<Record<string, never>> { return this.request('DELETE', `/messages/${encodeURIComponent(messageId)}`); }
  markMessagesRead(withRiderId: string): Promise<{ readThroughSeq: number }> { return this.request('POST', '/messages/read', { withRiderId }); }
  getSocialEvents(options: { after?: string; limit?: number; waitMs?: number } = {}): Promise<SocialEventPage> {
    const waitMs = options.waitMs ?? 25_000;
    const query = new URLSearchParams({ limit: String(options.limit ?? 100), waitMs: String(waitMs) });
    if (options.after) query.set('after', options.after);
    return this.request('GET', `/social/events?${query.toString()}`, undefined, Math.max(10_000, waitMs + 5_000));
  }
  getBlockedRiders(): Promise<{ blocked: BlockedRider[] }> { return this.request('GET', '/blocks'); }
  async getDecisionNotices(signal: AbortSignal): Promise<DecisionNotice[] | null> {
    try {
      return parseDecisionNotices(await this.request('GET', '/account/decisions', undefined, 10_000, signal));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }
  async markDecisionRead(id: string, signal: AbortSignal): Promise<void> {
    if (!DECISION_ID.test(id)) throw new Error('Invalid decision identifier');
    const result = await this.request<{ ok?: unknown }>('POST', `/account/decisions/${id}/read`, undefined, 10_000, signal);
    if (result?.ok !== true) throw new Error('Decision read not confirmed');
  }
  async submitDecisionAppeal(id: string, statement: string, signal: AbortSignal): Promise<AppealResult> {
    if (!DECISION_ID.test(id)) return 'unavailable';
    const trimmed = statement.trim();
    if (!trimmed || trimmed.length > APPEAL_STATEMENT_LIMIT) return 'invalid_statement';
    return this.sendAppeal(`/account/decisions/${id}/appeal`, trimmed, signal);
  }
  getMemberInbox(signal?: AbortSignal): Promise<MemberInboxSnapshot> { return this.request('GET', '/inbox', undefined, 10_000, signal); }
  async getPrivateSupportCases(signal: AbortSignal): Promise<PrivateSupportCaseSummary[]> {
    try {
      const result = await this.request<{ items: PrivateSupportCaseSummary[] }>('GET', '/account/support/cases', undefined, 10_000, signal);
      return result.items.filter(({ reference, updatedAt }) => SUPPORT_CASE_REFERENCE.test(reference) && Number.isSafeInteger(updatedAt));
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return [];
      throw error;
    }
  }

  getPrivateSupportCase(reference: string, signal: AbortSignal): Promise<PrivateSupportCase> {
    if (!SUPPORT_CASE_REFERENCE.test(reference)) throw new Error('Invalid support case reference');
    return this.request('GET', '/account/support/cases/' + reference, undefined, 10_000, signal);
  }

  submitPrivateSupportFollowUp(reference: string, submissionId: string, message: string, signal: AbortSignal):
    Promise<{ state: 'submitted' | 'already_submitted' }> {
    if (!SUPPORT_CASE_REFERENCE.test(reference) || !SUPPORT_CASE_REFERENCE.test(submissionId) ||
        !message.trim() || message.length > 1600) throw new Error('Invalid support follow-up');
    return this.request('POST', '/account/support/cases/' + reference + '/follow-up',
      { submissionId, message }, 10_000, signal);
  }

  setMemberInboxOffers(offersEnabled: boolean): Promise<{ offersEnabled: boolean }> {
    return this.request('PATCH', '/inbox/preferences', { offersEnabled });
  }
  markMemberInboxRead(id: string, signal?: AbortSignal): Promise<{ readAt: number }> {
    return this.request('POST', `/inbox/${encodeURIComponent(id)}/read`, undefined, 10_000, signal);
  }

  /** Push notifications on this phone (backend/src/routes/push.ts). */
  registerPushToken(token: string): Promise<Record<string, never>> { return this.request('PUT', '/push/subscriptions', { kind: 'expo', token }); }
  unregisterPushToken(token: string): Promise<Record<string, never>> { return this.request('DELETE', '/push/subscriptions', { address: token }); }
  blockRider(riderId: string): Promise<Record<string, never>> { return this.request('POST', '/blocks', { riderId }); }
  unblockRider(riderId: string): Promise<Record<string, never>> { return this.request('DELETE', `/blocks/${encodeURIComponent(riderId)}`); }
  reportRider(riderId: string, reason: 'harassment' | 'unsafe' | 'spam' | 'sexual' | 'other', details = ''): Promise<{ received: true }> { return this.request('POST', '/reports', { riderId, reason, details }); }
  createHideout(name: string, lat: number, lon: number, participantIds: string[]): Promise<Hideout> { return this.request('POST', '/hideouts', { name, lat, lon, participantIds }); }
  getHideouts(id: string): Promise<{ hideouts: Hideout[] }> { return this.request('GET', `/riders/${encodeURIComponent(id)}/hideouts`); }
  deleteHideout(id: string): Promise<Record<string, never>> { return this.request('DELETE', `/hideouts/${encodeURIComponent(id)}`); }
  createHazard(type: HazardType, lat: number, lon: number): Promise<HazardReport> { return this.request('POST', '/hazards', { type, lat, lon }); }
  getNearbyHazards(lat: number, lon: number): Promise<{ hazards: HazardReport[] }> { return this.request('GET', `/hazards/nearby?lat=${lat}&lon=${lon}`); }
  /** Reports along a whole route (at most 400 points), for the route preview. */
  getHazardsAlongRoute(path: readonly RouteCoordinate[]): Promise<{ hazards: HazardReport[] }> {
    return this.request('POST', '/hazards/along-route', { path: path.map((point) => ({ lat: point.lat, lon: point.lon })) });
  }
  confirmHazard(id: string): Promise<Record<string, never>> { return this.request('POST', `/hazards/${encodeURIComponent(id)}/confirm`, {}); }
  denyHazard(id: string): Promise<Record<string, never>> { return this.request('POST', `/hazards/${encodeURIComponent(id)}/deny`, {}); }
  deleteHazard(id: string): Promise<Record<string, never>> { return this.request('DELETE', `/hazards/${encodeURIComponent(id)}`); }
  createScenicRoute(input: ScenicRouteInput): Promise<ScenicRoute> { return this.request('POST', '/scenic-routes', input); }
  listScenicRoutes(filters: ScenicRouteFilters = {}): Promise<{ routes: ScenicRoute[] }> {
    const params = new URLSearchParams();
    if (filters.vehicleCategory) params.set('vehicleCategory', filters.vehicleCategory);
    if (filters.roadType) params.set('roadType', filters.roadType);
    if (filters.maxDifficulty) params.set('maxDifficulty', filters.maxDifficulty);
    const query = params.toString();
    return this.request('GET', `/scenic-routes${query ? `?${query}` : ''}`);
  }
  getScenicRoute(id: string): Promise<ScenicRoute> { return this.request('GET', `/scenic-routes/${encodeURIComponent(id)}`); }
  deleteScenicRoute(id: string): Promise<Record<string, never>> { return this.request('DELETE', `/scenic-routes/${encodeURIComponent(id)}`); }
}
