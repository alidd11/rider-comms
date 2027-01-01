import { createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { createPrivateDeviceKeyPackages, type KeyPackageAdapters } from './privateDeviceKeyPackages.ts';
import { createPrivateDeviceGroupLedger } from './privateDeviceGroupLedger.ts';
import { createPrivateMlsCandidateStore } from './privateMlsCandidateStore.ts';
import { createPrivateMlsPromotionStore, type MetadataReceiptSigner } from './privateMlsPromotionStore.ts';
import { sessionTokenHash, TERMS_VERSION } from './authStore.ts';
import { ensureMigrated, getPool, withTransaction } from './db.ts';

const permitted = `u.id = $1 AND u.email_verified_at IS NOT NULL AND NOT u.is_admin
  AND NOT EXISTS (SELECT 1 FROM staff_roles s WHERE s.rider_id = u.id)
  AND (u.suspended_at IS NULL OR u.suspended_until <= extract(epoch FROM now()) * 1000)`;
const canonicalBytes = (value: unknown, size: number): Buffer | null => {
  if (typeof value !== 'string' || value.length !== Math.ceil(size * 4 / 3) || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === size && bytes.toString('base64url') === value ? bytes : null;
};

/** Public enrolment envelope, not a messaging protocol. Key must be Ed25519 raw 32 bytes. */
export function registrationTranscript(riderId: string, challenge: string, key: string): Buffer {
  return Buffer.from(JSON.stringify(['rider-comms:private-device-bootstrap:v1', riderId, challenge, key]), 'utf8');
}

async function authorized(client: PoolClient, riderId: string, bearer: string, fresh: boolean) {
  // Lock account before session throughout, matching existing passkey management.
  if (!(await client.query(`SELECT u.id FROM users u WHERE ${permitted} FOR UPDATE OF u`, [riderId])).rowCount) return false;
  return Boolean((await client.query(
    `SELECT id FROM account_sessions WHERE user_id = $1 AND token_hash = $2 AND expires_at > now()
      AND (NOT $3::boolean OR reauthenticated_at > now() - interval '5 minutes') FOR UPDATE`,
    [riderId, sessionTokenHash(bearer), fresh],
  )).rowCount);
}

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  await ensureMigrated();
  return withTransaction(work);
}

type AdmissionInput = { deviceId?: unknown; kind?: unknown; targetId?: unknown };
type Scope = { deviceId: string; kind: 'friend'|'ride'; targetId: string };
const validUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
const validIdentifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
function validScope<T extends AdmissionInput>(input: T): input is T & Scope {
  return validUuid(input.deviceId) && validIdentifier(input.targetId) && (input.kind === 'friend' || input.kind === 'ride');
}
const DIRECTORY_PROTOCOL = 'rider-comms:private-device-directory:v1';
export function directoryTranscript(riderId: string, deviceId: string, kind: Scope['kind'], targetId: string, challengeId: string, nonce: string): Buffer {
  return Buffer.from(JSON.stringify([DIRECTORY_PROTOCOL,riderId,deviceId,kind,targetId,challengeId,nonce]),'utf8');
}
type DeviceDescriptor = {riderId:string;deviceId:string;publicKey:string};
type Snapshot = {eligible:boolean;members:DeviceDescriptor[] | null};

/** One SQL statement for both admission and directory. No public key is
 * returned without the caller's verified credential being supplied. */
async function snapshot(db: Pick<PoolClient,'query'>, riderId:string, bearer:string, input:Scope, pilot:Set<string>, key?:Buffer, expiry?:Date):Promise<Snapshot> {
  const {rows} = await db.query<Snapshot>(`
        WITH roster AS (
          SELECT $1::text AS rider_id WHERE $3 = 'friend'
          UNION SELECT $4::text WHERE $3 = 'friend'
          UNION SELECT rider_id FROM ride_members WHERE $3 = 'ride' AND ride_id = $4
        ), eligible AS (
          SELECT u.id, d.id AS device_id, d.public_key FROM roster r
          JOIN users u ON u.id = r.rider_id
          JOIN private_device_identities d ON d.rider_id = u.id AND d.revoked_at IS NULL
          WHERE u.id = ANY($5::text[]) AND u.email_verified_at IS NOT NULL
            AND u.terms_version = $7 AND u.terms_accepted_at IS NOT NULL AND NOT u.is_admin
            AND NOT EXISTS (SELECT 1 FROM staff_roles s WHERE s.rider_id = u.id)
            AND (u.suspended_at IS NULL OR u.suspended_until <= extract(epoch FROM now()) * 1000)
        ), admission AS (SELECT
          EXISTS (SELECT 1 FROM eligible WHERE id = $1 AND device_id = $2::uuid AND ($8::bytea IS NULL OR public_key = $8))
          AND EXISTS (SELECT 1 FROM account_sessions WHERE user_id = $1 AND token_hash = $6 AND expires_at > clock_timestamp())
          AND (SELECT count(*) FROM roster) BETWEEN 2 AND 20
          AND NOT EXISTS (SELECT rider_id FROM roster EXCEPT SELECT id FROM eligible)
          AND NOT EXISTS (SELECT 1 FROM rider_blocks b JOIN roster a ON a.rider_id = b.rider_id
                           JOIN roster c ON c.rider_id = b.blocked_rider_id)
          AND CASE WHEN $3 = 'friend' THEN
            EXISTS (SELECT 1 FROM friendships WHERE rider_id = $1 AND friend_id = $4)
            AND EXISTS (SELECT 1 FROM friendships WHERE rider_id = $4 AND friend_id = $1)
          ELSE
            EXISTS (SELECT 1 FROM rides ride JOIN roster r ON r.rider_id = ride.created_by WHERE ride.id = $4)
            AND NOT EXISTS (SELECT 1 FROM ride_removed_members m JOIN roster r ON r.rider_id = m.rider_id WHERE m.ride_id = $4)
          END AND ($9::timestamptz IS NULL OR $9 > clock_timestamp()) AS eligible)
        SELECT admission.eligible, CASE WHEN $8::bytea IS NOT NULL AND admission.eligible THEN
          (SELECT json_agg(json_build_object('riderId', id, 'deviceId', device_id, 'publicKey', rtrim(translate(encode(public_key, 'base64'), '+/', '-_'), '=')) ORDER BY id COLLATE "C") FROM eligible)
          ELSE NULL END AS members FROM admission
      `, [riderId,input.deviceId,input.kind,input.targetId,[...pilot],sessionTokenHash(bearer),TERMS_VERSION,key ?? null,expiry ?? null]);
  return rows[0]!;
}

/** Explicitly injected, pilot-only foundation. Bootstrap one device only; revoked identity
 * cannot be replaced using account access alone. Future sponsor/recovery protocol must be
 * separately reviewed before adding devices or integrating messaging. */
export function createPrivateDeviceRegistry(pilotRiderIds: readonly string[], keyPackageAdapters?: KeyPackageAdapters, enableGroupLedger=false, enableCandidateStore=false, stagedMetadataSigner?:MetadataReceiptSigner) {
  const pilot = new Set(pilotRiderIds);
  const allowed = (id: string, bearer: string) => Boolean(bearer) && pilot.has(id);
  return {
    promotion: createPrivateMlsPromotionStore(enableGroupLedger&&enableCandidateStore,pilot,authorized,snapshot,stagedMetadataSigner),
    candidates: createPrivateMlsCandidateStore(enableGroupLedger&&enableCandidateStore,pilot,authorized,snapshot),
    groupLedger: createPrivateDeviceGroupLedger(enableGroupLedger,pilot,authorized,snapshot),
    keyPackages: createPrivateDeviceKeyPackages(pilot,keyPackageAdapters,authorized,snapshot),
    async list(riderId: string, bearer: string) {
      if (!allowed(riderId, bearer)) return null;
      return transaction(async client => {
        if (!await authorized(client, riderId, bearer, false)) return null;
        const { rows } = await client.query<{ id: string; created_at: Date; revoked_at: Date | null }>(
          'SELECT id, created_at, revoked_at FROM private_device_identities WHERE rider_id = $1', [riderId]);
        return rows.map(row => ({ id: row.id, createdAt: row.created_at.toISOString(), revokedAt: row.revoked_at?.toISOString() ?? null }));
      });
    },
    async begin(riderId: string, bearer: string) {
      if (!allowed(riderId, bearer)) return null;
      return transaction(async client => {
        if (!await authorized(client, riderId, bearer, true)) return null;
        if ((await client.query('SELECT id FROM private_device_identities WHERE rider_id = $1', [riderId])).rowCount) return null;
        const challenge = randomBytes(32).toString('base64url');
        await client.query(`INSERT INTO private_device_challenges (rider_id, session_hash, challenge, expires_at)
          VALUES ($1, $2, $3, now() + interval '2 minutes')
          ON CONFLICT (rider_id) DO UPDATE SET session_hash = excluded.session_hash,
          challenge = excluded.challenge, expires_at = excluded.expires_at`, [riderId, sessionTokenHash(bearer), challenge]);
        return { challenge, protocol: 'rider-comms:private-device-bootstrap:v1', riderId };
      });
    },
    async complete(riderId: string, bearer: string, input: { publicKey?: unknown; signature?: unknown }) {
      if (!allowed(riderId, bearer)) return null;
      return transaction(async client => {
        if (!await authorized(client, riderId, bearer, true)) return null;
        const { rows } = await client.query<{ challenge: string }>(
          `DELETE FROM private_device_challenges WHERE rider_id = $1 AND session_hash = $2
           AND expires_at > now() RETURNING challenge`, [riderId, sessionTokenHash(bearer)]);
        // First-ever bootstrap remains true even if a future migration permits multiple devices.
        if ((await client.query('SELECT 1 FROM private_device_identities WHERE rider_id=$1',[riderId])).rowCount) return null;
        const challenge = rows[0]?.challenge;
        const keyBytes = canonicalBytes(input.publicKey, 32);
        const signature = canonicalBytes(input.signature, 64);
        if (!challenge || !keyBytes || !signature) return null;
        // RFC 8410 Ed25519 SubjectPublicKeyInfo prefix, fixed algorithm/no parameters.
        const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), keyBytes]), format: 'der', type: 'spki' });
        if (!verify(null, registrationTranscript(riderId, challenge, keyBytes.toString('base64url')), key, signature)) return null;
        const id = randomUUID();
        const inserted = await client.query(`INSERT INTO private_device_identities (id, rider_id, public_key)
          VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id`, [id, riderId, keyBytes]);
        return inserted.rowCount ? { id } : null;
      });
    },
    /** A current membership eligibility check, NOT a lease, device proof, MLS
     * epoch or authorization to send any data. No keys or roster disclosed. */
    async checkAdmission(riderId: string, bearer: string, input: AdmissionInput) {
      if (!allowed(riderId, bearer) || !validScope(input)) return false;
      await ensureMigrated();
      return (await snapshot(getPool(), riderId, bearer, input, pilot)).eligible;
    },
    async beginDirectory(riderId: string, bearer: string, input: AdmissionInput) {
      if (!allowed(riderId, bearer) || !validIdentifier(riderId) || !validScope(input)) return null;
      return transaction(async client => {
        if (!await authorized(client, riderId, bearer, false)) return null;
        if (!(await snapshot(client, riderId, bearer, input, pilot)).eligible) return null;
        const challengeId = randomUUID(), nonce = randomBytes(32).toString('base64url');
        await client.query(`INSERT INTO private_device_directory_challenges
          (rider_id,session_hash,device_id,kind,target_id,id,nonce,expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+interval '2 minutes')
          ON CONFLICT (rider_id) DO UPDATE SET session_hash=excluded.session_hash,
          device_id=excluded.device_id,kind=excluded.kind,target_id=excluded.target_id,
          id=excluded.id,nonce=excluded.nonce,expires_at=excluded.expires_at`,
          [riderId,sessionTokenHash(bearer),input.deviceId,input.kind,input.targetId,challengeId,nonce]);
        return { protocol: DIRECTORY_PROTOCOL, riderId, deviceId: input.deviceId, kind: input.kind,
          targetId: input.targetId, challengeId, nonce };
      });
    },
    async completeDirectory(riderId: string, bearer: string, input: AdmissionInput & { challengeId?: unknown; signature?: unknown }) {
      if (!allowed(riderId, bearer) || !validIdentifier(riderId) || !validScope(input) || !validUuid(input.challengeId)) return null;
      return transaction(async client => {
        if (!await authorized(client, riderId, bearer, false)) return null;
        const { rows: consumed } = await client.query<{nonce: string; expires_at: Date}>(
          `DELETE FROM private_device_directory_challenges
           WHERE rider_id=$1 AND session_hash=$2 AND device_id=$3 AND kind=$4 AND target_id=$5
             AND id=$6 AND expires_at > clock_timestamp() RETURNING nonce,expires_at`,
          [riderId,sessionTokenHash(bearer),input.deviceId,input.kind,input.targetId,input.challengeId]);
        const challenge = consumed[0];
        const signature = canonicalBytes(input.signature,64);
        if (!challenge || !signature) return null;
        const { rows: keyRows } = await client.query<{public_key:Buffer}>(
          'SELECT public_key FROM private_device_identities WHERE id=$1 AND rider_id=$2 AND revoked_at IS NULL',
          [input.deviceId,riderId]);
        const keyBytes = keyRows[0]?.public_key;
        if (!keyBytes) return null;
        const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), keyBytes]), format: 'der', type: 'spki' });
        if (!verify(null,directoryTranscript(riderId,input.deviceId,input.kind,input.targetId,input.challengeId as string,challenge.nonce),key,signature)) return null;
        // The only output is a current membership snapshot. A changed or
        // revoked requester key cannot pass the final snapshot predicate.
        const result = await snapshot(client,riderId,bearer,input,pilot,keyBytes,challenge.expires_at);
        return result.eligible && result.members ? {members:result.members,transportAvailable:false as const} : null;
      });
    },
    async revoke(riderId: string, bearer: string, id: unknown) {
      if (!allowed(riderId, bearer) || typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return false;
      return transaction(async client => {
        if (!await authorized(client, riderId, bearer, true)) return false;
        const revoked = await client.query(`UPDATE private_device_identities SET revoked_at = coalesce(revoked_at, now())
          WHERE id = $1 AND rider_id = $2 RETURNING id`, [id, riderId]);
        if (!revoked.rowCount) return false;
        await client.query('DELETE FROM private_committed_scope_challenges WHERE rider_id=$1 AND device_id=$2',[riderId,id]);
        await client.query('DELETE FROM private_native_open_challenges WHERE rider_id=$1 AND device_id=$2',[riderId,id]);
        await client.query('DELETE FROM private_device_directory_challenges WHERE rider_id=$1 AND device_id=$2',[riderId,id]);
        await client.query('DELETE FROM private_device_sponsor_ceremonies WHERE rider_id=$1 AND sponsor_device_id=$2',[riderId,id]);
        await client.query('DELETE FROM private_key_package_challenges WHERE publisher_device_id=$1 OR claimant_device_id=$1',[id]);
        await client.query('DELETE FROM private_key_package_reservations WHERE publisher_device_id=$1 OR claimant_device_id=$1',[id]);
        await client.query('DELETE FROM private_mls_group_challenges WHERE device_id=$1 OR target_device_id=$1',[id]);
        await client.query('DELETE FROM private_mls_epoch_plans WHERE sponsor_device_id=$1 OR target_device_id=$1 OR id IN (SELECT plan_id FROM private_mls_plan_members WHERE device_id=$1)',[id]);
        return true;
      });
    },
  };
}

export type PrivateDeviceRegistry = ReturnType<typeof createPrivateDeviceRegistry>;
