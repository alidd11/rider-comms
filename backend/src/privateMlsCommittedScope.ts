import {createHash} from 'node:crypto';

export type CommittedScopeDevice={riderId:string;deviceId:string;publicKey:string};
export type CommittedMetadataScope={
  audience:'com.ridercomms.app';purpose:'private_mls_committed_metadata';
  riderId:string;deviceId:string;publicKey:string;sessionId:string;
  transitionId:string;candidateDigest:string;scopeKey:string;groupId:string;epoch:string;
  applicationRevision:string;eligibilityGenerationDigest:string;rosterDigest:string;eligibleDigest:string;contextDigest:string;
  roster:CommittedScopeDevice[];recipientRole:'sponsor'|'commit'|'welcome';receiptDigest:string;
  nativeNonce:string;nativeGeneration:string;metadataExpiresAt:string;
};
export type CommittedScopeRequest={
  audience:'com.ridercomms.app';purpose:'private_mls_committed_metadata';
  nativeNonce:string;nativeGeneration:string;
};
const canonicalNonce=(value:unknown):value is string=>typeof value==='string'&&value.length===43&&/^[A-Za-z0-9_-]+$/.test(value)&&
  Buffer.from(value,'base64url').length===32&&Buffer.from(value,'base64url').toString('base64url')===value;
export function validCommittedScopeRequest(request:unknown):request is CommittedScopeRequest{
  if(!request||typeof request!=='object')return false;
  const r=request as Partial<CommittedScopeRequest>;
  return Object.keys(r).length===4&&['audience','purpose','nativeNonce','nativeGeneration'].every(k=>Object.hasOwn(r,k))&&r.audience==='com.ridercomms.app'&&r.purpose==='private_mls_committed_metadata'&&
    canonicalNonce(r.nativeNonce)&&typeof r.nativeGeneration==='string'&&/^[1-9][0-9]{0,18}$/.test(r.nativeGeneration)&&
    BigInt(r.nativeGeneration)<=9223372036854775807n;
}
/** Only the server-verified metadata query. This transcript isn't a grant,
 * installation receipt, authorization to decrypt, or input to the V1 verifier. */
export function committedMetadataScopeTranscript(s:CommittedMetadataScope):Buffer{
  return Buffer.from(JSON.stringify(['btslabs:private-committed-metadata-scope:v1',
    s.audience,s.purpose,s.riderId,s.deviceId,s.publicKey,s.sessionId,s.transitionId,s.candidateDigest,s.scopeKey,s.groupId,s.epoch,
    s.applicationRevision,s.eligibilityGenerationDigest,s.rosterDigest,s.eligibleDigest,s.contextDigest,
    s.roster.map(d=>[d.riderId,d.deviceId,d.publicKey]),s.recipientRole,s.receiptDigest,s.nativeNonce,s.nativeGeneration,s.metadataExpiresAt]),'utf8');
}
export const committedMetadataScopeDigest=(scope:CommittedMetadataScope):Buffer=>createHash('sha256').update(committedMetadataScopeTranscript(scope)).digest();
export function committedMetadataScopeProof(s:CommittedMetadataScope,challengeId:string,challenge:string,expiresAt:string):Buffer{
  return Buffer.from(JSON.stringify(['btslabs:private-committed-metadata-scope-proof:v1',committedMetadataScopeDigest(s).toString('base64url'),
    challengeId,challenge,expiresAt]),'utf8');
}
