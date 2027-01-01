import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash } from './authStore.ts';
import { ensureMigrated, withTransaction } from './db.ts';

const PROTOCOL = 'rider-comms:private-device-key-package:v2';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const IDENTIFIER = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_PACKAGE_BYTES = 16_384;
type Operation = 'publish'|'claim';
type Descriptor = {riderId:string;deviceId:string;publicKey:string};
export type KeyPackageScope = {
  operation:Operation; kind:'friend'|'ride'; contextId:string; groupId:string; baseEpoch:string;
  publisherRiderId:string; publisherDeviceId:string; claimantRiderId:string; claimantDeviceId:string; digest:string;
};
type DirectoryScope = {deviceId:string;kind:'friend'|'ride';targetId:string};
type DirectorySnapshot = {eligible:boolean;members:Descriptor[]|null};
type Input = Record<string,unknown>;

/** Mandatory authoritative application adapter. Must use the same transaction,
 * lock canonical group state, confirm exact current generation/epoch, allowed
 * sponsor, and planned target membership; reject stale/replaced groups.
 * A current friendship/ride snapshot alone is NOT an implementation. */
export type BoundKeyPackagePlan = {planId:string;applicationRevision:string;expiresAt:Date;sponsorSessionHash:string};
export type KeyPackageEpochBinding = (client:PoolClient,scope:Readonly<KeyPackageScope>,members:readonly Descriptor[]) => Promise<BoundKeyPackagePlan|null>;
/** Public-only MLS implementation. Must parse exact TLS KeyPackage (no trailing
 * bytes), verify all MLS signatures, suite/version/capabilities, distinct keys,
 * canonical BasicCredential and exact registered Ed25519 key, and return its
 * signed lifetime. This callback must not possess device or content secrets. */
export type KeyPackageValidator = (exactTls:Buffer,publisher:Readonly<Descriptor>,now:Date) => Promise<{notBefore:number;notAfter:number}|null>;
export type KeyPackageAdapters = {bindEpoch:KeyPackageEpochBinding;validatePackage:KeyPackageValidator};

function bytes(value:unknown,min:number,max=min):Buffer|null {
  if(typeof value!=='string'||value.length>Math.ceil(max*4/3)||!(/^[A-Za-z0-9_-]+$/).test(value)) return null;
  const result=Buffer.from(value,'base64url');
  return result.length>=min&&result.length<=max&&result.toString('base64url')===value?result:null;
}
const validRevision=(value:unknown):value is string=>typeof value==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(value)&&BigInt(value)<=9223372036854775807n;
function validBinding(value:BoundKeyPackagePlan|null):value is BoundKeyPackagePlan {
  return Boolean(value&&uuid(value.planId)&&validRevision(value.applicationRevision)&&typeof value.sponsorSessionHash==='string'&&/^[0-9a-f]{64}$/.test(value.sponsorSessionHash)&&value.expiresAt instanceof Date&&Number.isFinite(value.expiresAt.getTime()));
}
function sameBinding(a:BoundKeyPackagePlan,b:BoundKeyPackagePlan|null):b is BoundKeyPackagePlan {return validBinding(b)&&a.planId===b.planId&&a.applicationRevision===b.applicationRevision&&a.sponsorSessionHash===b.sponsorSessionHash;}
function identifier(value:unknown):value is string {return typeof value==='string'&&IDENTIFIER.test(value);}
function uuid(value:unknown):value is string {return typeof value==='string'&&UUID.test(value);}
function parse(input:Input):KeyPackageScope|null {
  const {operation,kind,contextId,groupId,baseEpoch,publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,digest}=input;
  if((operation!=='publish'&&operation!=='claim')||(kind!=='friend'&&kind!=='ride')||
    !identifier(contextId)||!identifier(publisherRiderId)||!identifier(claimantRiderId)||publisherRiderId===claimantRiderId||
    !uuid(publisherDeviceId)||!uuid(claimantDeviceId)||publisherDeviceId===claimantDeviceId||
    !bytes(groupId,16,64)||!bytes(digest,32)||typeof baseEpoch!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(baseEpoch)||
    BigInt(baseEpoch)>=9223372036854775807n) return null;
  // For friendship the context is the publisher's rider ID. Both participants
  // are bound separately; direction cannot be swapped without a new proof.
  if(kind==='friend'&&contextId!==publisherRiderId) return null;
  return {operation,kind,contextId,groupId:groupId as string,baseEpoch,publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,digest:digest as string};
}
export function keyPackageTranscript(scope:KeyPackageScope,riderId:string,challengeId:string,nonce:string,planId:string,applicationRevision:string):Buffer {
  return Buffer.from(JSON.stringify([PROTOCOL,scope.operation,riderId,scope.kind,scope.contextId,scope.groupId,scope.baseEpoch,
    scope.publisherRiderId,scope.publisherDeviceId,scope.claimantRiderId,scope.claimantDeviceId,scope.digest,planId,applicationRevision,challengeId,nonce]),'utf8');
}
function actor(scope:KeyPackageScope):string {return scope.operation==='publish'?scope.publisherRiderId:scope.claimantRiderId;}
function device(scope:KeyPackageScope):string {return scope.operation==='publish'?scope.publisherDeviceId:scope.claimantDeviceId;}
function directoryScope(scope:KeyPackageScope):DirectoryScope {
  return {deviceId:device(scope),kind:scope.kind,targetId:scope.kind==='ride'?scope.contextId:
    scope.operation==='publish'?scope.claimantRiderId:scope.publisherRiderId};
}
function verifyProof(key:Buffer,transcript:Buffer,signature:Buffer):boolean {
  try {return verify(null,transcript,createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key]),format:'der',type:'spki'}),signature);}
  catch{return false;}
}
function validLifetime(life:{notBefore:number;notAfter:number}|null,now:Date):life is {notBefore:number;notAfter:number} {
  const sec=Math.floor(now.getTime()/1000);
  return Boolean(life&&Number.isSafeInteger(life.notBefore)&&Number.isSafeInteger(life.notAfter)&&
    life.notBefore<=sec+60&&life.notAfter>sec&&life.notAfter<=sec+660&&life.notAfter-life.notBefore<=660&&life.notAfter>life.notBefore);
}
const SCOPE_FIELDS=['operation','kind','contextId','groupId','baseEpoch','publisherRiderId','publisherDeviceId','claimantRiderId','claimantDeviceId','digest'];
const exactFields=(input:Input,extra:string[])=>Object.keys(input).every(field=>SCOPE_FIELDS.includes(field)||extra.includes(field));

/** Never constructed without both mandatory adapters. This is a reservation,
 * not a transport grant, MLS commit approval or group epoch authority. */
export function createPrivateDeviceKeyPackages(pilot:Set<string>, adapters:KeyPackageAdapters|undefined,
  authorized:(client:PoolClient,riderId:string,bearer:string,fresh:boolean)=>Promise<boolean>,
  snapshot:(client:PoolClient,riderId:string,bearer:string,scope:DirectoryScope,pilot:Set<string>,key:Buffer)=>Promise<DirectorySnapshot>) {
  if(typeof adapters?.bindEpoch!=='function'||typeof adapters.validatePackage!=='function') return undefined;
  const transaction=async<T>(work:(client:PoolClient)=>Promise<T>)=>{
    await ensureMigrated();return withTransaction(work,'BEGIN ISOLATION LEVEL SERIALIZABLE');
  };
  const admission=async(client:PoolClient,riderId:string,bearer:string,scope:KeyPackageScope)=>{
    if(!await authorized(client,riderId,bearer,false)) return null;
    const {rows}=await client.query<{public_key:Buffer}>('SELECT public_key FROM private_device_identities WHERE id=$1 AND rider_id=$2 AND revoked_at IS NULL',[device(scope),riderId]);
    const key=rows[0]?.public_key;
    if(!key) return null;
    const result=await snapshot(client,riderId,bearer,directoryScope(scope),pilot,key);
    const members=result.members;
    if(!result.eligible||!members||!members.some(m=>m.riderId===scope.publisherRiderId&&m.deviceId===scope.publisherDeviceId)||
       !members.some(m=>m.riderId===scope.claimantRiderId&&m.deviceId===scope.claimantDeviceId)) return null;
    const binding=await adapters.bindEpoch(client,scope,members);
    if(!validBinding(binding)||(scope.operation==='claim'&&binding.sponsorSessionHash!==sessionTokenHash(bearer))) return null;
    return {key,members,binding,publisher:members.find(m=>m.deviceId===scope.publisherDeviceId)!};
  };
  return {
    async begin(riderId:string,bearer:string,input:Input){
      const scope=parse(input);
      if(!scope||!exactFields(input,[])||actor(scope)!==riderId||!pilot.has(riderId)||!bearer) return null;
      return transaction(async client=>{
        const admitted=await admission(client,riderId,bearer,scope);
        if(!admitted) return null;
        const {binding}=admitted;
        const challengeId=randomUUID(),nonce=randomBytes(32).toString('base64url');
        await client.query(`INSERT INTO private_key_package_challenges(rider_id,session_hash,publisher_device_id,claimant_device_id,id,nonce,scope,plan_id,application_revision,expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,LEAST(clock_timestamp()+interval '2 minutes',$10::timestamptz))
          ON CONFLICT(rider_id) DO UPDATE SET session_hash=excluded.session_hash,publisher_device_id=excluded.publisher_device_id,
          claimant_device_id=excluded.claimant_device_id,id=excluded.id,nonce=excluded.nonce,scope=excluded.scope,plan_id=excluded.plan_id,application_revision=excluded.application_revision,expires_at=excluded.expires_at`,
          [riderId,sessionTokenHash(bearer),scope.publisherDeviceId,scope.claimantDeviceId,challengeId,nonce,JSON.stringify(scope),binding.planId,binding.applicationRevision,binding.expiresAt]);
        return {protocol:PROTOCOL,riderId,...scope,challengeId,nonce,planId:binding.planId,applicationRevision:binding.applicationRevision,transportAvailable:false};
      });
    },
    async complete(riderId:string,bearer:string,input:Input){
      const scope=parse(input);
      if(!scope||!exactFields(input,['challengeId','signature','planId','applicationRevision',...(scope.operation==='publish'?['keyPackage']:[])])||
        actor(scope)!==riderId||!pilot.has(riderId)||!bearer||!uuid(input.challengeId)||!uuid(input.planId)||!validRevision(input.applicationRevision)) return null;
      return transaction(async client=>{
        const admissionResult=await admission(client,riderId,bearer,scope);
        if(!admissionResult||admissionResult.binding.planId!==input.planId||admissionResult.binding.applicationRevision!==input.applicationRevision) return null;
        const {rows}=await client.query<{nonce:string;expires_at:Date}>(`DELETE FROM private_key_package_challenges
          WHERE rider_id=$1 AND session_hash=$2 AND id=$3 AND scope=$4::jsonb AND plan_id=$5 AND application_revision=$6 AND expires_at>clock_timestamp()
          RETURNING nonce,expires_at`,[riderId,sessionTokenHash(bearer),input.challengeId,JSON.stringify(scope),input.planId,input.applicationRevision]);
        const challenge=rows[0],signature=bytes(input.signature,64);
        if(!challenge||!signature||!verifyProof(admissionResult.key,keyPackageTranscript(scope,riderId,input.challengeId as string,challenge.nonce,input.planId as string,input.applicationRevision as string),signature)) return null;
        const digest=bytes(scope.digest,32)!;
        const {rows:[clock]}=await client.query<{now:Date}>('SELECT clock_timestamp() AS now');
        const now=clock!.now;
        const stillFresh=async()=>{
          const {rows:[result]}=await client.query<{now:Date;expires_at:Date}>(
            'SELECT clock_timestamp() AS now,expires_at FROM account_sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp()',
            [riderId,sessionTokenHash(bearer)]);
          return result&&result.now<challenge.expires_at?result:null;
        };
        if(challenge.expires_at<=now) return null;
        if(scope.operation==='publish'){
          const tls=bytes(input.keyPackage,1,MAX_PACKAGE_BYTES);
          if(!tls||!createHash('sha256').update(tls).digest().equals(digest)) return null;
          const life=await adapters.validatePackage(tls,admissionResult.publisher,now);
          // Validator returns epoch seconds already cryptographically authenticated.
          const finalTime=await stillFresh();
          const finalBinding=await adapters.bindEpoch(client,scope,admissionResult.members);
          if(!finalTime||!validLifetime(life,finalTime.now)||!sameBinding(admissionResult.binding,finalBinding)||finalBinding.expiresAt<=finalTime.now) return null;
          const expiresAt=new Date(life.notAfter*1000),forgetAt=new Date((life.notAfter+60)*1000);
          if(!(await client.query(`INSERT INTO private_key_package_digests(digest,forget_at)
            VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING digest`,[digest,forgetAt])).rowCount) return null;
          await client.query(`INSERT INTO private_key_package_reservations(digest,publisher_device_id,claimant_device_id,publisher_session_hash,
            kind,context_id,group_id,base_epoch,plan_id,application_revision,key_package,expires_at)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[digest,scope.publisherDeviceId,scope.claimantDeviceId,
            sessionTokenHash(bearer),scope.kind,scope.contextId,bytes(scope.groupId,16,64),scope.baseEpoch,finalBinding.planId,finalBinding.applicationRevision,tls,expiresAt]);
          return {reserved:true,digest:scope.digest,planId:finalBinding.planId,applicationRevision:finalBinding.applicationRevision,expiresAt:new Date(Math.min(expiresAt.getTime(),finalBinding.expiresAt.getTime(),finalTime.expires_at.getTime())).toISOString(),transportAvailable:false};
        }
        // Atomic consume: even if the HTTP response is lost, package is not
        // recoverable, and the digest tombstone prevents re-publication.
        const {rows:claimed}=await client.query<{key_package:Buffer;expires_at:Date;publisher_session_hash:string;publisher_session_expires_at:Date}>(`DELETE FROM private_key_package_reservations p
          USING account_sessions s
          WHERE p.digest=$1 AND p.publisher_device_id=$2 AND p.claimant_device_id=$3 AND p.kind=$4 AND p.context_id=$5
          AND p.group_id=$6 AND p.base_epoch=$7 AND p.plan_id=$9 AND p.application_revision=$10 AND p.expires_at>clock_timestamp()
          AND s.token_hash=p.publisher_session_hash AND s.user_id=$8 AND s.expires_at>clock_timestamp()
          RETURNING p.key_package,p.expires_at,p.publisher_session_hash,s.expires_at AS publisher_session_expires_at`,[digest,scope.publisherDeviceId,scope.claimantDeviceId,scope.kind,
          scope.contextId,bytes(scope.groupId,16,64),scope.baseEpoch,scope.publisherRiderId,admissionResult.binding.planId,admissionResult.binding.applicationRevision]);
        const result=claimed[0];
        if(!result) return null;
        // Recheck validator on exact bytes before returning; fail closed on a
        // corrupted store, expired credential, or changed owner identity.
        if(!createHash('sha256').update(result.key_package).digest().equals(digest)) return null;
        const life=await adapters.validatePackage(result.key_package,admissionResult.publisher,now);
        const finalTime=await stillFresh();
        const finalBinding=await adapters.bindEpoch(client,scope,admissionResult.members);
        if(!finalTime||!validLifetime(life,finalTime.now)||result.expires_at.getTime()!==life.notAfter*1000||!sameBinding(admissionResult.binding,finalBinding)) return null;
        const expiresAt=new Date(Math.min(result.expires_at.getTime(),finalBinding.expiresAt.getTime(),finalTime.expires_at.getTime(),result.publisher_session_expires_at.getTime()));
        if(expiresAt<=finalTime.now)return null;
        const receiptId=randomUUID();
        // The payload was consumed atomically. Metadata receipt is scoped to
        // this exact plan and both sessions; it cannot authorize a later plan.
        await client.query(`INSERT INTO private_mls_claim_receipts(id,digest,plan_id,group_id,base_epoch,application_revision,
          publisher_device_id,claimant_device_id,publisher_session_hash,claimant_session_hash,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [receiptId,digest,finalBinding.planId,bytes(scope.groupId,16,64),scope.baseEpoch,finalBinding.applicationRevision,
           scope.publisherDeviceId,scope.claimantDeviceId,result.publisher_session_hash,sessionTokenHash(bearer),expiresAt]);
        return {claimed:true,receiptId,digest:scope.digest,planId:finalBinding.planId,applicationRevision:finalBinding.applicationRevision,
          groupId:scope.groupId,baseEpoch:scope.baseEpoch,keyPackage:result.key_package.toString('base64url'),
          expiresAt:expiresAt.toISOString(),transportAvailable:false};
      });
    },
  };
}
