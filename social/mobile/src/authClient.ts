/**
 * Shared Rider Comms account API client for the separately installed Social app.
 * No local user table, password cache, guest identity, token in URL, or token logging.
 */
import { isSafeRiderStorageId } from './createDraftKey.ts';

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
/** Legacy HTTPS messages are not E2EE. At the application boundary reject
 * cross-thread/account data instead of treating a successful HTTP status as
 * authority. This parser is deliberately not a ciphertext/MLS transport. */
function messageScopeMismatch(): AccountApiError {
  return new AccountApiError(403, 'message_scope_mismatch');
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw messageScopeMismatch();
  return value as Record<string, unknown>;
}
function boundedString(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum;
}
function readMessage(value: unknown, own: string, peer: string, outboundOnly = false): DirectMessage {
  const item = record(value);
  const { id, fromRiderId, toRiderId, text, createdAt } = item;
  const outbound = fromRiderId === own && toRiderId === peer;
  const inbound = fromRiderId === peer && toRiderId === own;
  if (own === peer || !(outbound || inbound) ||
    !boundedString(id, 256) || !boundedString(text, 1000) ||
    typeof createdAt !== 'number' || !Number.isSafeInteger(createdAt) || createdAt < 0 ||
    (outboundOnly && !outbound)) throw messageScopeMismatch();
  return { id, fromRiderId: fromRiderId as string, toRiderId: toRiderId as string, text, createdAt };
}
function readCursor(value: unknown): string | null {
  if (value === null || boundedString(value, 512)) return value;
  throw messageScopeMismatch();
}
function readConversation(value: unknown, own: string): SharedConversation {
  const item = record(value);
  const friend = record(item.friend);
  const { riderId, handle, displayName, avatarId } = friend;
  const count = item.unreadCount;
  if (typeof riderId !== 'string' || !isSafeRiderStorageId(riderId) || riderId === own ||
    typeof handle !== 'string' || typeof displayName !== 'string' ||
    (avatarId !== undefined && typeof avatarId !== 'string') ||
    typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) throw messageScopeMismatch();
  return {
    friend: { riderId, handle, displayName, ...(avatarId === undefined ? {} : { avatarId }) },
    lastMessage: readMessage(item.lastMessage, own, riderId),
    unreadCount: count,
  };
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
    session_changed: 'Your account session changed. Try again from the current account.',
    message_scope_mismatch: 'Messages could not be verified. Reload the conversation and try again.',
    private_message_transport_unavailable: 'Protected messages are unavailable. Try again when the secure connection is ready.',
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
const isAccount = (raw: RawIdentity | null | undefined): raw is AccountIdentity =>
  raw != null && typeof raw.riderId === 'string' && isSafeRiderStorageId(raw.riderId) &&
  typeof raw.username === 'string' && raw.username.trim().length > 0 &&
  typeof raw.emailVerified === 'boolean' &&
  typeof raw.termsAccepted === 'boolean' &&
  typeof raw.termsVersion === 'string' && raw.termsVersion.length > 0;

// Every client using the same device token store shares transition authority
// and storage ordering. Remounting the gate cannot let an older client clear
// or persist a different session. Tokens themselves are never exposed here.
type SessionAuthority = {
  generation: number; pending: Promise<void>; needsCredentialCleanup: boolean;
  // Fixed policy for this token store, inherited by every scoped/new client.
  privateMessages?: NativeRequiredMessages; privateScope?: NativePrivateMessageScope;
  privateRequestId: number; privateLocked: boolean;
};
const authorities = new WeakMap<TokenStorage, SessionAuthority>();
function authorityFor(storage: TokenStorage, privateMessages?: NativeRequiredMessages): SessionAuthority {
  const existing = authorities.get(storage);
  if (existing) {
    // Changing policy on a live store could let retained client work cross
    // the boundary. Configuration is decided before any client/restore.
    if (privateMessages && (!existing.privateMessages ||
      existing.privateMessages.port !== privateMessages.port)) throw privateUnavailable();
    return existing;
  }
  const authority: SessionAuthority = { generation: 0, pending: Promise.resolve(), needsCredentialCleanup: false,
    privateMessages: privateMessages ? Object.freeze({ ...privateMessages }) : undefined,
    privateRequestId: 0, privateLocked: false };
  authorities.set(storage, authority);
  return authority;
}
const changedSession = () => new AccountApiError(409, 'session_changed');

/**
 * Staged native transport port. This is a local application boundary, NOT an
 * E2EE implementation. The actual native module must own authenticated
 * session/peer admission, MLS encryption/decryption, opaque relay I/O, keys,
 * revocation and receipt verification. No legacy HTTP bearer, key or
 * ciphertext enters this port's JS API. Only decrypted display DTOs and
 * request-bound acknowledgements may return from the native module.
 *
 * No production module or flag selects this policy today. Never construct
 * an adapter backed by fetch('/messages') or server plaintext.
 */
export type NativePrivateMessageOperation =
  | { kind: 'conversations'; before: string | null }
  | { kind: 'thread'; peer: string; before: string | null }
  | { kind: 'read'; peer: string }
  | { kind: 'send'; peer: string; text: string };
export type NativePrivateMessageScope = Readonly<{
  product: 'social'; riderId: string; generation: number;
}>;
export type NativePrivateMessageRequest = Readonly<{
  scope: NativePrivateMessageScope; requestId: number; operation: NativePrivateMessageOperation;
}>;
export interface NativePrivateMessagePort {
  // Native must independently reject stale or absent authenticated sessions.
  invoke(request: NativePrivateMessageRequest): Promise<unknown>;
  // Must synchronously close admission for this generation; native code
  // separately drains or cancels pending operations and rejects stale leases.
  invalidate(scope: NativePrivateMessageScope): true;
}
export type NativeRequiredMessages = Readonly<{ mode: 'native-required'; port?: NativePrivateMessagePort }>;
function privateUnavailable(): AccountApiError {
  return new AccountApiError(403, 'private_message_transport_unavailable');
}
export class RiderAccountClient {
  private token: string | null = null;
  private generation = -1;
  private accountView = false;
  private readonly authority: SessionAuthority;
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
    privateMessages?: NativeRequiredMessages,
  ) {
    this.storage = storage;
    this.authority = authorityFor(storage, privateMessages);
    this.transport = transport;
    this.origin = origin;
    // A stalled iOS PWA connection must never leave the login spinner forever.
    // Allow an injectable shorter deadline in unit tests, never unbounded waits.
    this.requestTimeoutMs = Number.isFinite(requestTimeoutMs)
      ? Math.min(60000, Math.max(10, requestTimeoutMs)) : 12000;
  }
  get identity(): AccountIdentity | null { return this.ownsSession(this.generation) ? this.user : null; }
  setSessionExpiredHandler(handler: (() => void) | null) { this.onExpired = handler; }
  private ownsSession(generation: number): boolean {
    return this.generation === generation && this.authority.generation === generation;
  }
  private assertSession(generation: number): void {
    if (!this.ownsSession(generation)) throw changedSession();
  }
  private beginSession(): number {
    const oldScope = this.authority.privateScope;
    // Invalidate JS ownership before calling native. If synchronous native
    // admission closure fails, lock messaging instead of using another mode.
    this.generation = ++this.authority.generation;
    this.authority.privateScope = undefined;
    if (oldScope) {
      try { if (this.authority.privateMessages?.port?.invalidate(oldScope) !== true) this.authority.privateLocked = true; }
      catch { this.authority.privateLocked = true; }
    }
    this.token = null;
    this.user = null;
    return this.generation;
  }
  private orderedStorage<T>(action: () => Promise<T>): Promise<T> {
    const next = this.authority.pending.then(action);
    this.authority.pending = next.then(() => {}, () => {});
    return next;
  }
  private async clearStoredCredentials(): Promise<void> {
    try {
      await this.storage.clear();
      this.authority.needsCredentialCleanup = false;
    } catch (error) {
      // A failed device write/delete has an uncertain outcome. Do not
      // restore this possibly revoked token again within the running app.
      this.authority.needsCredentialCleanup = true;
      throw error;
    }
  }
  private async clear(expectedGeneration: number): Promise<void> {
    if (!this.ownsSession(expectedGeneration)) return;
    const notify = this.user !== null;
    const cleared = this.beginSession();
    // Enqueue before awaiting transport or notifying UI. Any subsequent
    // restore or login write must come after this acknowledged local clear.
    const clearing = this.orderedStorage(() => this.clearStoredCredentials());
    if (notify && this.ownsSession(cleared)) this.onExpired?.();
    await clearing;
  }
  private async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown, required = false,
    raw?: { body: Blob; contentType: string; timeoutMs: number; signal?: AbortSignal },
    detachedToken?: string): Promise<T> {
    const generation = this.generation;
    const token = detachedToken ?? (this.ownsSession(generation) ? this.token : null);
    if (required && (!token || (detachedToken === undefined && !this.user && path !== '/auth/me')))
      throw new AccountApiError(401, 'not_signed_in');
    // Only private, explicitly captured server revocation/deletion calls
    // may finish after a local sign-out. They cannot mutate current session.
    const assertCurrent = () => {
      if (required && detachedToken === undefined) {
        this.assertSession(generation);
        if (this.token !== token) throw changedSession();
      }
    };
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
        assertCurrent();
        throw new AccountConnectionError();
      }
      assertCurrent();
      if (!response.ok) {
        let code = 'request_failed';
        try {
          const parsed = await response.json() as { error?: unknown };
          if (typeof parsed?.error === 'string') code = parsed.error;
        } catch { /* A non-JSON error is still a failed request. */ }
        // Wrong proof is not session expiry; stale responses cannot sign out a new session.
        assertCurrent();
        if (response.status === 401 && required && detachedToken === undefined &&
          !(path === '/auth/reauthenticate' && code === 'invalid_credentials')) await this.clear(generation);
        throw new AccountApiError(response.status, code);
      }
      if (response.status === 204) return undefined as T;
      let parsed: T;
      try { parsed = await response.json() as T; }
      catch {
        // Malformed or interrupted response content is not bad credentials.
        assertCurrent();
        throw new AccountConnectionError();
      }
      assertCurrent();
      return parsed;
    } finally {
      clearTimeout(deadline);
      raw?.signal?.removeEventListener('abort', cancel);
    }
  }
  private async readIdentity(generation: number, expectedRider?: string): Promise<AccountIdentity> {
    this.assertSession(generation);
    const raw = await this.request<RawIdentity>('GET', '/auth/me', undefined, true);
    this.assertSession(generation);
    if (!isAccount(raw)) {
      await this.clear(generation);
      throw new AccountApiError(401, 'full_account_required');
    }
    if (expectedRider !== undefined && raw.riderId !== expectedRider)
      throw new AccountApiError(502, 'identity_mismatch');
    return raw;
  }
  /** On cold launch only a validated, non-guest /auth/me account may enter Social. */
  async restore(): Promise<AccountIdentity | null> {
    if (this.accountView) throw changedSession();
    const generation = this.beginSession();
    const existing = await this.orderedStorage(async () => {
      if (this.authority.needsCredentialCleanup) {
        await this.clearStoredCredentials();
        return null;
      }
      return this.storage.read();
    });
    this.assertSession(generation);
    if (!existing) return null;
    this.token = existing;
    try {
      const identity = await this.readIdentity(generation);
      this.assertSession(generation);
      this.user = identity;
      return identity;
    } catch (error) {
      if (error instanceof AccountApiError && error.status === 401) return null;
      throw error; // Temporary outage: don't erase a valid session.
    }
  }
  private async revokeIssuedToken(token: string): Promise<void> {
    try { await this.request('POST', '/auth/logout', {}, true, undefined, token); }
    catch { /* Best-effort revoke; never log or retain the credential. */ }
  }
  private async commitSession(session: LoginReply, generation: number): Promise<AccountIdentity> {
    if (typeof session?.token !== 'string' || !session.token) {
      throw new AccountApiError(502, 'invalid_session_response');
    }
    let durable = false;
    try {
      if (typeof session.riderId !== 'string' || !isSafeRiderStorageId(session.riderId))
        throw new AccountApiError(502, 'invalid_session_response');
      this.assertSession(generation);
      this.token = session.token;
      const identity = await this.readIdentity(generation, session.riderId);
      await this.orderedStorage(async () => {
        this.assertSession(generation);
        let writeSucceeded = false;
        let writeError: unknown;
        try { await this.storage.write(session.token); writeSucceeded = true; }
        catch (error) { writeError = error; }
        // A platform keychain write already underway cannot be cancelled.
        // If superseded before completion, remove that uncommitted token
        // while still holding the storage queue, before a later operation.
        if (!this.ownsSession(generation)) {
          await this.clearStoredCredentials();
          throw changedSession();
        }
        if (!writeSucceeded) { this.authority.needsCredentialCleanup = true; throw writeError; }
        this.authority.needsCredentialCleanup = false;
        durable = true;
      });
      this.assertSession(generation);
      this.user = identity;
      return identity;
    } catch (error) {
      // Revoke the issued bearer explicitly, never by assigning it back to
      // the current client. No failed old login may clear a newer account.
      const alreadyRejected = error instanceof AccountApiError &&
        error.status === 401 && error.code !== 'full_account_required';
      // A fully committed token may now be restored by another client. Its
      // current owner is responsible for revocation.
      if (!alreadyRejected && !durable) await this.revokeIssuedToken(session.token);
      await this.clear(generation);
      throw error;
    }
  }
  async login(username: string, password: string, deviceName: string): Promise<AccountIdentity> {
    if (this.accountView) throw changedSession();
    const generation = this.beginSession();
    const session = await this.request<LoginReply>('POST', '/auth/login', { username: username.trim(), password, deviceName });
    return this.commitSession(session, generation);
  }
  async signup(username: string, email: string, password: string, deviceName: string, accepted: boolean): Promise<AccountIdentity> {
    if (this.accountView) throw changedSession();
    if (!accepted) throw new AccountApiError(400, 'terms_not_accepted');
    const generation = this.beginSession();
    const session = await this.request<LoginReply>('POST', '/auth/signup', {
      username: username.trim(), email: email.trim(), password, deviceName, acceptTerms: true,
    });
    return this.commitSession(session, generation);
  }
  async acceptTerms(version: string): Promise<AccountIdentity> {
    const identity = this.identity;
    const generation = this.generation;
    if (!version || identity?.termsVersion !== version) throw new AccountApiError(409, 'invalid_terms_version');
    await this.request('POST', '/auth/accept-terms', { version }, true);
    const result = await this.readIdentity(generation, identity.riderId);
    this.assertSession(generation);
    this.user = result;
    return result;
  }
  async resendVerification(): Promise<void> {
    await this.request('POST', '/auth/resend-verification', {}, true);
  }
  async requestPasswordReset(email: string): Promise<void> {
    await this.request('POST', '/auth/password-reset/request', { email: email.trim() });
  }
  async logout(): Promise<void> {
    const generation = this.generation;
    if (!this.ownsSession(generation)) return;
    const token = this.token;
    // Revoke local authority immediately, before the old network request can
    // return. The detached revoke never clears credentials for a new login.
    const localClear = this.clear(generation);
    const remote = token ? this.request('POST', '/auth/logout', {}, true, undefined, token) : Promise.resolve();
    const [local, server] = await Promise.allSettled([localClear, remote]);
    if (local.status === 'rejected') throw local.reason;
    if (server.status === 'rejected' &&
        !(server.reason instanceof AccountApiError && server.reason.status === 401)) throw server.reason;
  }
  /** Capture this session without exposing its bearer to the settings screen. */
  bindAccountSession(): () => boolean {
    const generation = this.generation;
    const token = this.token;
    return () => token !== null && this.ownsSession(generation) && this.token === token;
  }
  /** The UI receives a snapshot client for its account, not the mutable
   * login/restore client. Even a stale screen whose async work starts a new
   * API call after account switch cannot borrow the next account's token. */
  forCurrentAccount(): RiderAccountClient {
    const identity = this.identity, token = this.token, generation = this.generation;
    if (!identity || !token) throw new AccountApiError(401, 'not_signed_in');
    const scoped = new RiderAccountClient(this.storage, this.transport, this.origin, this.requestTimeoutMs);
    scoped.accountView = true;
    scoped.generation = generation;
    scoped.token = token;
    scoped.user = identity;
    scoped.onExpired = () => {
      // The scoped client has just revoked the shared generation. Notify
      // only the owner of that original session, not a new login.
      if (this.generation === generation) {
        this.token = null;
        this.user = null;
        this.onExpired?.();
      }
    };
    return scoped;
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
  async deleteAccount(): Promise<{ localCredentialsCleared: boolean }> {
    const generation = this.generation;
    const token = this.token;
    if (!token || !this.identity) throw new AccountApiError(401, 'not_signed_in');
    // An acknowledged deletion belongs to its captured account even if the
    // UI has since changed sessions. Clear only that original authority.
    try { await this.request<void>('DELETE', '/auth/me', undefined, true, undefined, token); }
    catch (error) {
      if (error instanceof AccountApiError && error.status === 401) await this.clear(generation);
      throw error;
    }
    // Server deletion is already confirmed. A device-keychain failure
    // cannot turn that into an unconfirmed deletion or skip draft cleanup.
    try { await this.clear(generation); return { localCredentialsCleared: true }; }
    catch { return { localCredentialsCleared: false }; }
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
    const riderId = this.identity?.riderId;
    if (!riderId) throw new AccountApiError(401, 'not_signed_in');
    return this.request('GET', '/riders/' + encodeURIComponent(riderId) + '/friends?limit=50' + (before ? '&before=' + encodeURIComponent(before) : ''), undefined, true);
  }
  /** All message operations use the same immutable policy, including inbox,
   * history, send and read receipts. Never call HTTPS fallback after native
   * failure, absence, malformed reply or account change. */
  private async privateMessage(operation: NativePrivateMessageOperation): Promise<unknown> {
    const own = this.identity?.riderId, generation = this.generation;
    if (!own || !this.bindAccountSession()()) throw new AccountApiError(401, 'not_signed_in');
    if ('peer' in operation && (!isSafeRiderStorageId(operation.peer) || operation.peer === own))
      throw new AccountApiError(400, 'invalid_rider_id');
    if ('before' in operation && operation.before !== null && !boundedString(operation.before, 512))
      throw new AccountApiError(400, 'invalid_message_cursor');
    const policy = this.authority.privateMessages;
    if (!policy?.port || this.authority.privateLocked || this.authority.privateRequestId === Number.MAX_SAFE_INTEGER)
      throw privateUnavailable();
    const scope = Object.freeze({ product: 'social' as const, riderId: own, generation });
    this.authority.privateScope = scope;
    const requestId = ++this.authority.privateRequestId;
    const peer = 'peer' in operation ? operation.peer : null;
    const kind = operation.kind;
    let reply: unknown;
    try {
      reply = await policy.port.invoke(Object.freeze({ scope, requestId, operation: Object.freeze(operation) }));
    } catch {
      this.assertSession(generation);
      // Do not surface native error strings or retry through plaintext.
      throw privateUnavailable();
    }
    this.assertSession(generation);
    if (this.authority.privateLocked) throw privateUnavailable();
    const envelope = record(reply);
    if (envelope.product !== 'social' || envelope.riderId !== own || envelope.generation !== generation ||
      envelope.requestId !== requestId || envelope.kind !== kind || envelope.peer !== peer)
      throw messageScopeMismatch();
    return envelope.result;
  }
  async conversations(before?: string | null): Promise<{ conversations: SharedConversation[]; nextCursor?: string | null }> {
    const own = this.identity?.riderId;
    if (!own) throw new AccountApiError(401, 'not_signed_in');
    const page = record(this.authority.privateMessages
      ? await this.privateMessage({ kind: 'conversations', before: before ?? null })
      : await this.request<unknown>('GET', '/conversations?limit=50' +
        (before ? '&before=' + encodeURIComponent(before) : ''), undefined, true));
    if (!Array.isArray(page.conversations) || page.conversations.length > 50) throw messageScopeMismatch();
    const conversations = page.conversations.map(item => readConversation(item, own));
    if (new Set(conversations.map(item => item.friend.riderId)).size !== conversations.length) throw messageScopeMismatch();
    return { conversations, ...(page.nextCursor === undefined ? {} : { nextCursor: readCursor(page.nextCursor) }) };
  }
  /** Profile identity always comes from Rider Comms, never a local Social alias. */
  async ownProfile(): Promise<RiderProfile> {
    const riderId = this.identity?.riderId;
    if (!riderId) throw new AccountApiError(401, 'not_signed_in');
    return this.request('GET', '/riders/' + encodeURIComponent(riderId) + '/profile', undefined, true);
  }
  /** Saves to the shared account, so the change shows in Rider Comms too. */
  async updateOwnProfile(changes: OwnProfileChanges): Promise<RiderProfile> {
    const riderId = this.identity?.riderId;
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
    const own = this.identity?.riderId;
    if (!own) throw new AccountApiError(401, 'not_signed_in');
    if (!withRiderId.trim() || withRiderId === own) throw new AccountApiError(400, 'invalid_rider_id');
    const page = record(this.authority.privateMessages
      ? await this.privateMessage({ kind: 'thread', peer: withRiderId, before: before ?? null })
      : await this.request<unknown>('GET', '/messages?withRiderId=' +
        encodeURIComponent(withRiderId) + '&limit=50' + (before ? '&before=' + encodeURIComponent(before) : ''), undefined, true));
    if (!Array.isArray(page.messages) || page.messages.length > 50) throw messageScopeMismatch();
    const messages = page.messages.map(item => readMessage(item, own, withRiderId));
    if (new Set(messages.map(item => item.id)).size !== messages.length) throw messageScopeMismatch();
    const peerReadThroughMessageId = page.peerReadThroughMessageId;
    if (peerReadThroughMessageId !== undefined && peerReadThroughMessageId !== null &&
      !boundedString(peerReadThroughMessageId, 256)) throw messageScopeMismatch();
    return { messages, nextCursor: readCursor(page.nextCursor),
      ...(peerReadThroughMessageId === undefined ? {} : { peerReadThroughMessageId }) };
  }
  async markMessagesRead(withRiderId: string): Promise<void> {
    if (this.authority.privateMessages) {
      if (!withRiderId.trim() || withRiderId === this.identity?.riderId)
        throw new AccountApiError(400, 'invalid_rider_id');
      const ack = await this.privateMessage({ kind: 'read', peer: withRiderId });
      if (ack !== null) throw messageScopeMismatch();
    } else await this.request('POST', '/messages/read', { withRiderId }, true);
  }
  async sendMessage(toRiderId: string, text: string): Promise<DirectMessage> {
    const message = text.trim();
    if (!toRiderId.trim() || message.length < 1 || message.length > 1000)
      throw new AccountApiError(400, 'invalid_message');
    const identity = this.identity;
    if (!identity?.emailVerified) throw new AccountApiError(403, 'not_verified');
    if (toRiderId === identity.riderId) throw new AccountApiError(400, 'invalid_message');
    const sent = this.authority.privateMessages
      ? await this.privateMessage({ kind: 'send', peer: toRiderId, text: message })
      : await this.request<unknown>('POST', '/messages', { toRiderId, text: message }, true);
    return readMessage(sent, identity.riderId, toRiderId, true);
  }
}
