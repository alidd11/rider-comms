/**
 * Shared Rider Comms account API client for the separately installed Social app.
 * No local user table, password cache, guest identity, token in URL, or token logging.
 */
export const RIDER_API_ORIGIN = 'https://backend-production-7fa0.up.railway.app';
export const SOCIAL_TERMS_URL = 'https://btslabs.co.uk/terms/';
export const SOCIAL_GUIDELINES_URL = 'https://btslabs.co.uk/guidelines/';
export const SOCIAL_PRIVACY_URL = 'https://btslabs.co.uk/privacy/';
export const SOCIAL_SUPPORT_URL = 'https://btslabs.co.uk/support/';
export const RESET_SENT_TEXT = "If that email has an account, we've sent a reset link.";

export interface AccountIdentity {
  riderId: string;
  username: string;
  emailVerified: boolean;
  termsAccepted: boolean;
  termsVersion: string;
}
export const SOCIAL_CAPABILITY_KEYS = ['mediaUpload', 'privatePosting', 'publicPosting',
  'liveStreaming', 'marketplaceCheckout', 'creatorPayouts'] as const;
export type SocialCapability = typeof SOCIAL_CAPABILITY_KEYS[number];
/** What the server lets this account do in Social. Invite-list ("pilot") and
 * open testing ("beta") are both entitlements; every capability is an explicit
 * server decision, never assumed by the app. */
export interface SocialPilotBootstrap {
  entitlement: 'pilot' | 'beta';
  policyVersion: 'social-pilot-v1' | 'social-open-beta-v1';
  capabilities: Record<SocialCapability, boolean>;
}
export function isSocialPilotBootstrap(value: unknown): value is SocialPilotBootstrap {
  if (!value || Array.isArray(value) || typeof value !== 'object') return false;
  const body = value as Record<string, unknown>;
  const pilot = body.entitlement === 'pilot' && body.policyVersion === 'social-pilot-v1';
  const beta = body.entitlement === 'beta' && body.policyVersion === 'social-open-beta-v1';
  if (!pilot && !beta) return false;
  const flags = body.capabilities;
  if (!flags || Array.isArray(flags) || typeof flags !== 'object') return false;
  const capabilities = flags as Record<string, unknown>;
  // A missing or non-boolean flag fails closed: the reply is rejected.
  return SOCIAL_CAPABILITY_KEYS.every(key => typeof capabilities[key] === 'boolean');
}
export const SOCIAL_UPLOAD_TIMEOUT_MS = 5 * 60_000;
export type SocialPostKind = 'photo' | 'reel';
export type SocialFeedScope = 'for-you' | 'following' | 'reels' | 'following-reels' | 'saved';
export const SOCIAL_REPORT_REASONS = ['harassment', 'unsafe', 'spam', 'sexual', 'other'] as const;
export type SocialReportReason = typeof SOCIAL_REPORT_REASONS[number];
export interface SocialUploadedMedia { id: string; kind: 'image' | 'video'; width: number; height: number; durationMs: number | null }
export interface SocialPostMedia extends SocialUploadedMedia { url: string; posterUrl: string | null }
export interface SocialPost {
  id: string; authorId: string; kind: SocialPostKind; caption: string; createdAt: number;
  media: SocialPostMedia[];
  /** Hidden after reports; only its author still sees it. */
  hidden: boolean;
  engagement?: { liked: boolean; saved: boolean; likes: number };
}
export interface SocialFeedPage {
  posts: SocialPost[];
  nextCursor: string | null;
  /** How many posts the rider has; only on the first page of one rider's posts. */
  total?: number;
}
export interface LoginReply {
  riderId: string;
  token: string;
  emailVerified: boolean;
  termsAccepted: boolean;
}
export interface TokenStorage {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}
export interface SharedFriend {
  riderId: string;
  handle: string;
  displayName: string;
  avatarId?: string;
}
export interface RiderProfile {
  riderId: string;
  displayName: string;
  handle: string;
  avatarId?: string;
  bio?: string;
}
/** The parts of the shared Rider Comms profile Social can edit. */
export type OwnProfileChanges = Partial<Pick<RiderProfile, 'displayName' | 'bio' | 'avatarId'>>;
export interface DirectMessage {
  id: string;
  fromRiderId: string;
  toRiderId: string;
  text: string;
  createdAt: number;
}
export interface MessageThreadPage {
  messages: DirectMessage[];
  nextCursor: string | null;
  peerReadThroughMessageId?: string | null;
}
export interface SharedConversation {
  friend: SharedFriend;
  lastMessage: DirectMessage;
  unreadCount: number;
}
export class AccountApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.name = 'AccountApiError';
    this.code = code;
    this.status = status;
  }
}
/** Browser CORS denials and offline transport errors are indistinguishable to fetch.
 * Never mislabel either as invalid credentials or expose low-level error strings.
 */
export class AccountConnectionError extends Error {
  constructor() {
    super('Rider Comms could not be reached');
    this.name = 'AccountConnectionError';
  }
}
export function accountErrorMessage(error: unknown): string {
  if (error instanceof AccountConnectionError)
    return 'Can’t connect right now. Check your connection and try again.';
  if (!(error instanceof AccountApiError)) return 'Something went wrong. Try again.';
  const messages: Record<string, string> = {
    invalid_credentials: 'Username or password is incorrect.',
    account_suspended: 'This account is suspended. Contact Rider Comms support.',
    username_taken: 'That username is already registered.',
    email_taken: 'That email is already registered.',
    invalid_username: 'Choose a different username.',
    invalid_email: 'Enter a valid email address.',
    weak_password: 'Choose a stronger password.',
    objectionable_username: 'That username is not allowed.',
    terms_not_accepted: 'Accept the Terms and Community Guidelines to continue.',
    invalid_terms_version: 'The Terms have changed. Review the latest version and try again.',
    terms_version_mismatch: 'The Terms have changed. Review the latest version and try again.',
    not_verified: 'Verify your email to message riders.',
    not_friends: 'You can only message your Rider Comms friends.',
    follow_target_unavailable: 'This rider isn’t available to follow.',
    blocked: 'You can’t message this rider.',
    objectionable_content: 'That message can’t be sent.',
    invalid_message: 'Enter a message between 1 and 1,000 characters.',
    full_account_required: 'Sign in with a Rider Comms account to use Social.',
    email_verification_required: 'Verify your email to post.',
    terms_acceptance_required: 'Accept the latest Terms to post.',
    invalid_media_type: 'That file type can’t be posted. Use a photo or a video.',
    invalid_media_size: 'That file is too big to post.',
    invalid_media: 'That file couldn’t be read. Try another photo or video.',
    media_too_long: 'Reels can be up to 60 seconds long.',
    media_busy: 'Lots of videos are being processed. Try again in a minute.',
    media_processing_failed: 'That video couldn’t be processed. Try again.',
    media_storage_unavailable: 'Posting isn’t working right now. Try again soon.',
    media_rejected: 'That photo or video can’t be posted. It looks like it breaks the community rules.',
    media_scan_unavailable: 'Posting isn’t working right now. Try again soon.',
    social_media_not_configured: 'Posting isn’t switched on yet.',
    invalid_media_for_post: 'A post is up to 6 photos, or one video as a Reel.',
    caption_too_long: 'That caption is too long.',
    rate_limited: 'You’ve posted a lot in a short time. Try again later.',
  };
  if (error.status === 429) return 'Too many attempts. Try again in a few minutes.';
  if (error.code === 'invalid_credentials') return messages.invalid_credentials;
  if (error.status === 401) return 'Your session has ended. Sign in again.';
  if (error.status === 403) return messages[error.code] ?? 'Verify your email to message riders.';
  return messages[error.code] ?? 'That didn’t work. Try again.';
}
type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
type RawIdentity = Partial<AccountIdentity> & { username?: unknown };
const isAccount = (raw: RawIdentity): raw is AccountIdentity =>
  typeof raw.riderId === 'string' && raw.riderId.length > 0 &&
  typeof raw.username === 'string' && raw.username.trim().length > 0 &&
  typeof raw.emailVerified === 'boolean' &&
  typeof raw.termsAccepted === 'boolean' &&
  typeof raw.termsVersion === 'string' && raw.termsVersion.length > 0;

export class RiderAccountClient {
  private token: string | null = null;
  private user: AccountIdentity | null = null;
  private onExpired: (() => void) | null = null;
  private readonly storage: TokenStorage;
  private readonly transport: Fetcher;
  private readonly origin: string;
  private readonly requestTimeoutMs: number;
  constructor(
    storage: TokenStorage,
    transport: Fetcher = (url, init) => fetch(url, init),
    origin: string = RIDER_API_ORIGIN,
    requestTimeoutMs = 12000,
  ) {
    this.storage = storage;
    this.transport = transport;
    this.origin = origin;
    // A stalled iOS PWA connection must never leave the login spinner forever.
    // Allow an injectable shorter deadline in unit tests, never unbounded waits.
    this.requestTimeoutMs = Number.isFinite(requestTimeoutMs)
      ? Math.min(60000, Math.max(10, requestTimeoutMs)) : 12000;
  }
  get identity(): AccountIdentity | null { return this.user; }
  setSessionExpiredHandler(handler: (() => void) | null) { this.onExpired = handler; }
  private async clear(): Promise<void> {
    this.token = null;
    this.user = null;
    try { await this.storage.clear(); } finally { this.onExpired?.(); }
  }
  private async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, required = false,
    raw?: { body: Blob; contentType: string; timeoutMs: number; signal?: AbortSignal }): Promise<T> {
    const token = this.token;
    if (required && !token) throw new AccountApiError(401, 'not_signed_in');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (raw) headers['Content-Type'] = raw.contentType;
    else if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (required) headers.Authorization = 'Bearer ' + token;
    // A network stall on iPhone Home Screen or a blocked response stream
    // must resolve to a recoverable connection notice, never a frozen spinner.
    // Redirects remain disabled so Authorization cannot leak to a new origin.
    const controller = new AbortController();
    const cancel = () => controller.abort();
    if (raw?.signal?.aborted) throw new AccountConnectionError();
    raw?.signal?.addEventListener('abort', cancel, { once: true });
    const deadline = setTimeout(() => controller.abort(), raw?.timeoutMs ?? this.requestTimeoutMs);
    try {
      let response: Response;
      try {
        response = await this.transport(this.origin + path, {
          method, headers,
          ...(raw ? { body: raw.body } : body !== undefined ? { body: JSON.stringify(body) } : {}),
          credentials: 'omit', cache: 'no-store', redirect: 'error',
          signal: controller.signal,
        });
      } catch {
        // Do not retain or log the token or browser/network error details.
        throw new AccountConnectionError();
      }
      if (!response.ok) {
        let code = 'request_failed';
        try {
          const parsed = await response.json() as { error?: unknown };
          if (typeof parsed?.error === 'string') code = parsed.error;
        } catch { /* A non-JSON error is still a failed request. */ }
        // Wrong proof is not session expiry; stale responses cannot sign out a new session.
        if (response.status === 401 && required && token === this.token &&
          !(path === '/auth/reauthenticate' && code === 'invalid_credentials')) await this.clear();
        throw new AccountApiError(response.status, code);
      }
      if (response.status === 204) return undefined as T;
      try {
        return await response.json() as T;
      } catch {
        // Malformed or interrupted response content is not bad credentials.
        throw new AccountConnectionError();
      }
    } finally {
      clearTimeout(deadline);
      raw?.signal?.removeEventListener('abort', cancel);
    }
  }
  private async readIdentity(): Promise<AccountIdentity> {
    const raw = await this.request<RawIdentity>('GET', '/auth/me', undefined, true);
    if (!isAccount(raw)) {
      await this.clear();
      throw new AccountApiError(401, 'full_account_required');
    }
    this.user = raw;
    return raw;
  }
  /** On cold launch only a validated, non-guest /auth/me account may enter Social. */
  async restore(): Promise<AccountIdentity | null> {
    const existing = await this.storage.read();
    if (!existing) return null;
    this.token = existing;
    try { return await this.readIdentity(); }
    catch (error) {
      if (error instanceof AccountApiError && error.status === 401) return null;
      throw error; // Temporary outage: don't erase a valid session.
    }
  }
  private async commitSession(session: LoginReply): Promise<AccountIdentity> {
    if (typeof session?.token !== 'string' || !session.token ||
        typeof session.riderId !== 'string' || !session.riderId) {
      throw new AccountApiError(502, 'invalid_session_response');
    }
    this.token = session.token;
    try {
      const identity = await this.readIdentity();
      if (identity.riderId !== session.riderId) throw new AccountApiError(502, 'identity_mismatch');
      await this.storage.write(session.token);
      return identity;
    } catch (error) {
      // readIdentity() clears local credentials when a server returns an
      // invalid/guest account. We must still revoke the newly issued server
      // session in that case; otherwise a 30-day token could remain active.
      // A genuine 401 has already rejected that token: do not retry it.
      const alreadyRejected = error instanceof AccountApiError &&
        error.status === 401 && error.code !== 'full_account_required';
      if (!alreadyRejected) {
        this.token = session.token;
        try { await this.request('POST', '/auth/logout', {}, true); }
        catch { /* Best-effort revoke; never log or retain the credential. */ }
      }
      await this.clear();
      throw error;
    }
  }
  async login(username: string, password: string, deviceName: string): Promise<AccountIdentity> {
    const session = await this.request<LoginReply>('POST', '/auth/login', { username: username.trim(), password, deviceName });
    return this.commitSession(session);
  }
  async signup(username: string, email: string, password: string, deviceName: string, accepted: boolean): Promise<AccountIdentity> {
    if (!accepted) throw new AccountApiError(400, 'terms_not_accepted');
    const session = await this.request<LoginReply>('POST', '/auth/signup', {
      username: username.trim(), email: email.trim(), password, deviceName, acceptTerms: true,
    });
    return this.commitSession(session);
  }
  async acceptTerms(version: string): Promise<AccountIdentity> {
    if (!version || this.user?.termsVersion !== version) throw new AccountApiError(409, 'invalid_terms_version');
    await this.request('POST', '/auth/accept-terms', { version }, true);
    return this.readIdentity();
  }
  async resendVerification(): Promise<void> {
    await this.request('POST', '/auth/resend-verification', {}, true);
  }
  async requestPasswordReset(email: string): Promise<void> {
    await this.request('POST', '/auth/password-reset/request', { email: email.trim() });
  }
  async logout(): Promise<void> {
    try {
      if (this.token) await this.request('POST', '/auth/logout', {}, true);
    } catch (error) {
      // An already invalid or revoked server session is effectively logged out.
      // A transport/server failure is different: callers must warn that server
      // revocation was not confirmed, although local credentials are cleared.
      if (!(error instanceof AccountApiError && error.status === 401)) throw error;
    } finally { await this.clear(); }
  }
  /** Capture this session without exposing its bearer to the settings screen. */
  bindAccountSession(): () => boolean {
    const token = this.token;
    return () => token !== null && this.token === token;
  }
  async reauthenticate(password: string): Promise<void> {
    const sameSession = this.bindAccountSession();
    if (!sameSession() || !this.user) throw new AccountApiError(401, 'not_signed_in');
    const proof = await this.request<{ reauthenticated?: boolean; validForMs?: number }>(
      'POST', '/auth/reauthenticate', { password }, true);
    if (!sameSession()) throw new AccountApiError(409, 'session_changed');
    if (proof?.reauthenticated !== true || typeof proof.validForMs !== 'number' ||
      !Number.isFinite(proof.validForMs) || proof.validForMs <= 0) {
      throw new AccountApiError(502, 'invalid_reauth_response');
    }
  }
  /**
   * Permanently deletes the shared Rider Comms account across both apps.
   * Only clear the local authenticated session after the backend confirms
   * deletion. An offline or 5xx response must NOT falsely report success.
   */
  async deleteAccount(): Promise<void> {
    if (!this.token || !this.user) throw new AccountApiError(401, 'not_signed_in');
    const sameSession = this.bindAccountSession();
    await this.request<void>('DELETE', '/auth/me', undefined, true);
    if (!sameSession()) throw new AccountApiError(409, 'session_changed');
    await this.clear();
  }
  async socialBootstrap(): Promise<SocialPilotBootstrap> {
    const result = await this.request<unknown>('GET', '/social/bootstrap', undefined, true);
    if (!isSocialPilotBootstrap(result)) throw new AccountApiError(502, 'invalid_social_bootstrap');
    return result;
  }
  async joinSocialDiscovery(): Promise<{ joined: boolean; discoverable: boolean }> {
    return this.request('POST', '/social/discovery/join', { ageConfirmed: true, noticeVersion: 1 }, true);
  }
  async socialDiscoveryPrivacy(): Promise<{ joined: boolean; discoverable: boolean }> {
    const value = await this.request<{ joined: boolean; discoverable: boolean }>('GET', '/social/discovery/privacy', undefined, true);
    if (typeof value?.joined !== 'boolean' || typeof value?.discoverable !== 'boolean')
      throw new AccountApiError(502, 'invalid_discovery_privacy');
    return value;
  }
  async setSocialDiscoveryPrivacy(discoverable: boolean): Promise<{ joined: boolean; discoverable: boolean }> {
    const value = await this.request<{ joined: boolean; discoverable: boolean }>('PUT', '/social/discovery/privacy', { discoverable }, true);
    if (value?.joined !== true || value.discoverable !== discoverable)
      throw new AccountApiError(502, 'invalid_discovery_privacy');
    return value;
  }
  /** A stored file's address. Links are signed for this rider and expire. */
  socialMediaUrl(path: string): string {
    return path.startsWith('/social/media/') ? this.origin + path : '';
  }
  /** Sends one photo or video; the server re-encodes it and strips metadata. */
  async uploadSocialMedia(file: Blob, contentType: string, signal?: AbortSignal): Promise<SocialUploadedMedia> {
    const reply = await this.request<{ media: SocialUploadedMedia }>('POST', '/social/media', undefined, true,
      { body: file, contentType, timeoutMs: SOCIAL_UPLOAD_TIMEOUT_MS, signal });
    return reply.media;
  }
  async createSocialPost(kind: SocialPostKind, caption: string, mediaIds: string[]): Promise<SocialPost> {
    const reply = await this.request<{ post: SocialPost }>('POST', '/social/posts', { kind, caption, mediaIds }, true);
    return reply.post;
  }
  async socialFollows(direction: 'following' | 'followers', cursor: string | null) {
    return this.request<{ riders: SharedFriend[]; nextCursor: string | null }>(
      'GET', '/social/follows?direction=' + direction + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), undefined, true,
    );
  }
  async setSocialFollow(riderId: string, following: boolean): Promise<void> {
    await this.request(following ? 'POST' : 'DELETE', '/social/follows/' + encodeURIComponent(riderId), undefined, true);
  }
  async officialSocialPage(): Promise<{ bio: string; posts: { id: string; caption: string; asset: string | null; publishedAt: number }[] }> {
    return this.request('GET', '/social/brand', undefined, true);
  }
  async socialFeed(scope: SocialFeedScope, cursor?: string | null): Promise<SocialFeedPage> {
    return this.request('GET', '/social/feed?scope=' + scope + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), undefined, true);
  }
  async riderSocialPosts(riderId: string, cursor?: string | null): Promise<SocialFeedPage> {
    return this.request('GET', '/social/riders/' + encodeURIComponent(riderId) + '/posts' +
      (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), undefined, true);
  }
  /** One post again, with fresh media links (they last 20 to 30 minutes). */
  async socialPost(postId: string): Promise<SocialPost> {
    const reply = await this.request<{ post: SocialPost }>('GET', '/social/posts/' + encodeURIComponent(postId), undefined, true);
    return reply.post;
  }
  async setPostReaction(postId: string, kind: 'like' | 'save', enabled: boolean): Promise<void> {
    await this.request(enabled ? 'POST' : 'DELETE', '/social/posts/' + encodeURIComponent(postId) + '/' + kind, undefined, true);
  }
  async deleteSocialPost(postId: string): Promise<void> {
    await this.request('DELETE', '/social/posts/' + encodeURIComponent(postId), undefined, true);
  }
  async reportSocialPost(postId: string, reason: SocialReportReason, details = ''): Promise<void> {
    await this.request('POST', '/social/posts/' + encodeURIComponent(postId) + '/report', { reason, details }, true);
  }
  /** The shared Rider Comms block: it applies in both apps. */
  async blockRider(riderId: string): Promise<void> {
    await this.request('POST', '/blocks', { riderId }, true);
  }
  async friends(before?: string | null): Promise<{ friends: SharedFriend[]; nextCursor?: string | null }> {
    const riderId = this.user?.riderId;
    if (!riderId) throw new AccountApiError(401, 'not_signed_in');
    return this.request('GET', '/riders/' + encodeURIComponent(riderId) + '/friends?limit=50' + (before ? '&before=' + encodeURIComponent(before) : ''), undefined, true);
  }
  async conversations(before?: string | null): Promise<{ conversations: SharedConversation[]; nextCursor?: string | null }> {
    return this.request('GET', '/conversations?limit=50' + (before ? '&before=' + encodeURIComponent(before) : ''), undefined, true);
  }
  /** Profile identity always comes from Rider Comms, never a local Social alias. */
  async ownProfile(): Promise<RiderProfile> {
    const riderId = this.user?.riderId;
    if (!riderId) throw new AccountApiError(401, 'not_signed_in');
    return this.request('GET', '/riders/' + encodeURIComponent(riderId) + '/profile', undefined, true);
  }
  /** Saves to the shared account, so the change shows in Rider Comms too. */
  async updateOwnProfile(changes: OwnProfileChanges): Promise<RiderProfile> {
    const riderId = this.user?.riderId;
    if (!riderId) throw new AccountApiError(401, 'not_signed_in');
    return this.request('PUT', '/riders/' + encodeURIComponent(riderId) + '/profile', changes, true);
  }
  async findSocialPosts(query: string, cursor?: string | null): Promise<SocialFeedPage> {
    return this.request('GET', '/social/feed?scope=for-you&q=' + encodeURIComponent(query.trim()) +
      (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), undefined, true);
  }
  async findSocialRiders(query: string, cursor?: string | null): Promise<{ riders: SharedFriend[]; nextCursor: string | null }> {
    return this.request('GET', '/social/search?q=' + encodeURIComponent(query.trim()) +
      (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), undefined, true);
  }
  async riderProfile(riderId: string): Promise<RiderProfile> {
    if (!riderId.trim()) throw new AccountApiError(400, 'invalid_rider_id');
    return this.request('GET', '/profiles/' + encodeURIComponent(riderId), undefined, true);
  }
  async riderProfiles(riderIds: readonly string[]): Promise<Record<string, RiderProfile>> {
    const ids = [...new Set(riderIds.filter(id => typeof id === 'string' && id.trim()))];
    if (ids.length === 0) return {};
    if (ids.length > 100) throw new AccountApiError(400, 'too_many_rider_ids');
    const page = await this.request<{ profiles: Record<string, RiderProfile> }>('POST',
      '/profiles/batch', { riderIds: ids }, true);
    return page.profiles;
  }
  async messageThread(withRiderId: string, before?: string | null): Promise<MessageThreadPage> {
    if (!withRiderId.trim()) throw new AccountApiError(400, 'invalid_rider_id');
    return this.request('GET', '/messages?withRiderId=' +
      encodeURIComponent(withRiderId) + '&limit=50' + (before ? '&before=' + encodeURIComponent(before) : ''), undefined, true);
  }
  async markMessagesRead(withRiderId: string): Promise<void> {
    await this.request('POST', '/messages/read', { withRiderId }, true);
  }
  async sendMessage(toRiderId: string, text: string): Promise<DirectMessage> {
    const message = text.trim();
    if (!toRiderId.trim() || message.length < 1 || message.length > 1000)
      throw new AccountApiError(400, 'invalid_message');
    if (!this.user?.emailVerified)
      throw new AccountApiError(403, 'not_verified');
    return this.request('POST', '/messages', { toRiderId, text: message }, true);
  }
}
