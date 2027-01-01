import { newRiderId } from './riderId.ts';
import { riderDecisionsEnabled } from './decisionNoticeStore.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AppleGrant } from './appleIdentity.ts';
import { sealAppleRefreshToken } from './appleRefreshToken.ts';
import { TERMS_VERSION, sessionTokenHash } from './authStore.ts';
import type { LoginSession } from './authStore.ts';
import { containsObjectionableText } from './contentFilter.ts';

type Transaction = <T>(run: (db: Pick<PoolClient, 'query'>) => Promise<T>) => Promise<T>;
type Signup = { username: string; acceptTerms: true; ageConfirmed: true };
type Failure = 'signup_required' | 'email_conflict' | 'username_taken' | 'account_suspended' | 'email_required' | 'invalid_username';
type Result = LoginSession | { error: Failure; provenRiderId?: string };
type Rider = { id: string; terms_version: string | null; email_verified_at: Date | null; suspended_at: string | null; suspended_until: string | null; revoked_at?: string | null; is_admin: boolean; is_staff: boolean };

export { APPLE_ACCOUNT_SCHEMA } from './appleSchema.ts';

const LINK_REAUTH_MS = 5 * 60_000;
type LinkScope = { riderId: string; sessionId: string };

async function eligibleForLink(db: Pick<PoolClient, 'query'>, scope: LinkScope, lock = false) {
  const { rowCount } = await db.query(
    `SELECT 1 FROM users u JOIN account_sessions s ON s.user_id = u.id
     WHERE u.id = $1 AND s.id = $2 AND s.sign_in_method = 'password'
       AND s.expires_at > clock_timestamp()
       AND s.reauthenticated_at >= clock_timestamp() - ($3::bigint * interval '1 millisecond')
       AND (u.suspended_at IS NULL OR (u.suspended_until IS NOT NULL AND u.suspended_until <= $4))
       AND u.is_admin IS NOT TRUE
       AND NOT EXISTS (SELECT 1 FROM staff_roles WHERE rider_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM apple_account_identities WHERE rider_id = u.id)
     ${lock ? 'FOR UPDATE OF u, s' : ''}`,
    [scope.riderId, scope.sessionId, LINK_REAUTH_MS, Date.now()],
  );
  return rowCount === 1;
}

const USERNAME = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function duplicateConstraint(error: unknown): string | undefined {
  if (error && typeof error === 'object' && 'code' in error && error.code === '23505'
      && 'constraint' in error && typeof error.constraint === 'string') return error.constraint;
}

async function findBoundRider(db: Pick<PoolClient, 'query'>, clientId: string, subject: string): Promise<Rider | undefined> {
  const { rows } = await db.query<Rider>(
    `SELECT u.id, u.terms_version, u.email_verified_at, u.suspended_at, u.suspended_until, a.revoked_at, u.is_admin,
       EXISTS (SELECT 1 FROM staff_roles WHERE rider_id = u.id) AS is_staff
     FROM apple_account_identities a JOIN users u ON u.id = a.rider_id
     WHERE a.client_id = $1 AND a.subject = $2 FOR UPDATE OF u, a`,
    [clientId, subject],
  );
  return rows[0];
}

/**
 * For service-side use only after verified Apple authorization. Never resolves
 * by email. Keep production registration disabled until Apple-backed account
 * deletion and lifecycle revocation are connected to this binding.
 */
export function createAppleAccountStore(transaction: Transaction, clientId: string, credentialKey: KeyObject) {
  return {
    async linkStatus(scope: LinkScope): Promise<'ready' | 'connected' | 'unavailable'> {
      return transaction(async (db) => {
        const { rows } = await db.query<{ linked: boolean; method: string }>(
          `SELECT s.sign_in_method AS method,
             EXISTS (SELECT 1 FROM apple_account_identities WHERE rider_id = u.id AND revoked_at IS NULL) AS linked
           FROM users u JOIN account_sessions s ON s.user_id = u.id
           WHERE s.id = $2 AND u.id = $1 AND s.expires_at > now()
             AND (u.suspended_at IS NULL OR (u.suspended_until IS NOT NULL AND u.suspended_until <= $3))
             AND u.is_admin IS NOT TRUE
             AND NOT EXISTS (SELECT 1 FROM staff_roles WHERE rider_id = u.id)
             AND NOT EXISTS (SELECT 1 FROM apple_account_identities WHERE rider_id = u.id AND revoked_at IS NOT NULL)`,
          [scope.riderId, scope.sessionId, Date.now()],
        );
        return rows[0]?.linked ? 'connected' : rows[0]?.method === 'password' ? 'ready' : 'unavailable';
      });
    },
    canLink: (scope: LinkScope) => transaction(db => eligibleForLink(db, scope)),
    async link(grant: AppleGrant, scope: LinkScope): Promise<boolean> {
      return transaction(async (db) => {
        // Recheck the durable session after the provider request: revoking
        // the session or aging out its password proof must abort the write.
        if (!await eligibleForLink(db, scope, true)) return false;
        const binding = { clientId, subject: grant.subject };
        const result = await db.query(
          `INSERT INTO apple_account_identities (client_id, subject, rider_id, sealed_refresh_credential, authorized_at)
           SELECT $1, $2, $3, $4, $5
           WHERE NOT EXISTS (SELECT 1 FROM apple_revocation_outbox WHERE client_id = $1 AND subject = $2)
           ON CONFLICT DO NOTHING`,
          [clientId, grant.subject, scope.riderId, sealAppleRefreshToken(credentialKey, binding, grant.refreshToken), Date.now()],
        );
        return result.rowCount === 1;
      });
    },
    async sessionMethod({ riderId, sessionId }: { riderId: string; sessionId: string }): Promise<'apple' | 'password' | null> {
      return transaction(async (db) => {
        const { rows } = await db.query<{ sign_in_method: 'apple' | 'password' | 'passkey' }>(
          'SELECT sign_in_method FROM account_sessions WHERE id = $1 AND user_id = $2 AND expires_at > now()',
          [sessionId, riderId],
        );
        const method = rows[0]?.sign_in_method;
        return method === 'passkey' ? 'password' : method ?? null;
      });
    },
    async recentlyConfirmed({ riderId, sessionId }: { riderId: string; sessionId: string }, windowMs: number): Promise<boolean> {
      return transaction(async (db) => {
        const { rows } = await db.query(
          `SELECT 1 FROM account_sessions WHERE id = $1 AND user_id = $2 AND sign_in_method = 'apple'
           AND expires_at > now() AND apple_reauthenticated_at >= now() - ($3 * interval '1 millisecond')`,
          [sessionId, riderId, windowMs],
        );
        return rows.length === 1;
      });
    },
    async confirmSensitiveAction(grant: AppleGrant, scope: { riderId: string; sessionId: string }, authorizationStarted = Date.now()): Promise<boolean> {
      return transaction(async (db) => {
        const rider = await findBoundRider(db, clientId, grant.subject);
        const now = Date.now();
        if (!rider || rider.id !== scope.riderId || (rider.revoked_at != null && Number(rider.revoked_at) >= authorizationStarted) || rider.is_admin || rider.is_staff ||
            (rider.suspended_at !== null && (rider.suspended_until === null || Number(rider.suspended_until) > now))) return false;
        const { rows } = await db.query(
          `UPDATE account_sessions SET apple_reauthenticated_at = now()
           WHERE id = $1 AND user_id = $2 AND sign_in_method = 'apple' AND expires_at > now()
           RETURNING id`, [scope.sessionId, rider.id],
        );
        if (rows.length !== 1) return false;
        await db.query(
          `UPDATE apple_account_identities SET sealed_refresh_credential = $3, authorized_at = $4, revoked_at = NULL
           WHERE client_id = $1 AND subject = $2`,
          [clientId, grant.subject, sealAppleRefreshToken(credentialKey, { clientId, subject: grant.subject }, grant.refreshToken), authorizationStarted],
        );
        await db.query(
          `INSERT INTO security_events (rider_id,event,session_id,device,created_at)
           VALUES ($1,'reauthenticated',$2,'Rider Comms mobile',$3)`, [rider.id, scope.sessionId, now],
        );
        return true;
      });
    },
    async complete(grant: AppleGrant, signup?: Signup, authorizationStarted = Date.now()): Promise<Result> {
      const username = signup?.username;
      if (signup && (signup.acceptTerms !== true || signup.ageConfirmed !== true
          || !username || !USERNAME.test(username) || containsObjectionableText(username))) {
        return { error: 'invalid_username' };
      }
      const binding = { clientId, subject: grant.subject };
      try {
        return await transaction(async (db) => {
          let rider = await findBoundRider(db, clientId, grant.subject);
          const isNew = !rider;
          const now = Date.now();
          if (!rider) {
            const pending = await db.query(
              'SELECT 1 FROM apple_revocation_outbox WHERE client_id = $1 AND subject = $2',
              [clientId, grant.subject],
            );
            if (pending.rows.length) return { error: 'signup_required' };
            if (!username) return { error: 'signup_required' };
            const email = grant.verifiedEmail;
            if (!email || email.length > 254 || !EMAIL.test(email)) return { error: 'email_required' };
            const id = newRiderId();
            await db.query(
              `INSERT INTO users (id,username,email,password_hash,password_algorithm,email_verified_at,terms_version,terms_accepted_at)
               VALUES ($1,$2,$3,'!','scrypt-v2',now(),$4,now())`, [id, username, email, TERMS_VERSION],
            );
            await db.query(
              `INSERT INTO apple_account_identities (client_id,subject,rider_id,sealed_refresh_credential,authorized_at)
               VALUES ($1,$2,$3,$4,$5)`, [clientId, grant.subject, id, sealAppleRefreshToken(credentialKey, binding, grant.refreshToken), authorizationStarted],
            );
            rider = { id, terms_version: TERMS_VERSION, email_verified_at: new Date(now), suspended_at: null, suspended_until: null, is_admin: false, is_staff: false };
          } else {
            // Staff continue through the independent password/MFA flow.
            if ((rider.revoked_at != null && Number(rider.revoked_at) >= authorizationStarted) || rider.is_admin || rider.is_staff) {
              return { error: 'account_suspended' };
            }
            if (rider.suspended_at !== null && (rider.suspended_until === null || Number(rider.suspended_until) > now)) {
              return { error: 'account_suspended', ...(riderDecisionsEnabled() ? { provenRiderId: rider.id } : {}) };
            }
            await db.query(
              `UPDATE apple_account_identities SET sealed_refresh_credential = $3, authorized_at = $4, revoked_at = NULL
               WHERE client_id = $1 AND subject = $2`, [clientId, grant.subject, sealAppleRefreshToken(credentialKey, binding, grant.refreshToken), authorizationStarted],
            );
          }
          const token = randomBytes(32).toString('base64url');
          const sessionId = randomUUID();
          const device = 'Rider Comms mobile';
          await db.query(
            `INSERT INTO account_sessions (id,token_hash,user_id,expires_at,device_name,sign_in_method)
             VALUES ($1,$2,$3,$4,$5,'apple')`, [sessionId, sessionTokenHash(token), rider.id, new Date(now + 30 * 86_400_000), device],
          );
          await db.query(
            `INSERT INTO security_events (rider_id,event,session_id,device,created_at) VALUES ($1,$2,$3,$4,$5)`,
            [rider.id, isNew ? 'account_created' : 'login', sessionId, device, now],
          );
          await db.query(
            `DELETE FROM account_sessions WHERE token_hash IN (
               SELECT token_hash FROM account_sessions WHERE user_id = $1
               ORDER BY (id = $2) DESC, created_at DESC, id DESC OFFSET 10
             ) AND id <> $2`, [rider.id, sessionId],
          );
          return { riderId: rider.id, token, emailVerified: rider.email_verified_at !== null, termsAccepted: rider.terms_version === TERMS_VERSION };
        });
      } catch (error) {
        switch (duplicateConstraint(error)) {
          // Never auto-link a typed/password account because the addresses match.
          case 'users_email_lower_idx': return { error: 'email_conflict' };
          case 'users_username_lower_idx': return { error: 'username_taken' };
          case 'apple_account_identities_pkey': return { error: 'signup_required' };
          default: throw error;
        }
      }
    },
  };
}
