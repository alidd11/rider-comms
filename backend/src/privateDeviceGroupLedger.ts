import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash } from './authStore.ts';
import { ensureMigrated, withTransaction } from './db.ts';
import type { KeyPackageEpochBinding } from './privateDeviceKeyPackages.ts';
import { privateMlsEligibilityDigest } from './privateMlsEligibility.ts';
import { requiredAcks, validCandidate, type MlsCandidate } from './privateMlsCandidateContract.ts';

const PROTOCOL='rider-comms:private-device-group-ledger:v1';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
type Kind='friend'|'ride';
type Operation='init'|'add'|'remove'|'rekey';
type Descriptor={riderId:string;deviceId:string;publicKey:string};
type DirectoryScope={deviceId:string;kind:Kind;targetId:string};
type DirectorySnapshot={eligible:boolean;members:Descriptor[]|null};
type Request=DirectoryScope&{operation:Operation;groupId:string;baseEpoch:string;targetDeviceId:string|null};
type Scope={key:string;friendLow:string|null;friendHigh:string|null;rideId:string|null};
type LedgerRow={group_id:Buffer;scope_key:string;epoch:string;application_revision:string;epoch_application_revision:string;roster_digest:Buffer;roster_count:number};
type PlanRow={id:string;operation:Exclude<Operation,'init'>;base_epoch:string;application_revision:string;candidate_consumed:boolean;sponsor_device_id:string;sponsor_session_hash:string;target_device_id:string|null;next_digest:Buffer;next_count:number;eligible_digest:Buffer;eligibility_generation_digest:Buffer;expires_at:Date};
type Input=Record<string,unknown>;
function bytes(value:unknown,min:number,max=min):Buffer|null {
  if(typeof value!=='string'||value.length>Math.ceil(max*4/3)||!(/^[A-Za-z0-9_-]+$/).test(value))return null;
  const result=Buffer.from(value,'base64url');
  return result.length>=min&&result.length<=max&&result.toString('base64url')===value?result:null;
}
function id(value:unknown):value is string{return typeof value==='string'&&ID.test(value);}
function uuid(value:unknown):value is string{return typeof value==='string'&&UUID.test(value);}
function parse(input:Input):Request|null {
  const {kind,targetId,deviceId,operation,groupId,baseEpoch,targetDeviceId}=input;
  if((kind!=='friend'&&kind!=='ride')||!id(targetId)||!uuid(deviceId)||!bytes(groupId,16,64)||
    (operation!=='init'&&operation!=='add'&&operation!=='remove'&&operation!=='rekey')||
    typeof baseEpoch!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(baseEpoch)||BigInt(baseEpoch)>=9223372036854775807n||
    (operation==='init'&&baseEpoch!=='0')||
    ((operation==='add'||operation==='remove')?(!uuid(targetDeviceId)||targetDeviceId===deviceId):targetDeviceId!==null))return null;
  return {kind,targetId,deviceId,operation,groupId:groupId as string,baseEpoch,targetDeviceId:targetDeviceId as string|null};
}
function canonicalScope(riderId:string,kind:Kind,targetId:string):Scope|null {
  if(!id(riderId)||!id(targetId))return null;
  if(kind==='ride')return {key:'ride:'+targetId,friendLow:null,friendHigh:null,rideId:targetId};
  if(riderId===targetId)return null;
  const [low,high]=[riderId,targetId].sort();
  return {key:'friend:'+low+':'+high,friendLow:low!,friendHigh:high!,rideId:null};
}
function sortRoster(roster:readonly Descriptor[]){return [...roster].sort((a,b)=>a.deviceId<b.deviceId?-1:a.deviceId>b.deviceId?1:0);}
export function groupRosterDigest(roster:readonly Descriptor[]):Buffer {
  return createHash('sha256').update(JSON.stringify(['rider-comms:private-device-group-roster:v1',
    sortRoster(roster).map(m=>[m.riderId,m.deviceId,m.publicKey])]),'utf8').digest();
}
function equal(a:Descriptor,b:Descriptor){return a.riderId===b.riderId&&a.deviceId===b.deviceId&&a.publicKey===b.publicKey;}
export function groupLedgerTranscript(riderId:string,request:Request,scopeKey:string,baseDigest:string,nextDigest:string,eligibleDigest:string,applicationRevision:string,challengeId:string,nonce:string):Buffer {
  return Buffer.from(JSON.stringify([PROTOCOL,riderId,request.operation,scopeKey,request.kind,request.targetId,request.deviceId,
    request.groupId,request.baseEpoch,request.targetDeviceId,baseDigest,nextDigest,eligibleDigest,applicationRevision,challengeId,nonce]),'utf8');
}
function verifyProof(key:Buffer,transcript:Buffer,signature:Buffer):boolean {
  try{return verify(null,transcript,createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key]),format:'der',type:'spki'}),signature);}
  catch{return false;}
}
async function lockGroup(client:PoolClient,groupId:string):Promise<LedgerRow|null>{
  const {rows}=await client.query<LedgerRow>('SELECT group_id,scope_key,epoch::text,application_revision::text,epoch_application_revision::text,roster_digest,roster_count FROM private_mls_groups WHERE group_id=$1 FOR UPDATE',[bytes(groupId,16,64)]);
  return rows[0]??null;
}
async function loadRoster(client:PoolClient,group:LedgerRow):Promise<Descriptor[]|null>{
  const {rows}=await client.query<{rider_id:string;device_id:string;public_key:Buffer}>(`SELECT d.rider_id,m.device_id,m.public_key
    FROM private_mls_group_members m JOIN private_device_identities d ON d.id=m.device_id WHERE m.group_id=$1`,[group.group_id]);
  const roster=sortRoster(rows.map(r=>({riderId:r.rider_id,deviceId:r.device_id,publicKey:r.public_key.toString('base64url')})));
  if(!roster.length||roster.length!==group.roster_count||!groupRosterDigest(roster).equals(group.roster_digest))return null;
  return roster;
}
function nextRoster(operation:Exclude<Operation,'init'>,actor:string,target:string|null,base:readonly Descriptor[],eligible:readonly Descriptor[]):Descriptor[]|null {
  const actorMember=base.find(m=>m.deviceId===actor);
  if(!actorMember||!eligible.some(m=>equal(m,actorMember)))return null;
  const targetMember=target?base.find(m=>m.deviceId===target):undefined;
  // Every retained old member must still match the fresh eligible directory,
  // including its pinned key. Never recreate a missing member from account ID.
  if(base.some(m=>m.deviceId!==(operation==='remove'?target:null)&&!eligible.some(e=>equal(e,m))))return null;
  if(operation==='add'){
    const addition=eligible.find(m=>m.deviceId===target);
    return !targetMember&&addition&&base.length<20?sortRoster([...base,addition]):null;
  }
  if(operation==='remove'){
    // A removal is only allowed once the target is no longer in the current
    // application roster. If directory cannot establish remaining membership,
    // the entire operation is unavailable rather than bypassing eligibility.
    return targetMember&&target!==actor&&!eligible.some(e=>e.deviceId===target)?sortRoster(base.filter(m=>m.deviceId!==target)):null;
  }
  return target===null?sortRoster(base):null;
}
async function planRow(client:PoolClient,groupId:Buffer):Promise<PlanRow|null>{
  const {rows}=await client.query<PlanRow>(`SELECT p.id,p.operation,p.base_epoch::text,p.application_revision::text,p.candidate_consumed,p.sponsor_device_id,p.sponsor_session_hash,p.target_device_id,p.next_digest,p.next_count,p.eligible_digest,p.eligibility_generation_digest,LEAST(p.expires_at,s.expires_at) AS expires_at
    FROM private_mls_epoch_plans p JOIN account_sessions s ON s.token_hash=p.sponsor_session_hash
    WHERE p.group_id=$1 AND p.expires_at>clock_timestamp() AND s.expires_at>clock_timestamp() FOR UPDATE OF p`,[groupId]);
  return rows[0]??null;
}
async function loadPlanRoster(client:PoolClient,plan:PlanRow):Promise<Descriptor[]|null>{
  const {rows}=await client.query<{rider_id:string;device_id:string;public_key:Buffer}>(`SELECT d.rider_id,m.device_id,m.public_key
    FROM private_mls_plan_members m JOIN private_device_identities d ON d.id=m.device_id WHERE m.plan_id=$1`,[plan.id]);
  const members=sortRoster(rows.map(r=>({riderId:r.rider_id,deviceId:r.device_id,publicKey:r.public_key.toString('base64url')})));
  return members.length===plan.next_count&&groupRosterDigest(members).equals(plan.next_digest)?members:null;
}

/** Concrete access-control adapter for the staged group ledger. Locks group
 * and plan within the reservation transaction. It says nothing about MLS
 * authenticity, and cannot promote a plan, accept a Commit, or grant transport. */
export const bindStoredGroupEpoch:KeyPackageEpochBinding=async(client,scope,members)=>{
  const canonical=canonicalScope(scope.claimantRiderId,scope.kind,scope.kind==='friend'?scope.publisherRiderId:scope.contextId);
  if(!canonical||(scope.kind==='friend'&&scope.contextId!==scope.publisherRiderId))return null;
  const group=await lockGroup(client,scope.groupId);
  if(!group||group.scope_key!==canonical.key||group.epoch!==scope.baseEpoch)return null;
  const base=await loadRoster(client,group),plan=await planRow(client,group.group_id),generation=await privateMlsEligibilityDigest(client,members);
  if(!base||!plan||!generation||!generation.equals(plan.eligibility_generation_digest)||plan.candidate_consumed||plan.operation!=='add'||plan.base_epoch!==group.epoch||plan.application_revision!==group.application_revision||
    plan.sponsor_device_id!==scope.claimantDeviceId||plan.target_device_id!==scope.publisherDeviceId||
    !groupRosterDigest(members).equals(plan.eligible_digest))return null;
  if(!members.some(m=>m.deviceId===scope.claimantDeviceId&&m.riderId===scope.claimantRiderId)||
    !members.some(m=>m.deviceId===scope.publisherDeviceId&&m.riderId===scope.publisherRiderId))return null;
  const next=nextRoster('add',plan.sponsor_device_id,plan.target_device_id,base,members);
  const stored=await loadPlanRoster(client,plan);
  return next&&stored&&groupRosterDigest(next).equals(plan.next_digest)&&groupRosterDigest(stored).equals(plan.next_digest)?
    {planId:plan.id,applicationRevision:plan.application_revision,expiresAt:plan.expires_at,sponsorSessionHash:plan.sponsor_session_hash}:null;
};

/** Exact live stored plan rederivation for the non-promoting candidate store.
 * Caller must use the same SERIALIZABLE transaction and a freshly authenticated
 * directory snapshot. This binds access metadata only, never MLS semantics. */
export async function bindStoredCandidatePlan(client:PoolClient,candidate:MlsCandidate,members:readonly Descriptor[]){
  if(!validCandidate(candidate))return null;
  const group=await lockGroup(client,candidate.groupId);
  if(!group||group.scope_key!==candidate.scopeKey||group.epoch!==candidate.baseEpoch||
    group.application_revision!==candidate.applicationRevision||
    group.roster_digest.toString('base64url')!==candidate.baseRosterDigest)return null;
  const base=await loadRoster(client,group),plan=await planRow(client,group.group_id),generation=await privateMlsEligibilityDigest(client,members);
  if(!base||!plan||!generation||!generation.equals(plan.eligibility_generation_digest)||plan.id!==candidate.planId||plan.base_epoch!==candidate.baseEpoch||
    plan.application_revision!==candidate.applicationRevision||plan.operation!==candidate.operation||
    plan.sponsor_device_id!==candidate.actorDeviceId||plan.target_device_id!==candidate.targetDeviceId||
    plan.next_digest.toString('base64url')!==candidate.nextRosterDigest||
    plan.eligible_digest.toString('base64url')!==candidate.eligibleDigest||
    !groupRosterDigest(members).equals(plan.eligible_digest)||
    !members.some(m=>m.riderId===candidate.actorRiderId&&m.deviceId===candidate.actorDeviceId))return null;
  const next=nextRoster(plan.operation,plan.sponsor_device_id,plan.target_device_id,base,members);
  const stored=await loadPlanRoster(client,plan);
  if(!next||!stored||!groupRosterDigest(next).equals(plan.next_digest)||!groupRosterDigest(stored).equals(plan.next_digest))return null;
  const required=requiredAcks(candidate,base.map(m=>m.deviceId),next.map(m=>m.deviceId));
  return required?{base,next,required,expiresAt:plan.expires_at,sponsorSessionHash:plan.sponsor_session_hash}:null;
}

/** Receipt retrieval gate for already-promoted metadata. Fresh full eligible
 * directory and current normalized group roster must still match BOTH
 * application and private account generations. Not a transport grant. */
export async function bindStoredAcceptedEpoch(client:PoolClient,candidate:MlsCandidate,members:readonly Descriptor[],generationDigest:Buffer){
  const group=await lockGroup(client,candidate.groupId);
  if(!group||group.scope_key!==candidate.scopeKey||group.epoch!==candidate.nextEpoch||
    group.application_revision!==candidate.applicationRevision||group.epoch_application_revision!==group.application_revision||
    group.roster_digest.toString('base64url')!==candidate.nextRosterDigest||
    !groupRosterDigest(members).equals(Buffer.from(candidate.eligibleDigest,'base64url')))return null;
  const {rows:[record]}=await client.query<{epoch_eligibility_generation_digest:Buffer|null}>(
    'SELECT epoch_eligibility_generation_digest FROM private_mls_groups WHERE group_id=$1',[group.group_id]);
  const generation=await privateMlsEligibilityDigest(client,members);
  if(!generation||!record?.epoch_eligibility_generation_digest||!generation.equals(generationDigest)||
    !generation.equals(record.epoch_eligibility_generation_digest))return null;
  const roster=await loadRoster(client,group);
  if(!roster||roster.some(m=>!members.some(n=>equal(m,n))))return null;
  return roster;
}

const FIELDS=['operation','kind','targetId','deviceId','groupId','baseEpoch','targetDeviceId'];
const exactFields=(input:Input,extra:string[])=>Object.keys(input).every(k=>FIELDS.includes(k)||extra.includes(k));

export function createPrivateDeviceGroupLedger(enabled:boolean,pilot:Set<string>,
  authorized:(client:PoolClient,riderId:string,bearer:string,fresh:boolean)=>Promise<boolean>,
  snapshot:(client:PoolClient,riderId:string,bearer:string,scope:DirectoryScope,pilot:Set<string>,key:Buffer)=>Promise<DirectorySnapshot>){
  if(!enabled)return undefined;
  const transaction=async<T>(work:(client:PoolClient)=>Promise<T>)=>{
    await ensureMigrated();return withTransaction(work,'BEGIN ISOLATION LEVEL SERIALIZABLE');
  };
  async function derive(client:PoolClient,riderId:string,bearer:string,request:Request,scope:Scope){
    if(!await authorized(client,riderId,bearer,false))return null;
    const {rows}=await client.query<{public_key:Buffer}>('SELECT public_key FROM private_device_identities WHERE id=$1 AND rider_id=$2 AND revoked_at IS NULL',[request.deviceId,riderId]);
    const key=rows[0]?.public_key;if(!key)return null;
    const result=await snapshot(client,riderId,bearer,request,pilot,key),eligible=result.members;
    const own=eligible?.find(m=>m.deviceId===request.deviceId&&m.riderId===riderId);
    if(!result.eligible||!eligible||!own)return null;
    const eligibilityGenerationDigest=await privateMlsEligibilityDigest(client,eligible);if(!eligibilityGenerationDigest)return null;
    const group=await lockGroup(client,request.groupId);
    if(request.operation==='init'){
      if(group||(await client.query('SELECT 1 FROM private_mls_groups WHERE scope_key=$1',[scope.key])).rowCount)return null;
      if((await client.query('SELECT 1 FROM private_mls_group_ids WHERE digest=$1',[createHash('sha256').update(bytes(request.groupId,16,64)!).digest()])).rowCount)return null;
      return {key,base:[] as Descriptor[],next:[own],eligible,eligibilityGenerationDigest,group:null,applicationRevision:'0'};
    }
    if(!group||group.scope_key!==scope.key||group.epoch!==request.baseEpoch)return null;
    const outstanding=await planRow(client,group.group_id);
    if(outstanding){
      if(eligibilityGenerationDigest.equals(outstanding.eligibility_generation_digest))return null;
      // Only an authorized current operation with the canonical group lock
      // cleans an obsolete private plan. Auth-table triggers never lock groups.
      await client.query('DELETE FROM private_mls_epoch_plans WHERE id=$1',[outstanding.id]);
    }
    const base=await loadRoster(client,group);if(!base)return null;
    const next=nextRoster(request.operation,request.deviceId,request.targetDeviceId,base,eligible);
    return next?{key,base,next,eligible,eligibilityGenerationDigest,group,applicationRevision:group.application_revision}:null;
  }
  return {
    async begin(riderId:string,bearer:string,input:Input){
      const request=parse(input);
      if(!request||!exactFields(input,[])||!pilot.has(riderId)||!bearer)return null;
      const scope=canonicalScope(riderId,request.kind,request.targetId);if(!scope)return null;
      return transaction(async client=>{
        const data=await derive(client,riderId,bearer,request,scope);if(!data)return null;
        const challengeId=randomUUID(),nonce=randomBytes(32).toString('base64url');
        const baseDigest=groupRosterDigest(data.base),nextDigest=groupRosterDigest(data.next),eligibleDigest=groupRosterDigest(data.eligible);
        await client.query(`INSERT INTO private_mls_group_challenges(rider_id,session_hash,device_id,target_device_id,friend_low,friend_high,ride_id,
          id,nonce,request,base_digest,next_digest,eligible_digest,eligibility_generation_digest,application_revision,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,clock_timestamp()+interval '2 minutes')
          ON CONFLICT(rider_id) DO UPDATE SET session_hash=excluded.session_hash,device_id=excluded.device_id,
          target_device_id=excluded.target_device_id,friend_low=excluded.friend_low,friend_high=excluded.friend_high,ride_id=excluded.ride_id,
          id=excluded.id,nonce=excluded.nonce,request=excluded.request,base_digest=excluded.base_digest,next_digest=excluded.next_digest,eligible_digest=excluded.eligible_digest,eligibility_generation_digest=excluded.eligibility_generation_digest,application_revision=excluded.application_revision,expires_at=excluded.expires_at`,
          [riderId,sessionTokenHash(bearer),request.deviceId,request.targetDeviceId,scope.friendLow,scope.friendHigh,scope.rideId,
          challengeId,nonce,JSON.stringify(request),baseDigest,nextDigest,eligibleDigest,data.eligibilityGenerationDigest,data.applicationRevision]);
        return {protocol:PROTOCOL,riderId,...request,scopeKey:scope.key,baseDigest:baseDigest.toString('base64url'),nextDigest:nextDigest.toString('base64url'),eligibleDigest:eligibleDigest.toString('base64url'),applicationRevision:data.applicationRevision,challengeId,nonce,transportAvailable:false};
      });
    },
    async complete(riderId:string,bearer:string,input:Input){
      const request=parse(input);
      if(!request||!exactFields(input,['challengeId','signature'])||!uuid(input.challengeId)||!pilot.has(riderId)||!bearer)return null;
      const scope=canonicalScope(riderId,request.kind,request.targetId);if(!scope)return null;
      return transaction(async client=>{
        // Authorize before consuming; proof bound to exact session/request.
        if(!await authorized(client,riderId,bearer,false))return null;
        const {rows}=await client.query<{nonce:string;base_digest:Buffer;next_digest:Buffer;eligible_digest:Buffer;eligibility_generation_digest:Buffer;application_revision:string;expires_at:Date}>(`DELETE FROM private_mls_group_challenges
          WHERE rider_id=$1 AND session_hash=$2 AND id=$3 AND request=$4::jsonb AND expires_at>clock_timestamp()
          RETURNING nonce,base_digest,next_digest,eligible_digest,eligibility_generation_digest,application_revision::text,expires_at`,[riderId,sessionTokenHash(bearer),input.challengeId,JSON.stringify(request)]);
        const ch=rows[0],signature=bytes(input.signature,64);if(!ch||!signature)return null;
        const data=await derive(client,riderId,bearer,request,scope);if(!data)return null;
        const baseDigest=groupRosterDigest(data.base),nextDigest=groupRosterDigest(data.next),eligibleDigest=groupRosterDigest(data.eligible);
        if(!baseDigest.equals(ch.base_digest)||!nextDigest.equals(ch.next_digest)||!eligibleDigest.equals(ch.eligible_digest)||!data.eligibilityGenerationDigest.equals(ch.eligibility_generation_digest)||data.applicationRevision!==ch.application_revision||
          !verifyProof(data.key,groupLedgerTranscript(riderId,request,scope.key,baseDigest.toString('base64url'),nextDigest.toString('base64url'),eligibleDigest.toString('base64url'),data.applicationRevision,input.challengeId as string,ch.nonce),signature))return null;
        const {rows:[clock]}=await client.query<{valid:boolean}>(`SELECT $1::timestamptz>clock_timestamp()
          AND EXISTS(SELECT 1 FROM account_sessions WHERE user_id=$2 AND token_hash=$3 AND expires_at>clock_timestamp()) AS valid`,
          [ch.expires_at,riderId,sessionTokenHash(bearer)]);
        if(!clock?.valid)return null;
        const groupId=bytes(request.groupId,16,64)!;
        if(request.operation==='init'){
          // Unattributed group-ID digest prevents recreation of a destroyed
          // group ID. Scope membership metadata cascades independently.
          if(!(await client.query('INSERT INTO private_mls_group_ids(digest) VALUES($1) ON CONFLICT DO NOTHING RETURNING digest',
            [createHash('sha256').update(groupId).digest()])).rowCount)return null;
          await client.query(`INSERT INTO private_mls_groups(group_id,scope_key,friend_low,friend_high,ride_id,creator_device_id,epoch,application_revision,epoch_application_revision,epoch_eligibility_generation_digest,roster_digest,roster_count)
            VALUES($1,$2,$3,$4,$5,$6,0,0,0,$7,$8,$9)`,[groupId,scope.key,scope.friendLow,scope.friendHigh,scope.rideId,request.deviceId,data.eligibilityGenerationDigest,nextDigest,data.next.length]);
          await client.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',[groupId,request.deviceId,data.key]);
          return {initialized:true,groupId:request.groupId,liveEpoch:'0',applicationRevision:'0',members:data.next,transportAvailable:false};
        }
        // A previous expired/removed plan cannot leak a stale reservation into
        // a newly staged plan for the same base. Group lock serializes binding.
        await client.query(`DELETE FROM private_mls_epoch_plans p WHERE p.group_id=$1 AND (p.expires_at<=clock_timestamp() OR NOT EXISTS
          (SELECT 1 FROM account_sessions s WHERE s.token_hash=p.sponsor_session_hash AND s.expires_at>clock_timestamp()))`,[groupId]);
        await client.query('DELETE FROM private_key_package_reservations WHERE group_id=$1 AND base_epoch=$2',[groupId,request.baseEpoch]);
        await client.query("DELETE FROM private_key_package_challenges WHERE scope->>'groupId'=$1 AND scope->>'baseEpoch'=$2",[request.groupId,request.baseEpoch]);
        await client.query("DELETE FROM private_mls_group_challenges WHERE request->>'groupId'=$1 AND request->>'baseEpoch'=$2",[request.groupId,request.baseEpoch]);
        const {rows:[plan]}=await client.query<{expires_at:Date}>(`INSERT INTO private_mls_epoch_plans(id,group_id,base_epoch,application_revision,operation,sponsor_device_id,sponsor_session_hash,target_device_id,next_digest,next_count,eligible_digest,eligibility_generation_digest,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,clock_timestamp()+interval '10 minutes') RETURNING expires_at`,
          [input.challengeId,groupId,request.baseEpoch,data.applicationRevision,request.operation,request.deviceId,sessionTokenHash(bearer),request.targetDeviceId,nextDigest,data.next.length,eligibleDigest,data.eligibilityGenerationDigest]);
        for(const member of data.next)await client.query('INSERT INTO private_mls_plan_members(plan_id,device_id,public_key) VALUES($1,$2,$3)',
          [input.challengeId,member.deviceId,bytes(member.publicKey,32)]);
        return {staged:true,planId:input.challengeId,groupId:request.groupId,liveEpoch:request.baseEpoch,applicationRevision:data.applicationRevision,nextEpoch:(BigInt(request.baseEpoch)+1n).toString(),
          members:data.next,expiresAt:plan!.expires_at.toISOString(),transportAvailable:false};
      });
    },
  };
}
