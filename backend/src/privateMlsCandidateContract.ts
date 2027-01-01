import { createHash } from 'node:crypto';

// Contract only. No endpoint, persistence, preview adapter, acceptance,
// receipt signer or epoch promotion is implemented by this module.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const MAX_WIRE=1_048_576;
type Operation='add'|'remove'|'rekey';
export type MlsCandidate={
  candidateId:string;planId:string;scopeKey:string;groupId:string;baseEpoch:string;nextEpoch:string;applicationRevision:string;
  actorRiderId:string;actorDeviceId:string;operation:Operation;targetDeviceId:string|null;
  baseRosterDigest:string;nextRosterDigest:string;eligibleDigest:string;contextDigest:string;
  commitDigest:string;commitBytes:number;welcomeDigest:string|null;welcomeBytes:number|null;
  claimReceiptId:string|null;keyPackageDigest:string|null;
};
export type MlsAck={
  riderId:string;deviceId:string;role:'commit'|'welcome';candidateDigest:string;
  payloadDigest:string;contextDigest:string;challengeId:string;nonce:string;
};
function bytes(value:unknown,min:number,max=min):value is string {
  if(typeof value!=='string'||value.length>Math.ceil(max*4/3)||!(/^[A-Za-z0-9_-]+$/).test(value))return false;
  const decoded=Buffer.from(value,'base64url');
  return decoded.length>=min&&decoded.length<=max&&decoded.toString('base64url')===value;
}
const uuid=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v);
const identifier=(v:unknown):v is string=>typeof v==='string'&&ID.test(v);
const epoch=(v:unknown):v is string=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&BigInt(v)<=9223372036854775807n;
const wireSize=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=MAX_WIRE;
function scope(v:unknown):boolean{
  if(typeof v!=='string')return false;
  const a=v.split(':');
  return (a.length===2&&a[0]==='ride'&&identifier(a[1]))||
    (a.length===3&&a[0]==='friend'&&identifier(a[1])&&identifier(a[2])&&a[1]!<a[2]!);
}
function exactFields(v:Record<string,unknown>,fields:readonly string[]):boolean {
  return Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k));
}
const CANDIDATE_FIELDS=['candidateId','planId','scopeKey','groupId','baseEpoch','nextEpoch','applicationRevision','actorRiderId',
  'actorDeviceId','operation','targetDeviceId','baseRosterDigest','nextRosterDigest','eligibleDigest','contextDigest','commitDigest',
  'commitBytes','welcomeDigest','welcomeBytes','claimReceiptId','keyPackageDigest'] as const;
export function validCandidate(v:unknown):v is MlsCandidate{
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const p=v as Record<string,unknown>;
  if(!exactFields(p,CANDIDATE_FIELDS)||!uuid(p.candidateId)||!uuid(p.planId)||!scope(p.scopeKey)||!bytes(p.groupId,16,64)||
    !epoch(p.baseEpoch)||!epoch(p.nextEpoch)||BigInt(p.nextEpoch)!==BigInt(p.baseEpoch)+1n||!epoch(p.applicationRevision)||
    !identifier(p.actorRiderId)||(typeof p.scopeKey==='string'&&p.scopeKey.startsWith('friend:')&&!p.scopeKey.split(':').slice(1).includes(p.actorRiderId))||!uuid(p.actorDeviceId)||!bytes(p.baseRosterDigest,32)||!bytes(p.nextRosterDigest,32)||
    !bytes(p.eligibleDigest,32)||!bytes(p.contextDigest,32)||!bytes(p.commitDigest,32)||!wireSize(p.commitBytes))return false;
  if(p.operation==='add')return uuid(p.targetDeviceId)&&p.targetDeviceId!==p.actorDeviceId&&bytes(p.welcomeDigest,32)&&
    wireSize(p.welcomeBytes)&&uuid(p.claimReceiptId)&&bytes(p.keyPackageDigest,32);
  if(p.operation==='remove'||p.operation==='rekey')return (p.operation==='remove'?uuid(p.targetDeviceId)&&p.targetDeviceId!==p.actorDeviceId:p.targetDeviceId===null)&&
    p.welcomeDigest===null&&p.welcomeBytes===null&&p.claimReceiptId===null&&p.keyPackageDigest===null;
  return false;
}
export function candidateEnvelope(v:MlsCandidate):Buffer{
  if(!validCandidate(v))throw new Error('invalid candidate contract');
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-candidate:v1',...CANDIDATE_FIELDS.map(k=>v[k])]),'utf8');
}
export function candidateDigest(v:MlsCandidate):string{
  return createHash('sha256').update(candidateEnvelope(v)).digest('base64url');
}
export function candidateProof(v:MlsCandidate,challengeId:string,nonce:string):Buffer{
  if(!uuid(challengeId)||!bytes(nonce,32))throw new Error('invalid candidate proof challenge');
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-candidate-proof:v1',candidateDigest(v),v.actorRiderId,v.actorDeviceId,challengeId,nonce]),'utf8');
}
export function matchesCandidateBytes(v:MlsCandidate,commit:Buffer,welcome:Buffer|null):boolean{
  if(!validCandidate(v)||commit.length!==v.commitBytes||createHash('sha256').update(commit).digest('base64url')!==v.commitDigest)return false;
  return v.operation==='add'?Boolean(welcome&&welcome.length===v.welcomeBytes&&createHash('sha256').update(welcome).digest('base64url')===v.welcomeDigest):welcome===null;
}
export type RequiredAck={deviceId:string;role:'commit'|'welcome'};
/** Exact required independent verifiers. Server must derive actual base/next
 * rosters from the ledger and recheck after all proofs. Missing independent
 * verifier is fail closed (single-survivor rekey/remove is not authorized).
 */
export function requiredAcks(v:MlsCandidate,base:readonly string[],next:readonly string[]):RequiredAck[]|null{
  if(!validCandidate(v)||!base.length||!next.length||base.length>20||next.length>20||base.some(x=>!uuid(x))||next.some(x=>!uuid(x))||
    new Set(base).size!==base.length||new Set(next).size!==next.length||!base.includes(v.actorDeviceId)||!next.includes(v.actorDeviceId))return null;
  const added=next.filter(x=>!base.includes(x)),removed=base.filter(x=>!next.includes(x));
  if(v.operation==='add'&&(added.length!==1||added[0]!==v.targetDeviceId||removed.length))return null;
  if(v.operation==='remove'&&(removed.length!==1||removed[0]!==v.targetDeviceId||added.length))return null;
  if(v.operation==='rekey'&&(added.length||removed.length))return null;
  const result:RequiredAck[]=next.filter(x=>x!==v.actorDeviceId).sort().map(deviceId=>({deviceId,role:added.includes(deviceId)?'welcome':'commit'}));
  return result.length?result:null;
}
/** A new member attests only to Welcome and computed GroupContext, not
 * decrypting the previous epoch's Commit. Existing retained devices attest
 * to Commit and computed GroupContext. Future handlers must verify the
 * registered signer and rollback-only native preview before signing.
 */
export function ackTranscript(v:MlsCandidate,a:MlsAck,expected:RequiredAck):Buffer|null{
  if(!validCandidate(v)||!exactFields(a,['riderId','deviceId','role','candidateDigest','payloadDigest','contextDigest','challengeId','nonce'])||
    !identifier(a.riderId)||!uuid(a.deviceId)||a.deviceId===v.actorDeviceId||a.deviceId!==expected.deviceId||a.role!==expected.role||
    (a.role!=='commit'&&a.role!=='welcome')||(a.role==='welcome'&&(v.operation!=='add'||a.deviceId!==v.targetDeviceId))||
    (a.role==='commit'&&v.operation==='add'&&a.deviceId===v.targetDeviceId)||
    a.candidateDigest!==candidateDigest(v)||a.contextDigest!==v.contextDigest||a.payloadDigest!==(a.role==='commit'?v.commitDigest:v.welcomeDigest)||
    !uuid(a.challengeId)||!bytes(a.nonce,32))return null;
  return Buffer.from(JSON.stringify(['rider-comms:private-mls-candidate-ack:v1',a.candidateDigest,a.riderId,a.deviceId,a.role,
    a.payloadDigest,a.contextDigest,a.challengeId,a.nonce]),'utf8');
}
