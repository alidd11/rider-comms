import { createHash,createPublicKey,randomBytes,randomUUID,verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash } from './authStore.ts';
import { ensureMigrated,withTransaction } from './db.ts';
import { bindStoredCandidatePlan } from './privateDeviceGroupLedger.ts';
import { consumeClaimForCandidate } from './privateMlsClaimReceipt.ts';
import { ackTranscript,candidateDigest,candidateProof,matchesCandidateBytes,validCandidate,type MlsAck,type MlsCandidate,type RequiredAck } from './privateMlsCandidateContract.ts';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
type Descriptor={riderId:string;deviceId:string;publicKey:string};
type DirectoryScope={deviceId:string;kind:'friend'|'ride';targetId:string};
type Directory={eligible:boolean;members:Descriptor[]|null};
type Purpose='submit'|'deliver'|'ack';
type Role=RequiredAck['role'];
type CandidateRow={envelope:MlsCandidate;digest:Buffer;expires_at:Date;required_count:number;required_digest:Buffer;plan_id:string;group_id:Buffer;
  base_epoch:string;application_revision:string;sponsor_device_id:string;sponsor_session_hash:string;submit_challenge_id:string;submit_nonce:string;submit_signature:Buffer;claim_receipt_id:string|null};
type ChallengeRow={id:string;nonce:string;expires_at:Date};
const uuid=(x:unknown):x is string=>typeof x==='string'&&UUID.test(x);
const identifier=(x:unknown):x is string=>typeof x==='string'&&ID.test(x);
function bytes(x:unknown,size:number):Buffer|null{
  if(typeof x!=='string'||x.length!==Math.ceil(size*4/3)||!(/^[A-Za-z0-9_-]+$/).test(x))return null;
  const raw=Buffer.from(x,'base64url');return raw.length===size&&raw.toString('base64url')===x?raw:null;
}
function directoryScope(scopeKey:string,riderId:string,deviceId:string):DirectoryScope|null{
  const items=scopeKey.split(':');
  if(items.length===2&&items[0]==='ride'&&identifier(items[1]))return {deviceId,kind:'ride',targetId:items[1]};
  if(items.length===3&&items[0]==='friend'&&identifier(items[1])&&identifier(items[2])&&items[1]!<items[2]!&&
    (riderId===items[1]||riderId===items[2]))return {deviceId,kind:'friend',targetId:riderId===items[1]?items[2]:items[1]};
  return null;
}
function signatureValid(publicKey:Buffer,transcript:Buffer,signature:unknown){
  const proof=bytes(signature,64);if(!proof)return false;
  try{return verify(null,transcript,createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),publicKey]),format:'der',type:'spki'}),proof);}
  catch{return false;}
}
function requiredDigest(required:readonly RequiredAck[]):Buffer{
  return createHash('sha256').update(JSON.stringify(['rider-comms:private-mls-required-ack:v1',
    [...required].sort((a,b)=>a.deviceId<b.deviceId?-1:a.deviceId>b.deviceId?1:0).map(r=>[r.deviceId,r.role])]),'utf8').digest();
}
export function candidateDeliveryProof(digest:string,riderId:string,deviceId:string,role:Role,challengeId:string,nonce:string):Buffer{
  if(!bytes(digest,32)||!identifier(riderId)||!uuid(deviceId)||(role!=='commit'&&role!=='welcome')||!uuid(challengeId)||!bytes(nonce,32))throw Error('invalid delivery proof');
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-candidate-delivery:v1',digest,riderId,deviceId,role,challengeId,nonce]),'utf8');
}
async function issue(client:PoolClient,candidate:MlsCandidate,purpose:Purpose,riderId:string,deviceId:string,bearer:string,role:Role|null,expiresAt:Date){
  const challengeId=randomUUID(),nonce=randomBytes(32).toString('base64url'),digest=candidateDigest(candidate);
  await client.query(`INSERT INTO private_mls_candidate_challenges(id,plan_id,candidate_id,candidate_digest,purpose,rider_id,device_id,session_hash,role,nonce,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,LEAST(clock_timestamp()+interval '2 minutes',$11))
    ON CONFLICT(device_id,purpose) DO UPDATE SET id=excluded.id,plan_id=excluded.plan_id,candidate_id=excluded.candidate_id,
    candidate_digest=excluded.candidate_digest,rider_id=excluded.rider_id,session_hash=excluded.session_hash,role=excluded.role,
    nonce=excluded.nonce,expires_at=excluded.expires_at`,[challengeId,candidate.planId,candidate.candidateId,bytes(digest,32),purpose,riderId,deviceId,
      sessionTokenHash(bearer),role,nonce,expiresAt]);
  return {challengeId,nonce,candidateDigest:digest,role,transportAvailable:false as const};
}
async function consume(client:PoolClient,candidate:MlsCandidate,purpose:Purpose,riderId:string,deviceId:string,bearer:string,role:Role|null,challengeId:string):Promise<ChallengeRow|null>{
  if(!uuid(challengeId))return null;
  const {rows}=await client.query<ChallengeRow>(`DELETE FROM private_mls_candidate_challenges WHERE id=$1 AND plan_id=$2 AND candidate_id=$3
    AND candidate_digest=$4 AND purpose=$5 AND rider_id=$6 AND device_id=$7 AND session_hash=$8 AND role IS NOT DISTINCT FROM $9
    AND expires_at>clock_timestamp() RETURNING id,nonce,expires_at`,[challengeId,candidate.planId,candidate.candidateId,bytes(candidateDigest(candidate),32),
      purpose,riderId,deviceId,sessionTokenHash(bearer),role]);
  return rows[0]??null;
}
async function activeTime(client:PoolClient,riderId:string,bearer:string):Promise<{now:Date;expires_at:Date}|null>{
  const {rows}=await client.query<{now:Date;expires_at:Date}>('SELECT clock_timestamp() AS now,expires_at FROM account_sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp()',[riderId,sessionTokenHash(bearer)]);
  return rows[0]??null;
}
async function loadCandidate(client:PoolClient,candidateId:string):Promise<CandidateRow|null>{
  if(!uuid(candidateId))return null;
  const {rows}=await client.query<CandidateRow>(`SELECT envelope,digest,expires_at,required_count,required_digest,plan_id,group_id,base_epoch::text,application_revision::text,sponsor_device_id,
    sponsor_session_hash,submit_challenge_id,submit_nonce,submit_signature,claim_receipt_id FROM private_mls_candidates
    WHERE id=$1 AND expires_at>clock_timestamp()`,[candidateId]);
  const row=rows[0];
  if(!row||!validCandidate(row.envelope)||row.envelope.candidateId!==candidateId||candidateDigest(row.envelope)!==row.digest.toString('base64url')||
    row.plan_id!==row.envelope.planId||row.group_id.toString('base64url')!==row.envelope.groupId||row.base_epoch!==row.envelope.baseEpoch||
    row.application_revision!==row.envelope.applicationRevision||row.sponsor_device_id!==row.envelope.actorDeviceId||row.claim_receipt_id!==row.envelope.claimReceiptId)return null;
  return row;
}
async function storedRequirements(client:PoolClient,candidateId:string):Promise<RequiredAck[]>{
  const {rows}=await client.query<{device_id:string;role:Role}>('SELECT device_id,role FROM private_mls_candidate_required_acks WHERE candidate_id=$1',[candidateId]);
  return rows.map(r=>({deviceId:r.device_id,role:r.role}));
}

/** Disabled internal store: no route, preview implementation, epoch promotion,
 * cryptographic acceptance, server signature or transport. Signed ACKs attest
 * independent devices' preview results; the server does not verify MLS itself.
 */
export function createPrivateMlsCandidateStore(enabled:boolean,pilot:Set<string>,
  authorized:(client:PoolClient,riderId:string,bearer:string,fresh:boolean)=>Promise<boolean>,
  snapshot:(client:PoolClient,riderId:string,bearer:string,scope:DirectoryScope,pilot:Set<string>,key:Buffer)=>Promise<Directory>){
  if(!enabled)return undefined;
  const transaction=async<T>(work:(client:PoolClient)=>Promise<T>)=>{await ensureMigrated();return withTransaction(work,'BEGIN ISOLATION LEVEL SERIALIZABLE');};
  async function admission(client:PoolClient,candidate:MlsCandidate,riderId:string,deviceId:string,bearer:string){
    if(!pilot.has(riderId)||!bearer||!uuid(deviceId)||!await authorized(client,riderId,bearer,false))return null;
    const scope=directoryScope(candidate.scopeKey,riderId,deviceId);if(!scope)return null;
    const {rows}=await client.query<{public_key:Buffer}>('SELECT public_key FROM private_device_identities WHERE id=$1 AND rider_id=$2 AND revoked_at IS NULL',[deviceId,riderId]);
    const key=rows[0]?.public_key;if(!key)return null;
    const directory=await snapshot(client,riderId,bearer,scope,pilot,key);
    if(!directory.eligible||!directory.members)return null;
    const plan=await bindStoredCandidatePlan(client,candidate,directory.members);
    return plan?{key,members:directory.members,plan}:null;
  }
  async function recipient(client:PoolClient,candidateId:string,riderId:string,deviceId:string,bearer:string){
    // Initial read identifies scope only. Admission locks group and plan; then
    // re-read exact candidate in the same serializable transaction.
    const initial=await loadCandidate(client,candidateId);if(!initial)return null;
    const admitted=await admission(client,initial.envelope,riderId,deviceId,bearer);if(!admitted)return null;
    const row=await loadCandidate(client,candidateId);
    if(!row||!row.digest.equals(initial.digest)||row.sponsor_session_hash!==admitted.plan.sponsorSessionHash||
      !(await client.query('SELECT 1 FROM private_mls_epoch_plans WHERE id=$1 AND candidate_consumed',[row.plan_id])).rowCount)return null;
    const sponsor=admitted.members.find(m=>m.deviceId===row.envelope.actorDeviceId&&m.riderId===row.envelope.actorRiderId);
    if(!sponsor||!signatureValid(Buffer.from(sponsor.publicKey,'base64url'),candidateProof(row.envelope,row.submit_challenge_id,row.submit_nonce),row.submit_signature.toString('base64url')))return null;
    const stored=await storedRequirements(client,candidateId),expected=admitted.plan.required;
    if(stored.length!==row.required_count||expected.length!==row.required_count||
      !requiredDigest(stored).equals(row.required_digest)||!requiredDigest(expected).equals(row.required_digest))return null;
    const role=expected.find(r=>r.deviceId===deviceId)?.role;
    return role?{candidate:row.envelope,row,role,...admitted}:null;
  }
  async function delivered(client:PoolClient,candidateId:string,deviceId:string,bearer:string){
    return Boolean((await client.query('SELECT 1 FROM private_mls_candidate_deliveries WHERE candidate_id=$1 AND device_id=$2 AND session_hash=$3',[candidateId,deviceId,sessionTokenHash(bearer)])).rowCount);
  }
  return {
    async beginSubmit(riderId:string,bearer:string,candidate:MlsCandidate){
      if(!validCandidate(candidate)||candidate.actorRiderId!==riderId)return null;
      return transaction(async client=>{
        const admitted=await admission(client,candidate,riderId,candidate.actorDeviceId,bearer);
        if(!admitted||admitted.plan.sponsorSessionHash!==sessionTokenHash(bearer)||
          !(await client.query('SELECT 1 FROM private_mls_epoch_plans WHERE id=$1 AND NOT candidate_consumed',[candidate.planId])).rowCount||
          (await client.query('SELECT 1 FROM private_mls_candidates WHERE plan_id=$1 OR id=$2',[candidate.planId,candidate.candidateId])).rowCount)return null;
        return issue(client,candidate,'submit',riderId,candidate.actorDeviceId,bearer,null,admitted.plan.expiresAt);
      });
    },
    async completeSubmit(riderId:string,bearer:string,candidate:MlsCandidate,commit:Buffer,welcome:Buffer|null,challengeId:string,signature:unknown){
      if(!validCandidate(candidate)||candidate.actorRiderId!==riderId||!Buffer.isBuffer(commit)||(welcome!==null&&!Buffer.isBuffer(welcome)))return null;
      return transaction(async client=>{
        const admitted=await admission(client,candidate,riderId,candidate.actorDeviceId,bearer);
        if(!admitted||admitted.plan.sponsorSessionHash!==sessionTokenHash(bearer))return null;
        const challenge=await consume(client,candidate,'submit',riderId,candidate.actorDeviceId,bearer,null,challengeId);
        if(!challenge||!signatureValid(admitted.key,candidateProof(candidate,challenge.id,challenge.nonce),signature)||
          !matchesCandidateBytes(candidate,commit,welcome)||
          (await client.query('SELECT 1 FROM private_mls_candidates WHERE plan_id=$1 OR id=$2',[candidate.planId,candidate.candidateId])).rowCount)return null;
        const clock=await activeTime(client,riderId,bearer);
        if(!clock||clock.now>=challenge.expires_at)return null;
        let expiry=Math.min(admitted.plan.expiresAt.getTime(),clock.expires_at.getTime());
        if(candidate.operation==='add'){
          const publisher=admitted.members.find(m=>m.deviceId===candidate.targetDeviceId);
          if(!publisher)return null;
          const scope=directoryScope(candidate.scopeKey,riderId,candidate.actorDeviceId)!;
          const receipt=await consumeClaimForCandidate(client,{receiptId:candidate.claimReceiptId!,candidateId:candidate.candidateId,
            planId:candidate.planId,applicationRevision:candidate.applicationRevision,members:admitted.members,claimantBearer:bearer,
            scope:{operation:'claim',kind:scope.kind,contextId:scope.kind==='ride'?scope.targetId:publisher.riderId,
              groupId:candidate.groupId,baseEpoch:candidate.baseEpoch,publisherRiderId:publisher.riderId,publisherDeviceId:publisher.deviceId,
              claimantRiderId:riderId,claimantDeviceId:candidate.actorDeviceId,digest:candidate.keyPackageDigest!}});
          if(!receipt)return null;
          expiry=Math.min(expiry,receipt.expiresAt.getTime());
        }
        if(expiry<=clock.now.getTime())throw Error('candidate authorization expired'); // rollback any claim consumption
        const reservedPlan=await client.query('UPDATE private_mls_epoch_plans SET candidate_consumed=true WHERE id=$1 AND NOT candidate_consumed AND expires_at>clock_timestamp() RETURNING id',[candidate.planId]);
        if(!reservedPlan.rowCount)throw Error('candidate plan unavailable'); // rollback claim CAS
        const required=admitted.plan.required;
        const inserted=await client.query(`INSERT INTO private_mls_candidates(id,plan_id,group_id,base_epoch,application_revision,sponsor_device_id,sponsor_session_hash,
          claim_receipt_id,envelope,digest,submit_challenge_id,submit_nonce,submit_signature,commit_payload,welcome_payload,required_count,required_digest,expires_at)
          SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18 WHERE $18::timestamptz>clock_timestamp() RETURNING id`,
          [candidate.candidateId,candidate.planId,Buffer.from(candidate.groupId,'base64url'),candidate.baseEpoch,candidate.applicationRevision,
           candidate.actorDeviceId,sessionTokenHash(bearer),candidate.claimReceiptId,JSON.stringify(candidate),bytes(candidateDigest(candidate),32),challenge.id,
           challenge.nonce,bytes(signature,64),commit,welcome,required.length,requiredDigest(required),new Date(expiry)]);
        if(!inserted.rowCount)throw Error('candidate authorization expired');
        for(const ack of required)await client.query('INSERT INTO private_mls_candidate_required_acks(candidate_id,device_id,role) VALUES($1,$2,$3)',
          [candidate.candidateId,ack.deviceId,ack.role]);
        return {staged:true,candidateId:candidate.candidateId,candidateDigest:candidateDigest(candidate),requiredProofs:required.length,
          allRequiredProofsRecorded:false,transportAvailable:false};
      });
    },
    async beginDelivery(riderId:string,bearer:string,candidateId:string,deviceId:string){
      return transaction(async client=>{
        const data=await recipient(client,candidateId,riderId,deviceId,bearer);if(!data)return null;
        return issue(client,data.candidate,'deliver',riderId,deviceId,bearer,data.role,data.row.expires_at);
      });
    },
    async completeDelivery(riderId:string,bearer:string,candidateId:string,deviceId:string,challengeId:string,signature:unknown){
      return transaction(async client=>{
        const data=await recipient(client,candidateId,riderId,deviceId,bearer);if(!data)return null;
        const challenge=await consume(client,data.candidate,'deliver',riderId,deviceId,bearer,data.role,challengeId);
        if(!challenge||!signatureValid(data.key,candidateDeliveryProof(candidateDigest(data.candidate),riderId,deviceId,data.role,challenge.id,challenge.nonce),signature))return null;
        const {rows}=await client.query<{payload:Buffer}>(`SELECT CASE WHEN $2='welcome' THEN welcome_payload ELSE commit_payload END AS payload
          FROM private_mls_candidates WHERE id=$1 AND expires_at>clock_timestamp()`,[candidateId,data.role]);
        const payload=rows[0]?.payload,expected=data.role==='welcome'?data.candidate.welcomeDigest:data.candidate.commitDigest;
        const size=data.role==='welcome'?data.candidate.welcomeBytes:data.candidate.commitBytes;
        const clock=await activeTime(client,riderId,bearer);
        if(!payload||payload.length!==size||createHash('sha256').update(payload).digest('base64url')!==expected||
          !clock||clock.now>=challenge.expires_at||clock.now>=data.row.expires_at)return null;
        // New session delivery invalidates that device's previous ACK; never
        // carry a signature over into another authenticated session.
        await client.query('DELETE FROM private_mls_candidate_acks WHERE candidate_id=$1 AND device_id=$2 AND session_hash<>$3',[candidateId,deviceId,sessionTokenHash(bearer)]);
        // The new target receives ONLY Welcome; existing retained member ONLY Commit.
        await client.query(`INSERT INTO private_mls_candidate_deliveries(candidate_id,device_id,role,session_hash)
          VALUES($1,$2,$3,$4) ON CONFLICT(candidate_id,device_id) DO UPDATE SET session_hash=excluded.session_hash`,
          [candidateId,deviceId,data.role,sessionTokenHash(bearer)]);
        return {candidate:data.candidate,role:data.role,payload:payload.toString('base64url'),sponsorProof:{challengeId:data.row.submit_challenge_id,nonce:data.row.submit_nonce,signature:data.row.submit_signature.toString('base64url')},transportAvailable:false};
      });
    },
    async beginAck(riderId:string,bearer:string,candidateId:string,deviceId:string){
      return transaction(async client=>{
        const data=await recipient(client,candidateId,riderId,deviceId,bearer);
        if(!data||!await delivered(client,candidateId,deviceId,bearer))return null;
        await client.query(`DELETE FROM private_mls_candidate_acks a USING account_sessions s WHERE a.candidate_id=$1 AND a.device_id=$2
          AND s.token_hash=a.session_hash AND s.expires_at<=clock_timestamp()`,[candidateId,deviceId]);
        if((await client.query('SELECT 1 FROM private_mls_candidate_acks WHERE candidate_id=$1 AND device_id=$2',[candidateId,deviceId])).rowCount)return null;
        const challenge=await issue(client,data.candidate,'ack',riderId,deviceId,bearer,data.role,data.row.expires_at);
        return {...challenge,riderId,deviceId,payloadDigest:data.role==='welcome'?data.candidate.welcomeDigest:data.candidate.commitDigest,
          contextDigest:data.candidate.contextDigest};
      });
    },
    async completeAck(riderId:string,bearer:string,candidateId:string,ack:MlsAck,signature:unknown){
      if(!ack||typeof ack!=='object'||ack.riderId!==riderId||!uuid(ack.deviceId))return null;
      return transaction(async client=>{
        const data=await recipient(client,candidateId,riderId,ack.deviceId,bearer);
        if(!data||!await delivered(client,candidateId,ack.deviceId,bearer))return null;
        const challenge=await consume(client,data.candidate,'ack',riderId,ack.deviceId,bearer,data.role,ack.challengeId);
        if(!challenge||ack.nonce!==challenge.nonce)return null;
        const transcript=ackTranscript(data.candidate,ack,{deviceId:ack.deviceId,role:data.role});
        if(!transcript||!signatureValid(data.key,transcript,signature))return null;
        const clock=await activeTime(client,riderId,bearer);
        if(!clock||clock.now>=challenge.expires_at||clock.now>=data.row.expires_at)return null;
        const inserted=await client.query(`INSERT INTO private_mls_candidate_acks(candidate_id,device_id,role,session_hash,challenge_id,nonce,signature)
          VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING device_id`,
          [candidateId,ack.deviceId,data.role,sessionTokenHash(bearer),challenge.id,challenge.nonce,bytes(signature,64)]);
        if(!inserted.rowCount)return null;
        const {rows:[count]}=await client.query<{count:number}>(`SELECT count(*)::int AS count FROM private_mls_candidate_required_acks r
          JOIN private_mls_candidate_acks a ON a.candidate_id=r.candidate_id AND a.device_id=r.device_id AND a.role=r.role
          JOIN account_sessions s ON s.token_hash=a.session_hash AND s.expires_at>clock_timestamp()
          JOIN private_device_identities d ON d.id=a.device_id AND d.rider_id=s.user_id AND d.revoked_at IS NULL
          WHERE r.candidate_id=$1`,[candidateId]);
        return {acknowledged:true,requiredProofs:data.row.required_count,recordedProofs:count!.count,
          allRequiredProofsRecorded:count!.count===data.row.required_count,transportAvailable:false};
      });
    },
  };
}
