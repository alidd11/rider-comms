import { createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash, TERMS_VERSION } from './authStore.ts';
import { ensureMigrated, withTransaction } from './db.ts';

const AUDIENCE='com.ridercomms.app';
const PERMISSION='private_mls_open';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BOUNDED=/^[A-Za-z0-9_-]{1,128}$/;
const DECIMAL=/^[1-9][0-9]{0,18}$/;
type Input={deviceId:string;nonce:string;generation:string;permission:typeof PERMISSION};
type Binding={session:string;publicKey:Buffer;accessGeneration:string;now:Date;expiresAt:Date};
type Context=Input&{riderId:string;session:string;publicKey:string};
type Challenge={challengeId:string;challenge:string};
export type NativeOpenGrantAuthority={
  audience:typeof AUDIENCE;
  publicKey:Buffer;
  // Must be independently pinned in signed native product and distinct from
  // device, MLS and receipt signing keys. No production configuration here.
  signOpenCoreGrant:(exactEnvelope:Buffer)=>Promise<Buffer>;
};
function bytes(v:unknown,n:number):Buffer|null{
  if(typeof v!=='string'||v.length!==Math.ceil(n*4/3)||!/^[A-Za-z0-9_-]+$/.test(v))return null;
  const b=Buffer.from(v,'base64url');
  return b.length===n&&b.toString('base64url')===v?b:null;
}
function validInput(v:unknown):v is Input{
  if(!v||typeof v!=='object')return false;
  const x=v as Partial<Input>;
  return typeof x.deviceId==='string'&&UUID.test(x.deviceId)&&bytes(x.nonce,32)!==null&&
    typeof x.generation==='string'&&DECIMAL.test(x.generation)&&BigInt(x.generation)<=9223372036854775807n&&x.permission===PERMISSION;
}
function verifyProof(key:Buffer,wire:Buffer,proof:Buffer):boolean{
  try{return key.length===32&&proof.length===64&&verify(null,wire,createPublicKey({
    key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key]),format:'der',type:'spki'}),proof);}
  catch{return false;}
}
export function nativeOpenCoreProof(c:Context,ch:Challenge):Buffer{
  return Buffer.from(JSON.stringify(['btslabs:private-native-session-proof:v1',AUDIENCE,c.riderId,c.deviceId,c.publicKey,c.nonce,
    c.session,c.generation,c.permission,ch.challengeId,ch.challenge]),'utf8');
}
function envelope(c:Context,issued:number,expiry:number,id:string):Buffer{
  return Buffer.from(JSON.stringify(['btslabs:private-native-session-grant:v1',AUDIENCE,c.riderId,c.deviceId,c.publicKey,c.nonce,
    c.session,c.generation,c.permission,String(issued),String(expiry),id]),'utf8');
}
function matches(a:Binding,b:Binding):boolean{
  return a.session===b.session&&a.accessGeneration===b.accessGeneration&&a.publicKey.equals(b.publicKey);
}
function context(riderId:string,input:Input,b:Binding):Context{return {...input,riderId,session:b.session,publicKey:b.publicKey.toString('base64url')};}

/** Staging only; actual device Ed25519 custody, current authenticated session,
 * explicit Rider pilot and distinct pinned authority required. No route, key
 * configuration, transport permission or group/epoch-less preview grant.
 * V1's Swift envelope cannot safely authorize voice or epoch previews. */
export function createPrivateNativeSessionGrantStore(enabled:boolean,pilot:readonly string[],authority?:NativeOpenGrantAuthority){
  if(!enabled||authority?.audience!==AUDIENCE||!Buffer.isBuffer(authority.publicKey)||authority.publicKey.length!==32||
    !authority.publicKey.some(x=>x!==0)||typeof authority.signOpenCoreGrant!=='function')return undefined;
  const allowed=new Set(pilot),authorityKey=Buffer.from(authority.publicKey),signGrant=authority.signOpenCoreGrant.bind(authority);
  const transaction=async<T>(fn:(client:PoolClient)=>Promise<T>)=>{await ensureMigrated();return withTransaction(fn);};
  async function current(client:PoolClient,riderId:string,bearer:string,deviceId:string):Promise<Binding|null>{
    // Same lock order as registry: account, session, then device/generation.
    if(!(await client.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.email_verified_at IS NOT NULL AND u.terms_version=$2
      AND u.terms_accepted_at IS NOT NULL AND NOT u.is_admin AND NOT EXISTS(SELECT 1 FROM staff_roles s WHERE s.rider_id=u.id)
      AND(u.suspended_at IS NULL OR u.suspended_until<=extract(epoch FROM clock_timestamp())*1000) FOR UPDATE OF u`,[riderId,TERMS_VERSION])).rowCount)return null;
    const {rows:[s]}=await client.query<{id:string;expires_at:Date}>(`SELECT id,expires_at FROM account_sessions
      WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() FOR UPDATE`,[riderId,sessionTokenHash(bearer)]);
    if(!s||!BOUNDED.test(s.id))return null;
    const {rows:[d]}=await client.query<{public_key:Buffer;generation:string;now:Date}>(`SELECT d.public_key,g.generation::text,clock_timestamp() AS now
      FROM private_device_identities d JOIN private_mls_access_generations g ON g.rider_id=d.rider_id
      WHERE d.id=$1 AND d.rider_id=$2 AND d.revoked_at IS NULL FOR UPDATE OF d,g`,[deviceId,riderId]);
    if(!d||d.public_key.length!==32||d.public_key.equals(authorityKey)||!d.public_key.some(x=>x!==0)||s.expires_at<=d.now)return null;
    return {session:s.id,publicKey:d.public_key,accessGeneration:d.generation,now:d.now,expiresAt:s.expires_at};
  }
  function allowedRequest(riderId:string,bearer:string,input:unknown):input is Input{
    return BOUNDED.test(riderId)&&allowed.has(riderId)&&Boolean(bearer)&&validInput(input);
  }
  return {
    async begin(riderId:string,bearer:string,input:unknown){
      if(!allowedRequest(riderId,bearer,input))return null;
      const request={...input};
      return transaction(async client=>{
        const live=await current(client,riderId,bearer,request.deviceId);if(!live)return null;
        const challengeId=randomUUID(),challenge=randomBytes(32).toString('base64url');
        const {rows:[row]}=await client.query<{expires_at:Date}>(`INSERT INTO private_native_open_challenges
          (device_id,rider_id,session_hash,id,nonce,generation,access_generation,challenge,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,LEAST(clock_timestamp()+interval '60 seconds',$9))
          ON CONFLICT(device_id) DO UPDATE SET rider_id=excluded.rider_id,session_hash=excluded.session_hash,id=excluded.id,
          nonce=excluded.nonce,generation=excluded.generation,access_generation=excluded.access_generation,challenge=excluded.challenge,expires_at=excluded.expires_at
          RETURNING expires_at`,[request.deviceId,riderId,sessionTokenHash(bearer),challengeId,request.nonce,request.generation,live.accessGeneration,challenge,live.expiresAt]);
        return {challengeId,challenge,session:live.session,publicKey:live.publicKey.toString('base64url'),expiresAt:row!.expires_at.toISOString()};
      });
    },
    async complete(riderId:string,bearer:string,input:unknown,challengeId:unknown,signature:unknown){
      if(!allowedRequest(riderId,bearer,input)||typeof challengeId!=='string'||!UUID.test(challengeId))return null;
      const request={...input},proof=bytes(signature,64);
      if(!proof)return null;
      const prepared=await transaction(async client=>{
        const live=await current(client,riderId,bearer,request.deviceId);if(!live)return null;
        const {rows:[row]}=await client.query<{challenge:string;expires_at:Date;now:Date}>(`DELETE FROM private_native_open_challenges
          WHERE device_id=$1 AND rider_id=$2 AND session_hash=$3 AND id=$4 AND nonce=$5 AND generation=$6 AND access_generation=$7
          AND expires_at>clock_timestamp() RETURNING challenge,expires_at,clock_timestamp() AS now`,
          [request.deviceId,riderId,sessionTokenHash(bearer),challengeId,request.nonce,request.generation,live.accessGeneration]);
        const c=context(riderId,request,live);
        if(!row||!verifyProof(live.publicKey,nativeOpenCoreProof(c,{challengeId,challenge:row.challenge}),proof))return null;
        const now=Math.floor(row.now.getTime()/1000),expiry=Math.min(now+60,Math.floor(live.expiresAt.getTime()/1000),Math.floor(row.expires_at.getTime()/1000));
        if(expiry<=now)return null;
        return {live,expiry,wire:envelope(c,now,expiry,randomUUID())};
      });
      if(!prepared)return null;
      let signed:Buffer;
      try{signed=await signGrant(Buffer.from(prepared.wire));}catch{return null;}
      if(!Buffer.isBuffer(signed)||signed.length!==64)return null;
      const verifiedSignature=Buffer.from(signed);
      if(!verifyProof(authorityKey,prepared.wire,verifiedSignature))return null;
      const fresh=await transaction(client=>current(client,riderId,bearer,request.deviceId));
      if(!fresh||!matches(prepared.live,fresh)||fresh.now.getTime()>=prepared.expiry*1000||fresh.expiresAt.getTime()<prepared.expiry*1000)return null;
      return {envelope:prepared.wire.toString('base64url'),signature:verifiedSignature.toString('base64url'),transportAvailable:false as const};
    },
  };
}
