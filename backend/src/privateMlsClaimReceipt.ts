import type { PoolClient } from 'pg';
import { sessionTokenHash } from './authStore.ts';
import { bindStoredGroupEpoch } from './privateDeviceGroupLedger.ts';
import type { KeyPackageScope } from './privateDeviceKeyPackages.ts';

type Descriptor={riderId:string;deviceId:string;publicKey:string};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function bytes(value:string,min:number,max=min):Buffer|null {
  if(!/^[A-Za-z0-9_-]+$/.test(value)||value.length>Math.ceil(max*4/3))return null;
  const result=Buffer.from(value,'base64url');
  return result.length>=min&&result.length<=max&&result.toString('base64url')===value?result:null;
}

/** INTERNAL prerequisite only; has no route and no candidate or epoch grant.
 * Future candidate handler must independently verify sponsor's signed exact
 * candidate proof and obtain a fresh authenticated directory snapshot. Use
 * the same SERIALIZABLE transaction for this CAS and candidate insertion.
 * If either fails, roll back both. Never call with caller-supplied membership.
 */
export async function consumeClaimForCandidate(client:PoolClient,params:{
  receiptId:string;candidateId:string;planId:string;applicationRevision:string;
  scope:Readonly<KeyPackageScope>;members:readonly Descriptor[];claimantBearer:string;
}):Promise<{receiptId:string;digest:string;expiresAt:Date}|null>{
  const {receiptId,candidateId,planId,applicationRevision,scope,members,claimantBearer}=params;
  if(!UUID.test(receiptId)||!UUID.test(candidateId)||!UUID.test(planId)||scope.operation!=='claim'||!claimantBearer)return null;
  const group=bytes(scope.groupId,16,64),digest=bytes(scope.digest,32);
  if(!group||!digest)return null;
  const binding=await bindStoredGroupEpoch(client,scope,members);
  const sessionHash=sessionTokenHash(claimantBearer);
  if(!binding||binding.planId!==planId||binding.applicationRevision!==applicationRevision||binding.sponsorSessionHash!==sessionHash)return null;
  const {rows}=await client.query<{expires_at:Date}>(`UPDATE private_mls_claim_receipts r
    SET consumed_candidate_id=$1,consumed_at=clock_timestamp()
    FROM account_sessions publisher,account_sessions claimant
    WHERE r.id=$2 AND r.digest=$3 AND r.plan_id=$4 AND r.group_id=$5 AND r.base_epoch=$6
      AND r.application_revision=$7 AND r.publisher_device_id=$8 AND r.claimant_device_id=$9
      AND r.claimant_session_hash=$10 AND r.consumed_at IS NULL AND r.expires_at>clock_timestamp()
      AND publisher.token_hash=r.publisher_session_hash AND publisher.user_id=$11 AND publisher.expires_at>clock_timestamp()
      AND claimant.token_hash=r.claimant_session_hash AND claimant.user_id=$12 AND claimant.expires_at>clock_timestamp()
    RETURNING r.expires_at`,[candidateId,receiptId,digest,planId,group,scope.baseEpoch,applicationRevision,
      scope.publisherDeviceId,scope.claimantDeviceId,sessionHash,scope.publisherRiderId,scope.claimantRiderId]);
  return rows[0]?{receiptId,digest:scope.digest,expiresAt:rows[0].expires_at}:null;
}
