import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { ACCOUNT_SESSION_TTL_MS, TERMS_VERSION, sessionTokenHash, type LoginSession } from './authStore.ts';
import { ensureMigrated, getPool, withTransaction } from './db.ts';

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>) {
  await ensureMigrated();
  return withTransaction(work);
}

const CHALLENGE_MS = 120_000;
const PASSWORD_FRESHNESS_MS = 300_000;
const MAX_KEYS = 5;
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(value);
type Credentials = { id: string; public_key: Buffer; counter: string };
const userHandle = (rider: string) => createHash('sha256').update('rider-comms:passkeys:' + rider).digest();
const eligible = `u.id = $1 AND u.email_verified_at IS NOT NULL AND NOT u.is_admin AND u.password_hash <> '!'
  AND NOT EXISTS (SELECT 1 FROM staff_roles s WHERE s.rider_id = u.id)
  AND (u.suspended_at IS NULL OR u.suspended_until <= (extract(epoch FROM now()) * 1000))`;

async function lockEligible(client: PoolClient, riderId: string) {
  return Boolean((await client.query(`SELECT u.id FROM users u WHERE ${eligible} FOR UPDATE OF u`, [riderId])).rowCount);
}

async function lockFreshPassword(client: PoolClient, riderId: string, tokenHash: string) {
  return Boolean((await client.query(
    `SELECT id FROM account_sessions
     WHERE user_id = $1 AND token_hash = $2 AND expires_at > now() AND
       reauthenticated_at > now() - $3::int * interval '1 millisecond'
     FOR UPDATE`, [riderId, tokenHash, PASSWORD_FRESHNESS_MS],
  )).rowCount);
}

async function takeChallenge(client: PoolClient, riderId: string, binding: string) {
  const { rows } = await client.query<{ challenge: string }>(
    `DELETE FROM rider_passkey_challenges WHERE rider_id = $1 AND purpose = 'register' AND
      session_hash = $2 AND expires_at > now() RETURNING challenge`,
    [riderId, binding],
  );
  return rows[0]?.challenge;
}

async function saveChallenge(client: PoolClient, riderId: string, binding: string, challenge: string) {
  await client.query(
    `INSERT INTO rider_passkey_challenges (rider_id, purpose, challenge, session_hash, expires_at)
     VALUES ($1, 'register', $2, $3, now() + $4::int * interval '1 millisecond')
     ON CONFLICT (rider_id, purpose) DO UPDATE SET challenge = excluded.challenge,
       session_hash = excluded.session_hash, expires_at = excluded.expires_at`,
    [riderId, challenge, binding, CHALLENGE_MS],
  );
}

function envelope(input: unknown): Record<string, unknown> & { id: string; response: Record<string, unknown> } | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { id, rawId, type, response } = input as Record<string, unknown>;
  if (!validId(id) || rawId !== id || type !== 'public-key' || !response || typeof response !== 'object' || Array.isArray(response)) return null;
  return input as Record<string, unknown> & { id: string; response: Record<string, unknown> };
}

/** Opt-in consumer-only passkey lifecycle; all proofs are verified server-side. */
export function createRiderPasskeys(config: {
  enabled?: boolean; rpId?: string; origin?: string; access?: string; pilotRiderIds?: string;
}) {
  const { rpId, origin, access, pilotRiderIds } = config;
  if (!config.enabled || !rpId || !origin || rpId === 'staff.btslabs.co.uk' ||
      !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(rpId) || origin !== `https://${rpId}`) return undefined;
  // A server-side pilot must be an explicit, nonempty list of exact account
  // identifiers. A missing/malformed list or ambiguous mode disables the
  // entire feature, not just management. Public access is a separate choice.
  const riders = pilotRiderIds?.split(',').map(id => id.trim()) ?? [];
  if (access === 'pilot') {
    if (!riders.length || riders.some(id => !/^[A-Za-z0-9_-]{1,128}$/.test(id))) return undefined;
  } else if (access !== 'public' || pilotRiderIds !== undefined) return undefined;
  const pilot = access === 'pilot' ? new Set(riders) : undefined;
  const canUse = (riderId: string) => !pilot || pilot.has(riderId);
  const name = 'Rider Comms';
  return {
    async canManage(riderId: string, bearer: string, freshPassword: boolean) {
      if (!bearer || !canUse(riderId)) return false;
      await ensureMigrated();
      return Boolean((await getPool().query(
        `SELECT u.id FROM users u JOIN account_sessions a
          ON a.user_id = u.id AND a.token_hash = $2 AND a.expires_at > now()
          WHERE ${eligible} AND (NOT $3::boolean OR
            a.reauthenticated_at > now() - $4::int * interval '1 millisecond')`,
        [riderId, sessionTokenHash(bearer), freshPassword, PASSWORD_FRESHNESS_MS],
      )).rowCount);
    },
    async beginRegistration(riderId: string, bearer: string) {
      if (!bearer || !canUse(riderId)) return null;
      const hash = sessionTokenHash(bearer);
      return inTransaction(async client => {
        if (!await lockEligible(client, riderId) || !await lockFreshPassword(client, riderId, hash)) return null;
        const { rows } = await client.query<{ id: string }>('SELECT id FROM rider_passkey_credentials WHERE rider_id = $1', [riderId]);
        if (rows.length >= MAX_KEYS) return null;
        const options = await generateRegistrationOptions({
          rpID: rpId, rpName: name, userName: riderId, userID: userHandle(riderId),
          attestationType: 'none', timeout: CHALLENGE_MS, supportedAlgorithmIDs: [-7],
          authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
          excludeCredentials: rows,
        });
        await saveChallenge(client, riderId, hash, options.challenge);
        return options;
      });
    },
    async completeRegistration(riderId: string, bearer: string, input: unknown): Promise<boolean> {
      if (!bearer || !canUse(riderId)) return false;
      const hash = sessionTokenHash(bearer);
      return inTransaction(async client => {
        if (!await lockEligible(client, riderId) || !await lockFreshPassword(client, riderId, hash)) return false;
        const challenge = await takeChallenge(client, riderId, hash);
        const response = envelope(input);
        if (!challenge || !response) return false;
        let result;
        try {
          result = await verifyRegistrationResponse({
            response: response as unknown as RegistrationResponseJSON, expectedChallenge: challenge,
            expectedOrigin: origin, expectedRPID: rpId, requireUserVerification: true, supportedAlgorithmIDs: [-7],
          });
        } catch { return false; }
        if (!result.verified) return false;
        const { credential } = result.registrationInfo;
        const count = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM rider_passkey_credentials WHERE rider_id = $1', [riderId]);
        if (count.rows[0]!.count >= MAX_KEYS) return false;
        return Boolean((await client.query(
          `INSERT INTO rider_passkey_credentials (id, rider_id, public_key, counter)
           VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
          [credential.id, riderId, Buffer.from(credential.publicKey), credential.counter],
        )).rowCount);
      });
    },
    async beginSignIn() {
      const options = await generateAuthenticationOptions({ rpID: rpId, timeout: CHALLENGE_MS, userVerification: 'required' });
      return inTransaction(async client => {
        await client.query('DELETE FROM rider_passkey_signin_challenges WHERE expires_at <= now()');
        await client.query(
          "INSERT INTO rider_passkey_signin_challenges (challenge,expires_at) VALUES ($1, now() + $2::int * interval '1 millisecond')",
          [options.challenge, CHALLENGE_MS],
        );
        return options;
      });
    },
    async completeSignIn(challenge: string, input: unknown): Promise<LoginSession | null> {
      return inTransaction(async client => {
        const consumed = await client.query('DELETE FROM rider_passkey_signin_challenges WHERE challenge = $1 AND expires_at > now()', [challenge]);
        const response = envelope(input);
        if (!consumed.rowCount || !response) return null;
        const { rows: [owner] } = await client.query<{ rider_id: string }>(
          'SELECT rider_id FROM rider_passkey_credentials WHERE id = $1', [response.id],
        );
        if (!owner) return null;
        const riderId = owner.rider_id;
        if (!canUse(riderId) || response.response.userHandle !== userHandle(riderId).toString('base64url') || !await lockEligible(client, riderId)) return null;
        const { rows: [key] } = await client.query<Credentials>(
          'SELECT id, public_key, counter FROM rider_passkey_credentials WHERE rider_id = $1 AND id = $2 FOR UPDATE',
          [riderId, response.id],
        );
        if (!key) return null;
        let result;
        try {
          result = await verifyAuthenticationResponse({
            response: response as unknown as AuthenticationResponseJSON, expectedChallenge: challenge,
            expectedOrigin: origin, expectedRPID: rpId, requireUserVerification: true,
            credential: { id: key.id, publicKey: new Uint8Array(key.public_key), counter: Number(key.counter) },
          });
        } catch { return null; }
        if (!result.verified || !result.authenticationInfo.userVerified) return null;
        const { rows: [rider] } = await client.query<{ terms_version: string | null }>(
          'SELECT terms_version FROM users WHERE id = $1', [riderId],
        );
        const now = Date.now();
        const token = randomBytes(32).toString('base64url');
        const sessionId = randomUUID();
        const device = 'Rider Comms mobile';
        await client.query('UPDATE rider_passkey_credentials SET counter = $3, last_used_at = now() WHERE rider_id = $1 AND id = $2',
          [riderId, key.id, result.authenticationInfo.newCounter]);
        await client.query(
          "INSERT INTO account_sessions (id, token_hash, user_id, expires_at, device_name, sign_in_method) VALUES ($1,$2,$3,$4,$5,'passkey')",
          [sessionId, sessionTokenHash(token), riderId, new Date(now + ACCOUNT_SESSION_TTL_MS), device],
        );
        await client.query(
          "INSERT INTO security_events (rider_id,event,session_id,device,created_at) VALUES ($1,'login',$2,$3,$4)",
          [riderId, sessionId, device, now],
        );
        await client.query(
          `DELETE FROM account_sessions WHERE token_hash IN (
             SELECT token_hash FROM account_sessions WHERE user_id = $1
             ORDER BY (id = $2) DESC, created_at DESC, id DESC OFFSET 10
           ) AND id <> $2`, [riderId, sessionId],
        );
        return { riderId, token, emailVerified: true, termsAccepted: rider?.terms_version === TERMS_VERSION };
      });
    },
    async list(riderId: string, bearer: string) {
      if (!bearer || !canUse(riderId)) return [];
      await ensureMigrated();
      const { rows } = await getPool().query<{ id: string; createdAt: Date; lastUsedAt: Date | null }>(
        `SELECT p.id, p.created_at AS "createdAt", p.last_used_at AS "lastUsedAt"
         FROM users u JOIN rider_passkey_credentials p ON p.rider_id = u.id
         JOIN account_sessions a ON a.user_id = u.id AND a.token_hash = $2 AND a.expires_at > now()
         WHERE ${eligible} ORDER BY p.created_at, p.id`, [riderId, sessionTokenHash(bearer)],
      );
      return rows;
    },
    async remove(riderId: string, bearer: string, id: unknown) {
      if (!bearer || !canUse(riderId) || !validId(id)) return false;
      return inTransaction(async client => {
        if (!await lockEligible(client, riderId) || !await lockFreshPassword(client, riderId, sessionTokenHash(bearer))) return false;
        const removed = await client.query('DELETE FROM rider_passkey_credentials WHERE rider_id = $1 AND id = $2', [riderId, id]);
        if (removed.rowCount) await client.query('DELETE FROM rider_passkey_challenges WHERE rider_id = $1', [riderId]);
        return Boolean(removed.rowCount);
      });
    },
  };
}

export type RiderPasskeyManagement = Pick<NonNullable<ReturnType<typeof createRiderPasskeys>>,
  'canManage' | 'list' | 'beginRegistration' | 'completeRegistration' | 'remove'>;

export type RiderPasskeySignIn = Pick<NonNullable<ReturnType<typeof createRiderPasskeys>>, 'beginSignIn' | 'completeSignIn'>;
