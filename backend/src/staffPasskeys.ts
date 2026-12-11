import { createHash } from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions,
  verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { ensureMigrated, getPool, withTransaction } from './db.ts';
import { sessionTokenHash } from './authStore.ts';

const ORIGIN = 'https://staff.btslabs.co.uk';
const RP_ID = 'staff.btslabs.co.uk';
const TIMEOUT_MS = 120_000;
const MAX_KEYS = 5;
type Purpose = 'enrol' | 'sign-in';
type KeyRow = { credential_id: string; public_key: Buffer; mfa_generation: string; signature_counter: string };

export function staffPasskeysAvailable(origin: string | undefined, enabled = process.env.STAFF_PASSKEYS_ENABLED === 'true'): boolean {
  return enabled && origin === ORIGIN;
}

function sessionBinding(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export function parseStaffCredential(value: unknown): Record<string, unknown> & { id: string } | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  return typeof data.id === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(data.id)
    && data.rawId === data.id && data.type === 'public-key'
    && data.response !== null && typeof data.response === 'object' && !Array.isArray(data.response)
    ? data as Record<string, unknown> & { id: string } : null;
}

async function saveChallenge(rider: string, purpose: Purpose, binding: string, value: string): Promise<boolean> {
  return withTransaction(async (client) => {
    await client.query('DELETE FROM staff_passkey_challenges WHERE expires_at <= now()');
    const saved = await client.query(
      `INSERT INTO staff_passkey_challenges (rider_id, purpose, binding, mfa_generation, challenge, expires_at)
       SELECT rider_id, $2, $3, enabled_at, $4, now() + $5::integer * interval '1 millisecond'
       FROM staff_mfa WHERE rider_id = $1 AND enabled_at IS NOT NULL
       ON CONFLICT (rider_id, purpose, binding) DO UPDATE
       SET challenge = excluded.challenge, expires_at = excluded.expires_at, mfa_generation = excluded.mfa_generation`,
      [rider, purpose, binding, value, TIMEOUT_MS],
    );
    return saved.rowCount === 1;
  });
}

async function takeChallenge(rider: string, purpose: Purpose, binding: string) {
  const { rows } = await getPool().query<{challenge: string; mfa_generation: string}>(
    `DELETE FROM staff_passkey_challenges AS c USING staff_mfa AS m
     WHERE c.rider_id = $1 AND c.purpose = $2 AND c.binding = $3
       AND c.rider_id = m.rider_id AND m.enabled_at = c.mfa_generation
       AND c.expires_at > now()
     RETURNING c.challenge, c.mfa_generation`, [rider, purpose, binding],
  );
  return rows[0] ?? null;
}

async function activeKeys(rider: string): Promise<KeyRow[]> {
  await ensureMigrated();
  const { rows } = await getPool().query<KeyRow>(
    `SELECT p.credential_id, p.public_key, p.mfa_generation, p.signature_counter
     FROM staff_passkeys AS p JOIN staff_mfa AS m ON m.rider_id = p.rider_id AND m.enabled_at = p.mfa_generation
     WHERE p.rider_id = $1 ORDER BY p.created_at, p.credential_id`, [rider],
  );
  return rows;
}

export const staffPasskeys = {
  async beginEnrolment(rider: string, token: string) {
    const keys = await activeKeys(rider);
    if (keys.length >= MAX_KEYS) return null;
    const options = await generateRegistrationOptions({
      rpName: 'BTS Labs Staff', rpID: RP_ID, userName: rider,
      userID: createHash('sha256').update(`staff-passkeys:${rider}`).digest(),
      timeout: TIMEOUT_MS, attestationType: 'none', supportedAlgorithmIDs: [-7, -257],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      excludeCredentials: keys.map(key => ({ id: key.credential_id })),
    });
    return await saveChallenge(rider, 'enrol', sessionBinding(token), options.challenge) ? options : null;
  },

  async completeEnrolment(rider: string, token: string, input: unknown): Promise<boolean> {
    await ensureMigrated();
    const challenge = await takeChallenge(rider, 'enrol', sessionBinding(token));
    const response = parseStaffCredential(input);
    if (!challenge || !response) return false;
    let result;
    try {
      result = await verifyRegistrationResponse({
        response: response as unknown as RegistrationResponseJSON, expectedChallenge: challenge.challenge,
        expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true, supportedAlgorithmIDs: [-7, -257],
      });
    } catch {
      return false;
    }
    if (!result.verified) return false;
    const { credential } = result.registrationInfo;
    return withTransaction(async (client) => {
      const owner = await client.query(
        'SELECT 1 FROM staff_mfa WHERE rider_id = $1 AND enabled_at = $2 FOR UPDATE', [rider, challenge.mfa_generation],
      );
      if (!owner.rowCount) return false;
      const count = await client.query<{ count: number }>(
        'SELECT count(*)::integer AS count FROM staff_passkeys WHERE rider_id = $1 AND mfa_generation = $2',
        [rider, challenge.mfa_generation],
      );
      if (count.rows[0]!.count >= MAX_KEYS) return false;
      const saved = await client.query(
        `INSERT INTO staff_passkeys (credential_id, rider_id, mfa_generation, public_key, signature_counter)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (credential_id) DO NOTHING`,
        [credential.id, rider, challenge.mfa_generation, Buffer.from(credential.publicKey), credential.counter],
      );
      return saved.rowCount === 1;
    });
  },

  async beginSignIn(rider: string) {
    const keys = await activeKeys(rider);
    if (!keys.length) return null;
    const options = await generateAuthenticationOptions({
      rpID: RP_ID, timeout: TIMEOUT_MS, userVerification: 'required',
      allowCredentials: keys.map(key => ({ id: key.credential_id })),
    });
    return await saveChallenge(rider, 'sign-in', 'password', options.challenge) ? options : null;
  },

  async completeSignIn(rider: string, token: string, input: unknown): Promise<boolean> {
    await ensureMigrated();
    const challenge = await takeChallenge(rider, 'sign-in', 'password');
    const response = parseStaffCredential(input);
    if (!challenge || !response) return false;
    return withTransaction(async (client) => {
      const { rows } = await client.query<KeyRow>(
        `SELECT p.credential_id, p.public_key, p.mfa_generation, p.signature_counter
         FROM staff_mfa m JOIN staff_passkeys p ON m.rider_id = p.rider_id AND m.enabled_at = p.mfa_generation
         WHERE p.rider_id = $1 AND p.credential_id = $2 AND p.mfa_generation = $3 FOR UPDATE OF m, p`,
        [rider, response.id, challenge.mfa_generation],
      );
      const key = rows[0];
      if (!key) return false;
      let result;
      try {
        result = await verifyAuthenticationResponse({
          response: response as unknown as AuthenticationResponseJSON, expectedChallenge: challenge.challenge,
          expectedOrigin: ORIGIN, expectedRPID: RP_ID, requireUserVerification: true,
          credential: { id: key.credential_id, publicKey: new Uint8Array(key.public_key), counter: Number(key.signature_counter) },
        });
      } catch {
        return false;
      }
      if (!result.verified || !result.authenticationInfo.userVerified) return false;
      const verified = await client.query(
        `UPDATE account_sessions SET mfa_verified_at = now()
         WHERE user_id = $1 AND token_hash = $2 AND expires_at > now()`,
        [rider, sessionTokenHash(token)],
      );
      if (verified.rowCount !== 1) return false;
      await client.query(
        'UPDATE staff_passkeys SET signature_counter = $2, last_used_at = now() WHERE credential_id = $1',
        [key.credential_id, result.authenticationInfo.newCounter],
      );
      return true;
    });
  },

  async list(rider: string) {
    await ensureMigrated();
    const { rows } = await getPool().query(
      `SELECT p.credential_id AS id, p.created_at AS "createdAt", p.last_used_at AS "lastUsedAt"
       FROM staff_passkeys p JOIN staff_mfa m ON m.rider_id = p.rider_id AND m.enabled_at = p.mfa_generation
       WHERE p.rider_id = $1 ORDER BY p.created_at, p.credential_id`, [rider],
    );
    return rows;
  },

  async remove(rider: string, id: string): Promise<boolean> {
    await ensureMigrated();
    const removed = await getPool().query('DELETE FROM staff_passkeys WHERE rider_id = $1 AND credential_id = $2', [rider, id]);
    return removed.rowCount === 1;
  },
};
