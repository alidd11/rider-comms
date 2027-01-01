import { createHash,createPublicKey,randomBytes,randomUUID,verify } from 'node:crypto';
import type { PoolClient } from 'pg';
import { sessionTokenHash } from './authStore.ts';
import { ensureMigrated,withTransaction } from './db.ts';
import { bindStoredAcceptedEpoch,bindStoredCandidatePlan,groupRosterDigest } from './privateDeviceGroupLedger.ts';
import { committedMetadataScopeDigest,committedMetadataScopeProof,validCommittedScopeRequest,type CommittedMetadataScope,type CommittedScopeRequest } from './privateMlsCommittedScope.ts';
import { privateMlsEligibilityDigest } from './privateMlsEligibility.ts';
import { ackTranscript,candidateDigest,candidateProof,matchesCandidateBytes,requiredAcks,validCandidate,type MlsAck,type MlsCandidate,type RequiredAck } from './privateMlsCandidateContract.ts';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const RECOVERY_MINUTES=15;
type Descriptor={riderId:string;deviceId:string;publicKey:string};
type DirectoryScope={deviceId:string;kind:'friend'|'ride';targetId:string};
type Directory={eligible:boolean;members:Descriptor[]|null};
type Role='sponsor'|'commit'|'welcome';
type SignedProof={challengeId:string;nonce:string;signature:string};
type AckProof=SignedProof&{riderId:string;deviceId:string;role:RequiredAck['role']};
type CandidateRow={envelope:MlsCandidate;digest:Buffer;plan_id:string;group_id:Buffer;base_epoch:string;application_revision:string;
  sponsor_device_id:string;sponsor_session_hash:string;claim_receipt_id:string|null;submit_challenge_id:string;submit_nonce:string;submit_signature:Buffer;
  commit_payload:Buffer;welcome_payload:Buffer|null;required_count:number;required_digest:Buffer;expires_at:Date};
type AcceptedRow={envelope:MlsCandidate;candidate_digest:Buffer;group_id:Buffer;base_epoch:string;next_epoch:string;application_revision:string;
  generation_digest:Buffer;sponsor_device_id:string;submit_challenge_id:string;submit_nonce:string;submit_signature:Buffer;
  promote_challenge_id:string;promote_nonce:string;promote_signature:Buffer;ack_digest:Buffer;commit_payload:Buffer;welcome_payload:Buffer|null;
  base_count:number;next_count:number;required_count:number;promoted_at:Date;expires_at:Date};
/** Metadata authentication only. No configured production signer, keys or
 * live route. Tests inject an ephemeral signer; SDK must independently pin
 * the eventual reviewed metadata verification key. */
export type MetadataReceiptSigner={keyId:string;publicKey:Buffer;signMetadata:(wire:Buffer)=>Promise<Buffer>};
const uuid=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v);
const identifier=(v:unknown):v is string=>typeof v==='string'&&ID.test(v);
function bytes(v:unknown,size:number):Buffer|null{
  if(typeof v!=='string'||v.length!==Math.ceil(size*4/3)||!(/^[A-Za-z0-9_-]+$/).test(v))return null;
  const decoded=Buffer.from(v,'base64url');return decoded.length===size&&decoded.toString('base64url')===v?decoded:null;
}
function signatureValid(key:Buffer,wire:Buffer,signature:unknown):boolean{
  const proof=bytes(signature,64);if(!proof||key.length!==32)return false;
  try{return verify(null,wire,createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),key]),format:'der',type:'spki'}),proof);}
  catch{return false;}
}
function directoryScope(scope:string,riderId:string,deviceId:string):DirectoryScope|null{
  const parts=scope.split(':');
  if(parts.length===2&&parts[0]==='ride'&&identifier(parts[1]))return {deviceId,kind:'ride',targetId:parts[1]};
  if(parts.length===3&&parts[0]==='friend'&&identifier(parts[1])&&identifier(parts[2])&&parts[1]!<parts[2]!&&(riderId===parts[1]||riderId===parts[2]))
    return {deviceId,kind:'friend',targetId:riderId===parts[1]?parts[2]:parts[1]};
  return null;
}
const byDevice=<T extends {deviceId:string}>(members:readonly T[])=>[...members].sort((a,b)=>a.deviceId<b.deviceId?-1:a.deviceId>b.deviceId?1:0);
function requiredDigest(required:readonly RequiredAck[]):Buffer {
  return createHash('sha256').update(JSON.stringify(['rider-comms:private-mls-required-ack:v1',byDevice(required).map(r=>[r.deviceId,r.role])]),'utf8').digest();
}
export function independentAckDigest(proofs:readonly AckProof[]):string {
  return createHash('sha256').update(JSON.stringify(['rider-comms:private-mls-accepted-ack-set:v1',
    byDevice(proofs).map(p=>[p.riderId,p.deviceId,p.role,p.challengeId,p.nonce,p.signature])]),'utf8').digest('base64url');
}
export function promotionProof(candidate:MlsCandidate,ackDigest:string,challengeId:string,nonce:string):Buffer{
  if(!validCandidate(candidate)||!bytes(ackDigest,32)||!uuid(challengeId)||!bytes(nonce,32))throw Error('invalid promotion proof');
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-promotion-proof:v1',candidateDigest(candidate),ackDigest,
    candidate.actorRiderId,candidate.actorDeviceId,challengeId,nonce]),'utf8');
}
export function receiptDeliveryProof(candidateId:string,digest:string,riderId:string,deviceId:string,role:Role,challengeId:string,nonce:string):Buffer{
  if(!uuid(candidateId)||!bytes(digest,32)||!identifier(riderId)||!uuid(deviceId)||!['sponsor','commit','welcome'].includes(role)||!uuid(challengeId)||!bytes(nonce,32))throw Error('invalid receipt delivery proof');
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-accepted-delivery:v1',candidateId,digest,riderId,deviceId,role,challengeId,nonce]),'utf8');
}
export type MetadataReceipt={keyId:string;candidateId:string;candidateDigest:string;scopeKey:string;groupId:string;baseEpoch:string;nextEpoch:string;
  applicationRevision:string;eligibilityGenerationDigest:string;baseRosterDigest:string;nextRosterDigest:string;eligibleDigest:string;contextDigest:string;
  commitDigest:string;welcomeDigest:string|null;ackDigest:string;promotedAt:string;expiresAt:string;riderId:string;deviceId:string;role:Role;
  payloadDigest:string;challengeId:string;nonce:string};
export function metadataReceiptTranscript(r:MetadataReceipt):Buffer{
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-metadata-receipt:v1',r.keyId,r.candidateId,r.candidateDigest,r.scopeKey,r.groupId,
    r.baseEpoch,r.nextEpoch,r.applicationRevision,r.eligibilityGenerationDigest,r.baseRosterDigest,r.nextRosterDigest,r.eligibleDigest,
    r.contextDigest,r.commitDigest,r.welcomeDigest,r.ackDigest,r.promotedAt,r.expiresAt,r.riderId,r.deviceId,r.role,r.payloadDigest,r.challengeId,r.nonce]),'utf8');
}
async function activeTime(client:PoolClient,riderId:string,bearer:string){
  const {rows}=await client.query<{now:Date;expires_at:Date}>('SELECT clock_timestamp() AS now,expires_at FROM account_sessions WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp()',[riderId,sessionTokenHash(bearer)]);
  return rows[0]??null;
}
async function loadCandidate(client:PoolClient,candidateId:string):Promise<CandidateRow|null>{
  if(!uuid(candidateId))return null;
  const {rows}=await client.query<CandidateRow>(`SELECT envelope,digest,plan_id,group_id,base_epoch::text,application_revision::text,sponsor_device_id,
    sponsor_session_hash,claim_receipt_id,submit_challenge_id,submit_nonce,submit_signature,commit_payload,welcome_payload,required_count,required_digest,expires_at
    FROM private_mls_candidates WHERE id=$1 AND expires_at>clock_timestamp()`,[candidateId]);
  const r=rows[0],v=r?.envelope;
  return r&&validCandidate(v)&&v.candidateId===candidateId&&candidateDigest(v)===r.digest.toString('base64url')&&v.planId===r.plan_id&&
    v.groupId===r.group_id.toString('base64url')&&v.baseEpoch===r.base_epoch&&v.applicationRevision===r.application_revision&&
    v.actorDeviceId===r.sponsor_device_id&&v.claimReceiptId===r.claim_receipt_id&&matchesCandidateBytes(v,r.commit_payload,r.welcome_payload)?r:null;
}
function sponsorProof(r:CandidateRow|AcceptedRow):SignedProof{return {challengeId:r.submit_challenge_id,nonce:r.submit_nonce,signature:r.submit_signature.toString('base64url')};}
function ackInput(candidate:MlsCandidate,p:AckProof):MlsAck{
  return {riderId:p.riderId,deviceId:p.deviceId,role:p.role,candidateDigest:candidateDigest(candidate),
    payloadDigest:p.role==='welcome'?candidate.welcomeDigest!:candidate.commitDigest,contextDigest:candidate.contextDigest,challengeId:p.challengeId,nonce:p.nonce};
}
function verifyAckSet(candidate:MlsCandidate,base:readonly Descriptor[],next:readonly Descriptor[],proofs:readonly AckProof[]):boolean{
  const required=requiredAcks(candidate,base.map(m=>m.deviceId),next.map(m=>m.deviceId));
  if(!required||proofs.length!==required.length||new Set(proofs.map(p=>p.deviceId)).size!==required.length)return false;
  return required.every(expected=>{
    const proof=proofs.find(p=>p.deviceId===expected.deviceId),member=next.find(m=>m.deviceId===expected.deviceId);
    if(!proof||!member||proof.riderId!==member.riderId)return false;
    const transcript=ackTranscript(candidate,ackInput(candidate,proof),expected);
    return Boolean(transcript&&signatureValid(Buffer.from(member.publicKey,'base64url'),transcript,proof.signature));
  });
}
async function liveAckProofs(client:PoolClient,candidate:MlsCandidate):Promise<AckProof[]>{
  const {rows}=await client.query<{rider_id:string;device_id:string;role:RequiredAck['role'];challenge_id:string;nonce:string;signature:Buffer}>(`
    SELECT d.rider_id,a.device_id,a.role,a.challenge_id,a.nonce,a.signature FROM private_mls_candidate_acks a
      JOIN private_mls_candidate_required_acks r ON r.candidate_id=a.candidate_id AND r.device_id=a.device_id AND r.role=a.role
      JOIN private_mls_candidate_deliveries l ON l.candidate_id=a.candidate_id AND l.device_id=a.device_id AND l.role=a.role AND l.session_hash=a.session_hash
      JOIN account_sessions s ON s.token_hash=a.session_hash AND s.expires_at>clock_timestamp()
      JOIN private_device_identities d ON d.id=a.device_id AND d.rider_id=s.user_id AND d.revoked_at IS NULL
      WHERE a.candidate_id=$1 FOR KEY SHARE OF s`,[candidate.candidateId]);
  return rows.map(r=>({riderId:r.rider_id,deviceId:r.device_id,role:r.role,challengeId:r.challenge_id,nonce:r.nonce,signature:r.signature.toString('base64url')}));
}
async function validConsumedClaim(client:PoolClient,candidate:MlsCandidate,sponsorSessionHash:string,targetRiderId:string|null):Promise<boolean>{
  if(candidate.operation!=='add')return candidate.claimReceiptId===null&&candidate.keyPackageDigest===null;
  if(!targetRiderId)return false;
  return Boolean((await client.query(`SELECT 1 FROM private_mls_claim_receipts r
    JOIN account_sessions a ON a.token_hash=r.claimant_session_hash AND a.user_id=$9 AND a.expires_at>clock_timestamp()
    JOIN account_sessions b ON b.token_hash=r.publisher_session_hash AND b.user_id=$10 AND b.expires_at>clock_timestamp()
    WHERE r.id=$1 AND r.consumed_candidate_id=$2 AND r.consumed_at IS NOT NULL AND r.digest=$3 AND r.plan_id=$4 AND r.group_id=$5
    AND r.base_epoch=$6 AND r.application_revision=$7 AND r.claimant_device_id=$8 AND r.publisher_device_id=$11
    AND r.claimant_session_hash=$12 AND r.expires_at>clock_timestamp() FOR UPDATE OF r FOR KEY SHARE OF a,b`,
    [candidate.claimReceiptId,candidate.candidateId,bytes(candidate.keyPackageDigest,32),candidate.planId,Buffer.from(candidate.groupId,'base64url'),
      candidate.baseEpoch,candidate.applicationRevision,candidate.actorDeviceId,candidate.actorRiderId,targetRiderId,candidate.targetDeviceId,sponsorSessionHash])).rowCount);
}
async function acceptedRow(client:PoolClient,id:string):Promise<AcceptedRow|null>{
  if(!uuid(id))return null;
  const {rows}=await client.query<AcceptedRow>(`SELECT envelope,candidate_digest,group_id,base_epoch::text,next_epoch::text,application_revision::text,
    generation_digest,sponsor_device_id,submit_challenge_id,submit_nonce,submit_signature,promote_challenge_id,promote_nonce,promote_signature,
    ack_digest,commit_payload,welcome_payload,base_count,next_count,required_count,promoted_at,expires_at
    FROM private_mls_accepted_transitions WHERE id=$1 AND expires_at>clock_timestamp()`,[id]);
  const r=rows[0],v=r?.envelope;
  return r&&validCandidate(v)&&v.candidateId===id&&candidateDigest(v)===r.candidate_digest.toString('base64url')&&
    v.groupId===r.group_id.toString('base64url')&&v.baseEpoch===r.base_epoch&&v.nextEpoch===r.next_epoch&&v.applicationRevision===r.application_revision&&
    v.actorDeviceId===r.sponsor_device_id&&matchesCandidateBytes(v,r.commit_payload,r.welcome_payload)?r:null;
}
async function historicalRoster(client:PoolClient,id:string,side:'base'|'next'):Promise<Descriptor[]>{
  const {rows}=await client.query<{rider_id:string;device_id:string;public_key:Buffer}>(`SELECT d.rider_id,r.device_id,r.public_key FROM private_mls_accepted_rosters r
    JOIN private_device_identities d ON d.id=r.device_id WHERE r.transition_id=$1 AND r.side=$2`,[id,side]);
  return byDevice(rows.map(r=>({riderId:r.rider_id,deviceId:r.device_id,publicKey:r.public_key.toString('base64url')})));
}
async function historicalAcks(client:PoolClient,id:string):Promise<AckProof[]>{
  const {rows}=await client.query<{rider_id:string;device_id:string;role:RequiredAck['role'];challenge_id:string;nonce:string;signature:Buffer}>(`
    SELECT d.rider_id,a.device_id,a.role,a.challenge_id,a.nonce,a.signature FROM private_mls_accepted_acks a
      JOIN private_device_identities d ON d.id=a.device_id WHERE a.transition_id=$1`,[id]);
  return byDevice(rows.map(r=>({riderId:r.rider_id,deviceId:r.device_id,role:r.role,challengeId:r.challenge_id,nonce:r.nonce,signature:r.signature.toString('base64url')})));
}

/** Staged tests only. Atomic acceptance metadata is separate from signing a
 * recipient receipt after commit. No configured signer or operational route,
 * no server cryptographic verification claim, no MLS content/transport key.
 */
export function createPrivateMlsPromotionStore(enabled:boolean,pilot:Set<string>,
  authorized:(client:PoolClient,riderId:string,bearer:string,fresh:boolean)=>Promise<boolean>,
  snapshot:(client:PoolClient,riderId:string,bearer:string,scope:DirectoryScope,pilot:Set<string>,key:Buffer)=>Promise<Directory>,
  signer?:MetadataReceiptSigner){
  if(!enabled||!signer||!identifier(signer.keyId)||!Buffer.isBuffer(signer.publicKey)||signer.publicKey.length!==32||typeof signer.signMetadata!=='function')return undefined;
  const metadataKey=Buffer.from(signer.publicKey),metadataKeyId=signer.keyId,signMetadata=signer.signMetadata.bind(signer);
  const transaction=async<T>(work:(client:PoolClient)=>Promise<T>)=>{await ensureMigrated();return withTransaction(work,'BEGIN ISOLATION LEVEL SERIALIZABLE');};
  async function admission(client:PoolClient,candidate:MlsCandidate,riderId:string,deviceId:string,bearer:string){
    if(!pilot.has(riderId)||!bearer||!uuid(deviceId)||!await authorized(client,riderId,bearer,false))return null;
    const scope=directoryScope(candidate.scopeKey,riderId,deviceId);if(!scope)return null;
    const {rows}=await client.query<{public_key:Buffer}>('SELECT public_key FROM private_device_identities WHERE id=$1 AND rider_id=$2 AND revoked_at IS NULL',[deviceId,riderId]);
    const key=rows[0]?.public_key;if(!key)return null;
    const directory=await snapshot(client,riderId,bearer,scope,pilot,key);
    return directory.eligible&&directory.members?{key,members:directory.members}:null;
  }
  async function verifyForPromotion(client:PoolClient,id:string,riderId:string,bearer:string){
    const initial=await loadCandidate(client,id);if(!initial||initial.envelope.actorRiderId!==riderId)return null;
    const admitted=await admission(client,initial.envelope,riderId,initial.envelope.actorDeviceId,bearer);if(!admitted)return null;
    const plan=await bindStoredCandidatePlan(client,initial.envelope,admitted.members);
    if(!plan||plan.sponsorSessionHash!==sessionTokenHash(bearer)||!(await client.query('SELECT 1 FROM private_mls_epoch_plans WHERE id=$1 AND candidate_consumed',[initial.plan_id])).rowCount)return null;
    const row=await loadCandidate(client,id);if(!row||!row.digest.equals(initial.digest)||row.sponsor_session_hash!==plan.sponsorSessionHash)return null;
    const candidate=row.envelope,original=sponsorProof(row);
    if(!signatureValid(admitted.key,candidateProof(candidate,original.challengeId,original.nonce),original.signature)||
      row.required_count!==plan.required.length||!requiredDigest(plan.required).equals(row.required_digest))return null;
    const {rows:stored}=await client.query<{device_id:string;role:RequiredAck['role']}>('SELECT device_id,role FROM private_mls_candidate_required_acks WHERE candidate_id=$1',[id]);
    if(stored.length!==row.required_count||!requiredDigest(stored.map(r=>({deviceId:r.device_id,role:r.role}))).equals(row.required_digest))return null;
    const proofs=await liveAckProofs(client,candidate);
    if(!verifyAckSet(candidate,plan.base,plan.next,proofs)||!await validConsumedClaim(client,candidate,plan.sponsorSessionHash,
      plan.next.find(m=>m.deviceId===candidate.targetDeviceId)?.riderId??null))return null;
    const generation=await privateMlsEligibilityDigest(client,admitted.members);
    return generation?{row,candidate,plan,proofs,ackDigest:independentAckDigest(proofs),generation,key:admitted.key}:null;
  }
  async function acceptedRecipient(client:PoolClient,id:string,riderId:string,deviceId:string,bearer:string){
    const initial=await acceptedRow(client,id);if(!initial)return null;
    const admitted=await admission(client,initial.envelope,riderId,deviceId,bearer);if(!admitted)return null;
    const live=await bindStoredAcceptedEpoch(client,initial.envelope,admitted.members,initial.generation_digest);if(!live)return null;
    const row=await acceptedRow(client,id);if(!row||!row.candidate_digest.equals(initial.candidate_digest))return null;
    const candidate=row.envelope,base=await historicalRoster(client,id,'base'),next=await historicalRoster(client,id,'next');
    if(base.length!==row.base_count||next.length!==row.next_count||groupRosterDigest(base).toString('base64url')!==candidate.baseRosterDigest||
      groupRosterDigest(next).toString('base64url')!==candidate.nextRosterDigest||groupRosterDigest(live).toString('base64url')!==candidate.nextRosterDigest)return null;
    const proofs=await historicalAcks(client,id);
    if(proofs.length!==row.required_count||independentAckDigest(proofs)!==row.ack_digest.toString('base64url')||
      !verifyAckSet(candidate,base,next,proofs))return null;
    const actor=next.find(m=>m.deviceId===candidate.actorDeviceId&&m.riderId===candidate.actorRiderId),original=sponsorProof(row);
    if(!actor||!signatureValid(Buffer.from(actor.publicKey,'base64url'),candidateProof(candidate,original.challengeId,original.nonce),original.signature)||
      !signatureValid(Buffer.from(actor.publicKey,'base64url'),promotionProof(candidate,row.ack_digest.toString('base64url'),row.promote_challenge_id,row.promote_nonce),row.promote_signature.toString('base64url')))return null;
    const {rows}=await client.query<{role:Role;payload_digest:Buffer}>('SELECT role,payload_digest FROM private_mls_accepted_recipients WHERE transition_id=$1 AND device_id=$2',[id,deviceId]);
    const recipient=rows[0];
    const expectedRole=deviceId===candidate.actorDeviceId?'sponsor':requiredAcks(candidate,base.map(m=>m.deviceId),next.map(m=>m.deviceId))?.find(r=>r.deviceId===deviceId)?.role;
    if(!recipient||recipient.role!==expectedRole||!next.some(m=>m.deviceId===deviceId&&m.riderId===riderId))return null;
    const payload=recipient.role==='welcome'?row.welcome_payload:row.commit_payload;
    if(!payload||createHash('sha256').update(payload).digest('base64url')!==recipient.payload_digest.toString('base64url')||
      recipient.payload_digest.toString('base64url')!==(recipient.role==='welcome'?candidate.welcomeDigest:candidate.commitDigest))return null;
    return {row,candidate,key:admitted.key,base,next,proofs,payload,role:recipient.role,payloadDigest:recipient.payload_digest.toString('base64url')};
  }
  type AcceptedData=NonNullable<Awaited<ReturnType<typeof acceptedRecipient>>>;
  function receiptFor(data:AcceptedData,riderId:string,deviceId:string,challengeId:string,nonce:string):MetadataReceipt{
    const candidate=data.candidate;
    return {keyId:metadataKeyId,candidateId:candidate.candidateId,candidateDigest:candidateDigest(candidate),scopeKey:candidate.scopeKey,
          groupId:candidate.groupId,baseEpoch:candidate.baseEpoch,nextEpoch:candidate.nextEpoch,applicationRevision:candidate.applicationRevision,
          eligibilityGenerationDigest:data.row.generation_digest.toString('base64url'),baseRosterDigest:candidate.baseRosterDigest,
          nextRosterDigest:candidate.nextRosterDigest,eligibleDigest:candidate.eligibleDigest,contextDigest:candidate.contextDigest,commitDigest:candidate.commitDigest,
          welcomeDigest:candidate.welcomeDigest,ackDigest:data.row.ack_digest.toString('base64url'),promotedAt:data.row.promoted_at.toISOString(),
          expiresAt:data.row.expires_at.toISOString(),riderId,deviceId,role:data.role,payloadDigest:data.payloadDigest,challengeId,nonce:nonce};
  }
  async function verifiedCommittedMetadataScope(client:PoolClient,riderId:string,bearer:string,transitionId:string,deviceId:string,
    request:CommittedScopeRequest,receipt:MetadataReceipt,receiptSignature:unknown){
    if(!receipt||typeof receipt!=='object'||!uuid(receipt.challengeId)||!bytes(receipt.nonce,32))return null;
    const data=await acceptedRecipient(client,transitionId,riderId,deviceId,bearer);if(!data||[...data.base,...data.next].some(member=>
      metadataKey.equals(Buffer.from(member.publicKey,'base64url'))))return null;
    const expected=receiptFor(data,riderId,deviceId,receipt.challengeId,receipt.nonce);
    const exactWire=metadataReceiptTranscript(expected);
    const fields=Object.keys(expected) as (keyof MetadataReceipt)[];
    if(Object.keys(receipt).length!==fields.length||!fields.every(field=>Object.hasOwn(receipt,field)&&receipt[field]===expected[field])||
      !signatureValid(metadataKey,exactWire,receiptSignature))return null;
    const {rows:[session]}=await client.query<{id:string;expires_at:Date;now:Date}>(`SELECT id,expires_at,clock_timestamp() AS now FROM account_sessions
      WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() FOR UPDATE`,[riderId,sessionTokenHash(bearer)]);
    if(!session||!identifier(session.id)||data.row.expires_at<=session.now)return null;
    // Signed exact metadata receipt verified independently; it is NOT evidence
    // that the recipient actually installed the accepted MLS state.
    const receiptDigest=createHash('sha256').update(exactWire).update(bytes(receiptSignature,64)!).digest('base64url');
    const scope:CommittedMetadataScope={
      audience:'com.ridercomms.app',purpose:'private_mls_committed_metadata',riderId,deviceId,publicKey:data.key.toString('base64url'),sessionId:session.id,
      transitionId,candidateDigest:expected.candidateDigest,scopeKey:expected.scopeKey,groupId:expected.groupId,epoch:expected.nextEpoch,
      applicationRevision:expected.applicationRevision,eligibilityGenerationDigest:expected.eligibilityGenerationDigest,
      rosterDigest:expected.nextRosterDigest,eligibleDigest:expected.eligibleDigest,contextDigest:expected.contextDigest,
      roster:byDevice(data.next),recipientRole:data.role,receiptDigest,nativeNonce:request.nativeNonce,nativeGeneration:request.nativeGeneration,
      metadataExpiresAt:expected.expiresAt,
    };
    return {scope,key:data.key,deadline:new Date(Math.min(session.expires_at.getTime(),data.row.expires_at.getTime()))};
  }
  return {
    // Independent read-only committed metadata lookup. No route/signer
    // for a V2 grant until verified installed native MLS state is available.
    async beginCommittedMetadataScope(riderId:string,bearer:string,transitionId:string,deviceId:string,
      request:unknown,receipt:MetadataReceipt,receiptSignature:unknown){
      if(!validCommittedScopeRequest(request))return null;
      const nativeRequest={...request};
      return transaction(async client=>{
        const current=await verifiedCommittedMetadataScope(client,riderId,bearer,transitionId,deviceId,nativeRequest,receipt,receiptSignature);if(!current)return null;
        const challengeId=randomUUID(),challenge=randomBytes(32).toString('base64url');
        const {rows:[row]}=await client.query<{expires_at:Date}>(`INSERT INTO private_committed_scope_challenges
          (device_id,transition_id,rider_id,session_hash,id,binding_digest,challenge,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,LEAST(clock_timestamp()+interval '60 seconds',$8))
          ON CONFLICT(device_id) DO UPDATE SET transition_id=excluded.transition_id,rider_id=excluded.rider_id,session_hash=excluded.session_hash,
          id=excluded.id,binding_digest=excluded.binding_digest,challenge=excluded.challenge,expires_at=excluded.expires_at
          RETURNING expires_at`,[deviceId,transitionId,riderId,sessionTokenHash(bearer),challengeId,committedMetadataScopeDigest(current.scope),challenge,current.deadline]);
        return {bindingDigest:committedMetadataScopeDigest(current.scope).toString('base64url'),challengeId,challenge,expiresAt:row!.expires_at.toISOString(),transportAvailable:false as const};
      });
    },
    async completeCommittedMetadataScope(riderId:string,bearer:string,transitionId:string,deviceId:string,
      request:unknown,receipt:MetadataReceipt,receiptSignature:unknown,challengeId:unknown,signature:unknown){
      if(!validCommittedScopeRequest(request)||!uuid(challengeId))return null;
      const nativeRequest={...request};
      return transaction(async client=>{
        const current=await verifiedCommittedMetadataScope(client,riderId,bearer,transitionId,deviceId,nativeRequest,receipt,receiptSignature);if(!current)return null;
        const {rows:[row]}=await client.query<{challenge:string;expires_at:Date}>(`DELETE FROM private_committed_scope_challenges
          WHERE device_id=$1 AND transition_id=$2 AND rider_id=$3 AND session_hash=$4 AND id=$5 AND binding_digest=$6
          AND expires_at>clock_timestamp() RETURNING challenge,expires_at`,
          [deviceId,transitionId,riderId,sessionTokenHash(bearer),challengeId,committedMetadataScopeDigest(current.scope)]);
        if(!row||!signatureValid(current.key,committedMetadataScopeProof(current.scope,challengeId,row.challenge,row.expires_at.toISOString()),signature))return null;
        const clock=await activeTime(client,riderId,bearer);
        if(!clock||clock.now>=row.expires_at||clock.now>=current.deadline)return null;
        return {scope:current.scope,expiresAt:row.expires_at.toISOString(),nativeInstallationVerified:false as const,transportAvailable:false as const};
      });
    },
    async beginPromotion(riderId:string,bearer:string,candidateId:string){
      return transaction(async client=>{
        const data=await verifyForPromotion(client,candidateId,riderId,bearer);if(!data)return null;
        const challengeId=randomUUID(),nonce=randomBytes(32).toString('base64url');
        await client.query(`INSERT INTO private_mls_promotion_challenges(candidate_id,id,rider_id,device_id,session_hash,ack_digest,nonce,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,LEAST(clock_timestamp()+interval '2 minutes',$8))
          ON CONFLICT(candidate_id) DO UPDATE SET id=excluded.id,rider_id=excluded.rider_id,device_id=excluded.device_id,
          session_hash=excluded.session_hash,ack_digest=excluded.ack_digest,nonce=excluded.nonce,expires_at=excluded.expires_at`,
          [candidateId,challengeId,riderId,data.candidate.actorDeviceId,sessionTokenHash(bearer),bytes(data.ackDigest,32),nonce,data.row.expires_at]);
        return {candidateDigest:candidateDigest(data.candidate),ackDigest:data.ackDigest,challengeId,nonce,transportAvailable:false};
      });
    },
    async completePromotion(riderId:string,bearer:string,candidateId:string,challengeId:string,signature:unknown){
      if(!uuid(challengeId))return null;
      return transaction(async client=>{
        const data=await verifyForPromotion(client,candidateId,riderId,bearer);if(!data)return null;
        const {candidate,row,plan,proofs,ackDigest,generation}=data;
        const {rows}=await client.query<{nonce:string;expires_at:Date}>(`DELETE FROM private_mls_promotion_challenges WHERE candidate_id=$1
          AND id=$2 AND rider_id=$3 AND device_id=$4 AND session_hash=$5 AND ack_digest=$6 AND expires_at>clock_timestamp() RETURNING nonce,expires_at`,
          [candidateId,challengeId,riderId,candidate.actorDeviceId,sessionTokenHash(bearer),bytes(ackDigest,32)]);
        const proof=rows[0];
        if(!proof||!signatureValid(data.key,promotionProof(candidate,ackDigest,challengeId,proof.nonce),signature))return null;
        const clock=await activeTime(client,riderId,bearer);
        if(!clock||clock.now>=proof.expires_at||clock.now>=row.expires_at||clock.now>=plan.expiresAt)return null;
        // Only metadata ordering. The original exact bytes/proof and every
        // verified independent device proof are archived before plan cascade.
        const {rows:[accepted]}=await client.query<{promoted_at:Date;expires_at:Date}>(`INSERT INTO private_mls_accepted_transitions(id,group_id,base_epoch,next_epoch,
          application_revision,generation_digest,sponsor_device_id,envelope,candidate_digest,submit_challenge_id,submit_nonce,submit_signature,
          promote_challenge_id,promote_nonce,promote_signature,ack_digest,commit_payload,welcome_payload,base_count,next_count,required_count,promoted_at,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,clock_timestamp(),clock_timestamp()+make_interval(mins=>$22))
          RETURNING promoted_at,expires_at`,[candidateId,row.group_id,candidate.baseEpoch,candidate.nextEpoch,candidate.applicationRevision,generation,
          candidate.actorDeviceId,JSON.stringify(candidate),row.digest,row.submit_challenge_id,row.submit_nonce,row.submit_signature,challengeId,proof.nonce,
          bytes(signature,64),bytes(ackDigest,32),row.commit_payload,row.welcome_payload,plan.base.length,plan.next.length,proofs.length,RECOVERY_MINUTES]);
        for(const [side,roster] of [['base',plan.base],['next',plan.next]] as const)
          for(const m of roster)await client.query('INSERT INTO private_mls_accepted_rosters(transition_id,side,device_id,public_key) VALUES($1,$2,$3,$4)',
            [candidateId,side,m.deviceId,Buffer.from(m.publicKey,'base64url')]);
        for(const p of proofs)await client.query('INSERT INTO private_mls_accepted_acks(transition_id,device_id,role,challenge_id,nonce,signature) VALUES($1,$2,$3,$4,$5,$6)',
          [candidateId,p.deviceId,p.role,p.challengeId,p.nonce,bytes(p.signature,64)]);
        for(const recipient of [{deviceId:candidate.actorDeviceId,role:'sponsor' as const},...plan.required])
          await client.query('INSERT INTO private_mls_accepted_recipients(transition_id,device_id,role,payload_digest) VALUES($1,$2,$3,$4)',
            [candidateId,recipient.deviceId,recipient.role,bytes(recipient.role==='welcome'?candidate.welcomeDigest:candidate.commitDigest,32)]);
        // Clock-based session expiry can occur while archiving even when
        // rows are locked. Recheck independent quorum, exact claim and live
        // sponsor immediately before the epoch CAS; any change rolls ALL back.
        const finalProofs=await liveAckProofs(client,candidate);
        const finalClock=await activeTime(client,riderId,bearer);
        if(!finalClock||finalClock.now>=row.expires_at||finalClock.now>=plan.expiresAt||
          finalClock.now>=proof.expires_at||independentAckDigest(finalProofs)!==ackDigest||
          !verifyAckSet(candidate,plan.base,plan.next,finalProofs)||
          !await validConsumedClaim(client,candidate,plan.sponsorSessionHash,plan.next.find(m=>m.deviceId===candidate.targetDeviceId)?.riderId??null))
          throw Error('private metadata authorization expired');
        const advanced=await client.query(`UPDATE private_mls_groups SET epoch=$2,roster_digest=$3,roster_count=$4,
          epoch_application_revision=$5,epoch_eligibility_generation_digest=$6
          WHERE group_id=$1 AND epoch=$7 AND application_revision=$5 AND roster_digest=$8 AND $9::timestamptz>clock_timestamp()
          AND $10::timestamptz>clock_timestamp() RETURNING group_id`,
          [row.group_id,candidate.nextEpoch,groupRosterDigest(plan.next),plan.next.length,candidate.applicationRevision,generation,candidate.baseEpoch,groupRosterDigest(plan.base),row.expires_at,plan.expiresAt]);
        if(!advanced.rowCount)throw Error('private metadata concurrency fence');
        await client.query('DELETE FROM private_mls_group_members WHERE group_id=$1',[row.group_id]);
        for(const m of plan.next)await client.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',
          [row.group_id,m.deviceId,Buffer.from(m.publicKey,'base64url')]);
        await client.query('DELETE FROM private_mls_epoch_plans WHERE id=$1',[candidate.planId]); // cascades transient candidate+claim
        return {metadataPromoted:true,transitionId:candidateId,liveEpoch:candidate.nextEpoch,
          promotedAt:accepted!.promoted_at.toISOString(),expiresAt:accepted!.expires_at.toISOString(),receiptSigned:false,transportAvailable:false};
      });
    },
    async beginReceipt(riderId:string,bearer:string,transitionId:string,deviceId:string){
      return transaction(async client=>{
        const data=await acceptedRecipient(client,transitionId,riderId,deviceId,bearer);if(!data)return null;
        const challengeId=randomUUID(),nonce=randomBytes(32).toString('base64url');
        await client.query(`INSERT INTO private_mls_receipt_challenges(transition_id,device_id,id,rider_id,session_hash,role,nonce,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,LEAST(clock_timestamp()+interval '2 minutes',$8))
          ON CONFLICT(transition_id,device_id) DO UPDATE SET id=excluded.id,rider_id=excluded.rider_id,session_hash=excluded.session_hash,
          role=excluded.role,nonce=excluded.nonce,expires_at=excluded.expires_at`,
          [transitionId,deviceId,challengeId,riderId,sessionTokenHash(bearer),data.role,nonce,data.row.expires_at]);
        return {candidateDigest:candidateDigest(data.candidate),role:data.role,challengeId,nonce,transportAvailable:false};
      });
    },
    async completeReceipt(riderId:string,bearer:string,transitionId:string,deviceId:string,challengeId:string,signature:unknown){
      if(!uuid(challengeId))return null;
      const prepared=await transaction(async client=>{
        const data=await acceptedRecipient(client,transitionId,riderId,deviceId,bearer);if(!data)return null;
        const {rows}=await client.query<{nonce:string;expires_at:Date}>(`DELETE FROM private_mls_receipt_challenges WHERE transition_id=$1 AND device_id=$2
          AND id=$3 AND rider_id=$4 AND session_hash=$5 AND role=$6 AND expires_at>clock_timestamp() RETURNING nonce,expires_at`,
          [transitionId,deviceId,challengeId,riderId,sessionTokenHash(bearer),data.role]);
        const challenge=rows[0],candidate=data.candidate;
        if(!challenge||!signatureValid(data.key,receiptDeliveryProof(transitionId,candidateDigest(candidate),riderId,deviceId,data.role,challengeId,challenge.nonce),signature))return null;
        const clock=await activeTime(client,riderId,bearer);
        if(!clock||clock.now>=challenge.expires_at||clock.now>=data.row.expires_at)return null;
        const receipt=receiptFor(data,riderId,deviceId,challengeId,challenge.nonce);
        return {receipt,data};
      });
      if(!prepared)return null;
      // Sign only immutable metadata known committed and independently
      // verify injected signer output. A failed signer never returns plaintext,
      // a fabricated signature or an unauthenticated receipt.
      const wire=metadataReceiptTranscript(prepared.receipt);
      let signed:Buffer;
      try{signed=await signMetadata(Buffer.from(wire));}
      catch{return null;}
      if(!Buffer.isBuffer(signed)||signed.length!==64)return null;
      const verifiedSignature=Buffer.from(signed);
      if(!signatureValid(metadataKey,wire,verifiedSignature.toString('base64url')))return null;
      // Recheck after external signing: eligibility, current exact epoch and
      // receipt scope may have changed since the first authorized read.
      const fresh=await transaction(client=>acceptedRecipient(client,transitionId,riderId,deviceId,bearer));
      if(!fresh||fresh.role!==prepared.receipt.role||fresh.payloadDigest!==prepared.receipt.payloadDigest||
        !fresh.row.candidate_digest.equals(prepared.data.row.candidate_digest)||!fresh.row.ack_digest.equals(prepared.data.row.ack_digest))return null;
      return {receipt:prepared.receipt,signature:verifiedSignature.toString('base64url'),candidate:fresh.candidate,
        baseRoster:fresh.base,nextRoster:fresh.next,independentProofs:fresh.proofs,sponsorProof:sponsorProof(fresh.row),
        promotionProof:{challengeId:fresh.row.promote_challenge_id,nonce:fresh.row.promote_nonce,signature:fresh.row.promote_signature.toString('base64url')},
        payload:fresh.payload.toString('base64url'),transportAvailable:false};
    },
  };
}
