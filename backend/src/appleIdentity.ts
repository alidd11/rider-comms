import { createHash, createPublicKey, sign, timingSafeEqual, verify } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

const ISSUER = 'https://appleid.apple.com';
const KEY_TTL_MS = 15 * 60_000;
const KEY_RETRY_MS = 30_000;
const CLOCK_SKEW_SECONDS = 30;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface AppleIdentityConfig {
  clientId: string;
  teamId: string;
  keyId: string;
  signingKey: KeyObject;
}

export interface AppleIdentity {
  subject: string;
  verifiedEmail: string | null;
}

/** A bearer credential for the server's encrypted credential store only. */
export interface AppleGrant extends AppleIdentity {
  refreshToken: string;
}

export interface AppleNotification {
  id: string;
  subject: string;
  type: 'consent-revoked' | 'account-deleted' | 'email-enabled' | 'email-disabled';
  /** Epoch milliseconds. Use this to guard against stale events after relinking. */
  occurredAt: number;
}

type AppleErrorCode = 'invalid_apple_credential' | 'apple_unavailable';

export class AppleIdentityError extends Error {
  readonly code: AppleErrorCode;

  constructor(code: AppleErrorCode) {
    super(code);
    this.code = code;
  }
}

function invalid(): never {
  throw new AppleIdentityError('invalid_apple_credential');
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function field(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/\s/.test(value);
}

function decodeObject(segment: string): Record<string, unknown> {
  try {
    const value = record(JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')));
    if (value) return value;
  } catch { /* Invalid JWT JSON. */ }
  return invalid();
}

function pack(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function sameValue(actual: unknown, expected: string): boolean {
  if (typeof actual !== 'string') return false;
  const given = Buffer.from(actual);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * Server-side Apple transport. Call authorize only with a nonce supplied by
 * the already-consumed, purpose-bound server challenge. This service does
 * not accept a client-selected nonce or create a Rider Comms session.
 */
export class AppleIdentityService {
  private keys = new Map<string, KeyObject>();
  private keysLoadedAt = -Infinity;
  private keyRefresh: Promise<void> | undefined;

  private readonly config: AppleIdentityConfig;
  private readonly transport: typeof fetch;
  private readonly now: () => number;

  constructor(config: AppleIdentityConfig, transport: typeof fetch = fetch, now: () => number = Date.now) {
    this.config = config;
    this.transport = transport;
    this.now = now;
  }

  private async request(path: '/auth/keys' | '/auth/token' | '/auth/revoke', form?: URLSearchParams): Promise<Response> {
    try {
      return await this.transport(ISSUER + path, {
        method: form ? 'POST' : 'GET',
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new AppleIdentityError('apple_unavailable');
    }
  }

  private async body(response: Response): Promise<Record<string, unknown>> {
    try {
      const data = record(await response.json());
      if (data) return data;
    } catch { /* Never expose upstream bodies. */ }
    throw new AppleIdentityError('apple_unavailable');
  }

  private async fetchKeys(): Promise<void> {
    const response = await this.request('/auth/keys');
    if (!response.ok) throw new AppleIdentityError('apple_unavailable');
    const { keys } = await this.body(response);
    if (!Array.isArray(keys)) throw new AppleIdentityError('apple_unavailable');
    const next = new Map<string, KeyObject>();
    for (const entry of keys) {
      const key = record(entry);
      if (!key || key.kty !== 'RSA' || key.use !== 'sig' || key.alg !== 'RS256'
          || !field(key.kid, 128) || !field(key.n, 2_048) || !field(key.e, 16)) continue;
      try {
        const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'RSA', n: key.n, e: key.e } });
        if ((publicKey.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048) next.set(key.kid, publicKey);
      } catch { /* Ignore malformed keys in the upstream set. */ }
    }
    if (next.size === 0) throw new AppleIdentityError('apple_unavailable');
    this.keys = next;
    this.keysLoadedAt = this.now();
  }

  private async signingKey(kid: string): Promise<KeyObject> {
    const age = this.now() - this.keysLoadedAt;
    if (age >= KEY_TTL_MS || (!this.keys.has(kid) && age >= KEY_RETRY_MS)) {
      this.keyRefresh ??= this.fetchKeys().finally(() => { this.keyRefresh = undefined; });
      await this.keyRefresh;
    }
    return this.keys.get(kid) ?? invalid();
  }

  private async signedClaims(jwt: unknown): Promise<Record<string, unknown>> {
    if (!field(jwt, 16_384)) return invalid();
    const parts = jwt.split('.');
    if (parts.length !== 3 || parts.some((part) => !BASE64URL.test(part))) return invalid();
    const [header, payload, signature] = parts;
    const { alg, kid, crit } = decodeObject(header!);
    if (alg !== 'RS256' || !field(kid, 128) || crit !== undefined) return invalid();
    const key = await this.signingKey(kid);
    if (!verify('RSA-SHA256', Buffer.from(header + '.' + payload), key, Buffer.from(signature!, 'base64url'))) {
      return invalid();
    }
    const claims = decodeObject(payload!);
    const now = Math.floor(this.now() / 1000);
    if (claims.iss !== ISSUER || claims.aud !== this.config.clientId || typeof claims.iat !== 'number'
        || !Number.isSafeInteger(claims.iat) || claims.iat <= 0 || claims.iat > now + CLOCK_SKEW_SECONDS
        || (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || !Number.isSafeInteger(claims.nbf) || claims.nbf > now + CLOCK_SKEW_SECONDS))) {
      return invalid();
    }
    return claims;
  }

  private validateIdentityClaims(claims: Record<string, unknown>): AppleIdentity {
    if (!field(claims.sub, 255) || typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp)
        || claims.exp <= Math.floor(this.now() / 1000)) return invalid();
    const verifiedEmail = (claims.email_verified === true || claims.email_verified === 'true')
      && field(claims.email, 254) && /^[^@]+@[^@]+\.[^@]+$/.test(claims.email) ? claims.email : null;
    return { subject: claims.sub, verifiedEmail };
  }

  private clientForm(): URLSearchParams {
    const iat = Math.floor(this.now() / 1000);
    const header = pack({ alg: 'ES256', kid: this.config.keyId });
    const claims = pack({
      iss: this.config.teamId, iat, exp: iat + 300, aud: ISSUER, sub: this.config.clientId,
    });
    const jwt = header + '.' + claims;
    const signature = sign('sha256', Buffer.from(jwt), {
      key: this.config.signingKey, dsaEncoding: 'ieee-p1363',
    }).toString('base64url');
    return new URLSearchParams({ client_id: this.config.clientId, client_secret: jwt + '.' + signature });
  }

  async authorize(input: { identityToken: unknown; authorizationCode: unknown }, expectedNonce: string): Promise<AppleGrant> {
    if (!field(input.authorizationCode, 2_048) || !field(expectedNonce, 512)) return invalid();
    const identityClaims = await this.signedClaims(input.identityToken);
    if (!sameValue(identityClaims.nonce, expectedNonce)) return invalid();
    const identity = this.validateIdentityClaims(identityClaims);
    if (identityClaims.c_hash !== undefined) {
      const codeHash = createHash('sha256').update(input.authorizationCode).digest().subarray(0, 16).toString('base64url');
      if (!sameValue(identityClaims.c_hash, codeHash)) return invalid();
    }

    const form = this.clientForm();
    form.set('grant_type', 'authorization_code');
    form.set('code', input.authorizationCode);
    const response = await this.request('/auth/token', form);
    if (!response.ok) {
      if (response.status === 400 && (await this.body(response)).error === 'invalid_grant') return invalid();
      throw new AppleIdentityError('apple_unavailable');
    }
    const tokens = await this.body(response);
    if (!field(tokens.refresh_token, 8_192)) throw new AppleIdentityError('apple_unavailable');
    const exchanged = await this.signedClaims(tokens.id_token);
    if (this.validateIdentityClaims(exchanged).subject !== identity.subject
        || (exchanged.nonce !== undefined && !sameValue(exchanged.nonce, expectedNonce))) return invalid();
    return { ...identity, refreshToken: tokens.refresh_token };
  }

  /** Safe to retry after a timeout. Apple treats an already revoked token as success. */
  async revoke(refreshToken: string): Promise<void> {
    if (!field(refreshToken, 8_192)) return invalid();
    const form = this.clientForm();
    form.set('token', refreshToken);
    form.set('token_type_hint', 'refresh_token');
    if (!(await this.request('/auth/revoke', form)).ok) throw new AppleIdentityError('apple_unavailable');
  }

  /** Verify before routing. The caller must deduplicate IDs and apply events in order. */
  async notification(payload: unknown): Promise<AppleNotification> {
    const { jti, events: rawEvents } = await this.signedClaims(payload);
    let event: Record<string, unknown> | undefined;
    try {
      event = record(typeof rawEvents === 'string' ? JSON.parse(rawEvents) : rawEvents);
    } catch { return invalid(); }
    if (!field(jti, 255) || !event || !field(event.sub, 255)
        || typeof event.event_time !== 'number' || !Number.isSafeInteger(event.event_time) || event.event_time <= 0) {
      return invalid();
    }
    const { type } = event;
    if (type !== 'consent-revoked' && type !== 'account-deleted' && type !== 'email-enabled' && type !== 'email-disabled') return invalid();
    const occurredAt = event.event_time < 100_000_000_000 ? event.event_time * 1000 : event.event_time;
    if (occurredAt > this.now() + CLOCK_SKEW_SECONDS * 1000) return invalid();
    return { id: jti, type, subject: event.sub, occurredAt };
  }
}
