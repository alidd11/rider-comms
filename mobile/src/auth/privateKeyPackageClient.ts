import type { RiderCommsClient } from '../api/client.ts';
import type { NativeKeyPackageSigner } from './nativePrivateDevice.ts';
import { privateDirectoryIdentifier, privateDirectoryKey, privateDirectoryUuid, privateDirectorySignature } from './privateDeviceContract.ts';
import { decodePublicBytes, encodePublicBytes, keyPackageActorMatches, MAX_KEY_PACKAGE_BYTES, scopeFields, plannedScopeFields, plannedScopeMatches, planMatches,
  validKeyPackageChallenge, validKeyPackageScope, type KeyPackageScope, type KeyPackageReservation, type PlannedKeyPackageScope } from './privateKeyPackageContract.ts';

type Client = Pick<RiderCommsClient,'beginPrivateKeyPackage'|'completePrivateKeyPackage'>;
export type KeyPackageSession = {
  riderId:string; deviceId:string; publicKey:string; client:Client; generation:object;
  // Stable reference issued by the caller ONLY after independently verifying
  // the signed stage plan; replace it on any stage/epoch change (even back).
  stagedPlan:Readonly<PlannedKeyPackageScope>;
};
type PublicKeyPackageDependency = {
  // A future native MLS implementation must expose only signed public TLS
  // KeyPackage bytes for this exact scope. Never provide a private bundle.
  readPublicTls: (scope:Readonly<PlannedKeyPackageScope>,signal:AbortSignal)=>Promise<Uint8Array|null>;
  sha256: (bytes: Uint8Array)=>Promise<Uint8Array>;
};
export type UnverifiedClaimedTls = { receiptId:string; planId:string; applicationRevision:string; groupId:string; baseEpoch:string; digest:string; exactPublicTls:Uint8Array; expiresAt:string; transportAvailable:false };
const unavailable = () => new Error('Private key package is unavailable.');
const validExpiry = (value:unknown): value is string => typeof value==='string'
  && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$(?![\s\S])/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value
  && Date.parse(value)>Date.now() && Date.parse(value)<=Date.now()+720_000;

/** Explicit staging-only prerequisite. No production caller or automatic
 * key generation, package parsing, pinning, trust, lease, epoch or transport.
 * A claim is single-use even if its HTTP response is lost; never retry it
 * automatically. The caller must verify MLS TLS bytes with independent pins,
 * membership and the correct local group generation before using them. */
export function createPrivateKeyPackageClient(getSession:()=>KeyPackageSession|null,native:NativeKeyPackageSigner,
  core: PublicKeyPackageDependency | null) {
  let busy=false;
  const check=(session:KeyPackageSession,scope:PlannedKeyPackageScope,signal:AbortSignal)=>{
    const current=getSession();
    if(signal.aborted|| !current || current.riderId!==session.riderId || current.deviceId!==session.deviceId
      || current.publicKey!==session.publicKey || current.client!==session.client || current.generation!==session.generation || current.stagedPlan!==session.stagedPlan
      || !plannedScopeMatches(current.stagedPlan,scope)) throw unavailable();
  };
  async function checkDigest(bytes:Uint8Array,scope:PlannedKeyPackageScope,session:KeyPackageSession,signal:AbortSignal) {
    if(!core || !(bytes instanceof Uint8Array) || bytes.length<1 || bytes.length>MAX_KEY_PACKAGE_BYTES) throw unavailable();
    // The digest provider receives a separate copy; its asynchronous callback
    // cannot mutate the exact bytes reserved or returned by this adapter.
    const hashed=await core.sha256(new Uint8Array(bytes));
    check(session,scope,signal);
    if(!(hashed instanceof Uint8Array)||hashed.length!==32||encodePublicBytes(hashed)!==scope.digest) throw unavailable();
  }
  async function execute(input:PlannedKeyPackageScope,operation:KeyPackageScope['operation'],signal:AbortSignal):
    Promise<KeyPackageReservation|UnverifiedClaimedTls> {
    const current=getSession();
    if(!current||signal.aborted||busy||!core||!native.keyPackagesAvailable()
      ||!privateDirectoryIdentifier(current.riderId)||!privateDirectoryUuid(current.deviceId)||!privateDirectoryKey(current.publicKey)
      ||!validKeyPackageScope(input)||!plannedScopeMatches(current.stagedPlan,input)||input.operation!==operation||!keyPackageActorMatches(input,current.riderId,current.deviceId)) throw unavailable();
    const session={...current}, scope=Object.freeze(plannedScopeFields(input));
    busy=true;
    try {
      let keyPackage:string|undefined;
      if(operation==='publish') {
        const exact=await core.readPublicTls(scope,signal);
        check(session,scope,signal);
        if(!(exact instanceof Uint8Array)||exact.length<1||exact.length>MAX_KEY_PACKAGE_BYTES) throw unavailable();
        const publicBytes=new Uint8Array(exact);
        await checkDigest(publicBytes,scope,session,signal);
        keyPackage=encodePublicBytes(publicBytes);
      }
      const challenge=await session.client.beginPrivateKeyPackage(scopeFields(scope),signal);
      check(session,scope,signal);
      if(!validKeyPackageChallenge(challenge,session.riderId,scope)) throw unavailable();
      const challengeId=challenge.challengeId;
      const proof=await native.signKeyPackageChallenge(session.riderId,{...scope,protocol:challenge.protocol,
        riderId:session.riderId,challengeId,nonce:challenge.nonce,transportAvailable:false},session.publicKey,scope);
      check(session,scope,signal);
      if(!proof||proof.publicKey!==session.publicKey||!privateDirectorySignature(proof.signature)) throw unavailable();
      const reply=await session.client.completePrivateKeyPackage({...scope,challengeId,signature:proof.signature,
        ...(operation==='publish'?{keyPackage}:{})},signal);
      check(session,scope,signal);
      if(!reply||reply.transportAvailable!==false||reply.digest!==scope.digest||!planMatches(reply,scope)||!validExpiry(reply.expiresAt)) throw unavailable();
      if(operation==='publish') {
        if(!('reserved' in reply)||reply.reserved!==true||'keyPackage' in reply||'claimed' in reply||'receiptId' in reply) throw unavailable();
        return {reserved:true,digest:scope.digest,planId:scope.planId,applicationRevision:scope.applicationRevision,expiresAt:reply.expiresAt,transportAvailable:false};
      }
      if(!('claimed' in reply)||reply.claimed!==true||'reserved' in reply||!privateDirectoryUuid(reply.receiptId)
        ||reply.groupId!==scope.groupId||reply.baseEpoch!==scope.baseEpoch) throw unavailable();
      const bytes=decodePublicBytes(reply.keyPackage,1,MAX_KEY_PACKAGE_BYTES);
      if(!bytes) throw unavailable();
      // Capture only validated immutable fields before the async digest.
      const expiresAt=reply.expiresAt, receiptId=reply.receiptId;
      await checkDigest(bytes,scope,session,signal);
      if(!validExpiry(expiresAt)) throw unavailable();
      // The receipt is metadata only, not a signed relay or epoch receipt.
      return {receiptId,planId:scope.planId,applicationRevision:scope.applicationRevision,groupId:scope.groupId,
        baseEpoch:scope.baseEpoch,digest:scope.digest,exactPublicTls:bytes,expiresAt,transportAvailable:false};
    } catch { throw unavailable(); }
    finally { busy=false; }
  }
  return {
    async publish(scope:PlannedKeyPackageScope,signal:AbortSignal):Promise<KeyPackageReservation>{
      const reply=await execute(scope,'publish',signal);
      if(!('reserved' in reply))throw unavailable();
      return reply;
    },
    async claimUnverified(scope:PlannedKeyPackageScope,signal:AbortSignal):Promise<UnverifiedClaimedTls>{
      const reply=await execute(scope,'claim',signal);
      if(!('exactPublicTls' in reply))throw unavailable();
      return reply;
    },
  };
}
