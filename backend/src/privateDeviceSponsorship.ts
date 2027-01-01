/** Staged proof ceremony. NOT a device registration, route, or authority adapter. */
import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash, TERMS_VERSION } from './authStore.ts';
import { ensureMigrated, withTransaction } from './db.ts';

const AUDIENCE = 'rider-comms';
const MAX_DEVICES = 4;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/;
const ID = /^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const HEX = /^[0-9a-f]{64}$(?![\s\S])/;
const validUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
function bytes(v: unknown, length: number): Buffer | null {
  if (typeof v !== 'string' || v.length !== Math.ceil(length*4/3) || !/^[A-Za-z0-9_-]+$(?![\s\S])/.test(v)) return null;
  const value = Buffer.from(v,'base64url');
  return value.length === length && value.toString('base64url') === v ? value : null;
}
const nonce = () => randomBytes(32).toString('base64url');
const exact = (input: Record<string, unknown>, fields: string[]) => input && Object.keys(input).length === fields.length && fields.every(f => Object.hasOwn(input,f));
type Row = {
  id: string; rider_id: string; audience: typeof AUDIENCE; sponsor_device_id: string; sponsor_public_key: Buffer;
  target_device_id: string; target_public_key: Buffer; target_session_hash: string; target_session_id: string;
  sponsor_session_hash: string | null; sponsor_session_id: string | null; nonce: string; sponsor_nonce: string | null; expires_at: Date;
};
export type SponsorEnvelope = { requestId:string; riderId:string; audience:typeof AUDIENCE; sponsorDeviceId:string;
  sponsorPublicKey:string; targetDeviceId:string; targetPublicKey:string; targetSessionId:string;
  sponsorSessionId:string; nonce:string; sponsorNonce:string; expiry:string };
function envelope(r: Row): SponsorEnvelope | null {
  if (!r.sponsor_session_id || !r.sponsor_nonce) return null;
  return { requestId:r.id, riderId:r.rider_id, audience:r.audience, sponsorDeviceId:r.sponsor_device_id,
    sponsorPublicKey:r.sponsor_public_key.toString('base64url'), targetDeviceId:r.target_device_id,
    targetPublicKey:r.target_public_key.toString('base64url'), targetSessionId:r.target_session_id,
    sponsorSessionId:r.sponsor_session_id, nonce:r.nonce, sponsorNonce:r.sponsor_nonce, expiry:r.expires_at.toISOString() };
}
export function sponsorshipTranscript(e: SponsorEnvelope, purpose: 'target'|'sponsor'|'comparison'): Buffer {
  return Buffer.from(JSON.stringify([`rider-comms:private-device-sponsorship:${purpose}:v1`,e.requestId,e.riderId,e.audience,
    e.sponsorDeviceId,e.sponsorPublicKey,e.targetDeviceId,e.targetPublicKey,e.targetSessionId,e.sponsorSessionId,e.nonce,e.sponsorNonce,e.expiry]),'utf8');
}
export function sponsorshipComparison(e: SponsorEnvelope) { return createHash('sha256').update(sponsorshipTranscript(e,'comparison')).digest('hex'); }
function verified(e: SponsorEnvelope, purpose:'target'|'sponsor', signature: unknown) {
  const sig=bytes(signature,64), key=bytes(purpose==='target'?e.targetPublicKey:e.sponsorPublicKey,32);
  if (!sig || !key) return false;
  try { return verify(null,sponsorshipTranscript(e,purpose), createPublicKey({ key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key]),format:'der',type:'spki' }),sig); }
  catch { return false; }
}
async function lockAccount(db:PoolClient, riderId:string) {
  return Boolean((await db.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.email_verified_at IS NOT NULL AND u.terms_version=$2
    AND u.terms_accepted_at IS NOT NULL AND NOT u.is_admin AND NOT EXISTS (SELECT 1 FROM staff_roles s WHERE s.rider_id=u.id)
    AND (u.suspended_at IS NULL OR u.suspended_until <= extract(epoch FROM clock_timestamp())*1000) FOR UPDATE OF u`,[riderId,TERMS_VERSION])).rowCount);
}
async function sessions(db:PoolClient,riderId:string,hashes:string[]) {
  const {rows}=await db.query<{id:string;token_hash:string}>(`SELECT id,token_hash FROM account_sessions WHERE user_id=$1 AND token_hash=ANY($2::text[])
    AND expires_at>clock_timestamp() AND reauthenticated_at>clock_timestamp()-interval '5 minutes' ORDER BY token_hash FOR UPDATE`,[riderId,hashes]);
  return new Map(rows.map(r=>[r.token_hash,r.id]));
}
async function sponsor(db:PoolClient,riderId:string,deviceId:string) {
  const {rows}=await db.query<{public_key:Buffer}>(`SELECT public_key FROM private_device_identities WHERE rider_id=$1 AND id=$2 AND revoked_at IS NULL FOR UPDATE`,[riderId,deviceId]);
  return rows[0]?.public_key ?? null;
}
async function count(db:PoolClient,riderId:string) {
  const {rows}=await db.query<{count:string}>(`SELECT ((SELECT count(*) FROM private_device_identities WHERE rider_id=$1 AND revoked_at IS NULL)+
    (SELECT count(*) FROM private_device_sponsor_ceremonies WHERE rider_id=$1 AND proven_at IS NOT NULL AND expires_at>clock_timestamp()))::text AS count`,[riderId]);
  return Number(rows[0]?.count);
}
// Account lock serializes ceremony mutations. Read without a row lock here:
// session revocation may cascade-delete the ceremony, so lock sessions first.
async function pending(db:PoolClient,riderId:string,id:string) {
  const {rows}=await db.query<Row>(`SELECT * FROM private_device_sponsor_ceremonies WHERE rider_id=$1 AND id=$2 AND proven_at IS NULL AND expires_at>clock_timestamp()`,[riderId,id]);
  return rows[0] ?? null;
}
async function tx<T>(work:(db:PoolClient)=>Promise<T>) { await ensureMigrated(); return withTransaction(work); }

/** Explicit test-only dependency, intentionally not imported by any production
 * registry or route. Every result remains non-authorizing, transport false. */
export function createPrivateDeviceSponsorshipForTests(options:{testOnly:true;pilotRiderIds:readonly string[]}) {
  const pilot=new Set(options.pilotRiderIds);
  const allowed=(riderId:string,bearer:string)=>options.testOnly===true && ID.test(riderId) && pilot.has(riderId) && Boolean(bearer);
  return {
    async begin(riderId:string,bearer:string,input:Record<string,unknown>) {
      if (!allowed(riderId,bearer)||!exact(input,['audience','sponsorDeviceId','targetPublicKey'])||input.audience!==AUDIENCE||!validUuid(input.sponsorDeviceId)) return null;
      const key=bytes(input.targetPublicKey,32); if (!key) return null;
      const sponsorId=input.sponsorDeviceId, hash=sessionTokenHash(bearer);
      return tx(async db=>{
        if (!await lockAccount(db,riderId)) return null;
        const targetSession=(await sessions(db,riderId,[hash])).get(hash); if (!targetSession) return null;
        const sponsorKey=await sponsor(db,riderId,sponsorId); if (!sponsorKey||sponsorKey.equals(key)||await count(db,riderId)>=MAX_DEVICES) return null;
        if ((await db.query('SELECT 1 FROM private_device_identities WHERE public_key=$1',[key])).rowCount) return null;
        await db.query('DELETE FROM private_device_sponsor_ceremonies WHERE rider_id=$1 AND expires_at<=clock_timestamp()',[riderId]);
        const id=randomUUID();
        const inserted=await db.query(`INSERT INTO private_device_sponsor_ceremonies(id,rider_id,audience,sponsor_device_id,sponsor_public_key,target_device_id,target_public_key,target_session_hash,target_session_id,nonce,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,date_trunc('milliseconds',clock_timestamp()+interval '2 minutes')) ON CONFLICT DO NOTHING RETURNING id`,
          [id,riderId,AUDIENCE,sponsorId,sponsorKey,randomUUID(),key,hash,targetSession,nonce()]);
        return inserted.rowCount?{requestId:id,transportAvailable:false as const}:null;
      });
    },
    async bindSponsor(riderId:string,bearer:string,requestId:unknown) {
      if (!allowed(riderId,bearer)||!validUuid(requestId)) return null;
      const hash=sessionTokenHash(bearer);
      return tx(async db=>{
        if (!await lockAccount(db,riderId)) return null;
        const r=await pending(db,riderId,requestId); if (!r||r.sponsor_session_hash||r.target_session_hash===hash) return null;
        const live=await sessions(db,riderId,[r.target_session_hash,hash]);
        const sponsorSession=live.get(hash); if (!sponsorSession||live.get(r.target_session_hash)!==r.target_session_id) return null;
        const key=await sponsor(db,riderId,r.sponsor_device_id); if (!key||!key.equals(r.sponsor_public_key)) return null;
        const {rows}=await db.query<Row>(`UPDATE private_device_sponsor_ceremonies SET sponsor_session_hash=$1,sponsor_session_id=$2,sponsor_nonce=$3 WHERE id=$4 AND expires_at>clock_timestamp() RETURNING *`,[hash,sponsorSession,nonce(),requestId]);
        return rows[0]?envelope(rows[0]):null;
      });
    },
    async targetChallenge(riderId:string,bearer:string,requestId:unknown) {
      if (!allowed(riderId,bearer)||!validUuid(requestId)) return null;
      const hash=sessionTokenHash(bearer);
      return tx(async db=>{
        if (!await lockAccount(db,riderId)) return null;
        const r=await pending(db,riderId,requestId);
        if (!r||r.target_session_hash!==hash||!r.sponsor_session_hash) return null;
        const live=await sessions(db,riderId,[hash,r.sponsor_session_hash]);
        if (live.get(hash)!==r.target_session_id||live.get(r.sponsor_session_hash)!==r.sponsor_session_id) return null;
        const key=await sponsor(db,riderId,r.sponsor_device_id); if (!key||!key.equals(r.sponsor_public_key)) return null;
        return envelope(r);
      });
    },
    async complete(riderId:string,bearer:string,input:Record<string,unknown>) {
      if (!allowed(riderId,bearer)||!exact(input,['requestId','targetSignature','sponsorSignature','independentComparison'])||!validUuid(input.requestId)) return null;
      const hash=sessionTokenHash(bearer), id=input.requestId;
      return tx(async db=>{
        if (!await lockAccount(db,riderId)) return null;
        const r=await pending(db,riderId,id); if (!r||r.target_session_hash!==hash||!r.sponsor_session_hash) return null;
        const live=await sessions(db,riderId,[hash,r.sponsor_session_hash]);
        const key=await sponsor(db,riderId,r.sponsor_device_id), e=envelope(r);
        // Consume failure for the exact bound target, not arbitrary unauthenticated requests.
        const deny=async()=>{await db.query('DELETE FROM private_device_sponsor_ceremonies WHERE id=$1',[id]);return null;};
        if (!e||live.get(hash)!==r.target_session_id||live.get(r.sponsor_session_hash)!==r.sponsor_session_id||!key||!key.equals(r.sponsor_public_key)||
          await count(db,riderId)>=MAX_DEVICES||typeof input.independentComparison!=='string'||!HEX.test(input.independentComparison)||sponsorshipComparison(e)!==input.independentComparison||
          !verified(e,'target',input.targetSignature)||!verified(e,'sponsor',input.sponsorSignature)) return deny();
        if ((await db.query('SELECT 1 FROM private_device_identities WHERE public_key=$1 OR id=$2',[r.target_public_key,r.target_device_id])).rowCount) return deny();
        const update=await db.query('UPDATE private_device_sponsor_ceremonies SET proven_at=clock_timestamp() WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id',[id]);
        return update.rowCount?{candidateDeviceId:r.target_device_id,verifiedProof:true as const,transportAvailable:false as const,registered:false as const}:null;
      });
    },
  };
}
