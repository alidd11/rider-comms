import { privateDirectoryIdentifier, privateDirectoryKey, privateDirectoryUuid } from './privateDeviceContract.ts';

export const PRIVATE_KEY_PACKAGE_PROTOCOL = 'rider-comms:private-device-key-package:v2';
export const MAX_KEY_PACKAGE_BYTES = 16384;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export type KeyPackageScope = {
  operation: 'publish' | 'claim'; kind: 'friend' | 'ride'; contextId: string; groupId: string; baseEpoch: string;
  publisherRiderId: string; publisherDeviceId: string; claimantRiderId: string; claimantDeviceId: string; digest: string;
};
/** Obtain these fields from an independently verified signed stage plan,
 * never from the provisional challenge or receipt itself. */
export type KeyPackagePlan = { planId:string; applicationRevision:string };
export type PlannedKeyPackageScope = KeyPackageScope & KeyPackagePlan;
export type KeyPackageChallenge = PlannedKeyPackageScope & {
  protocol: typeof PRIVATE_KEY_PACKAGE_PROTOCOL; riderId: string; challengeId: string; nonce: string; transportAvailable: false;
};
export type KeyPackageCompletion = PlannedKeyPackageScope & { challengeId: string; signature: string; keyPackage?: string };
export type KeyPackageReservation = KeyPackagePlan & { reserved: true; digest: string; expiresAt: string; transportAvailable: false };
export type UnverifiedKeyPackageClaim = KeyPackagePlan & { claimed: true; receiptId:string; groupId:string; baseEpoch:string; digest: string; keyPackage: string; expiresAt: string; transportAvailable: false };

export function encodePublicBytes(bytes: Uint8Array): string {
  let out = '', acc = 0, bits = 0;
  for (const byte of bytes) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 6) { bits -= 6; out += ALPHABET[(acc >>> bits) & 63]; }
    acc &= (1 << bits) - 1;
  }
  if (bits) out += ALPHABET[(acc << (6 - bits)) & 63];
  return out;
}
/** Bounded canonical encoding only; does not parse or validate MLS. */
export function decodePublicBytes(value: unknown, min: number, max: number): Uint8Array | null {
  if (typeof value !== 'string' || value.length > Math.ceil(max * 4 / 3)
    || !/^[A-Za-z0-9_-]+$(?![\s\S])/.test(value) || value.length % 4 === 1) return null;
  const n = Math.floor(value.length * 6 / 8);
  if (n < min || n > max) return null;
  const out = new Uint8Array(n);
  let acc = 0, bits = 0, index = 0;
  for (const char of value) {
    acc = (acc << 6) | ALPHABET.indexOf(char); bits += 6;
    if (bits >= 8) { bits -= 8; out[index++] = (acc >>> bits) & 255; acc &= (1 << bits) - 1; }
  }
  return acc === 0 && index === n ? out : null;
}
export function scopeFields(s: KeyPackageScope): KeyPackageScope {
  return { operation:s.operation, kind:s.kind, contextId:s.contextId, groupId:s.groupId, baseEpoch:s.baseEpoch,
    publisherRiderId:s.publisherRiderId,publisherDeviceId:s.publisherDeviceId,claimantRiderId:s.claimantRiderId,
    claimantDeviceId:s.claimantDeviceId,digest:s.digest };
}
export function validKeyPackageScope(s: KeyPackageScope): boolean {
  return !!s && (s.operation === 'publish' || s.operation === 'claim')
    && (s.kind === 'friend' || s.kind === 'ride') && privateDirectoryIdentifier(s.contextId)
    && privateDirectoryIdentifier(s.publisherRiderId) && privateDirectoryIdentifier(s.claimantRiderId)
    && s.publisherRiderId !== s.claimantRiderId && privateDirectoryUuid(s.publisherDeviceId) && privateDirectoryUuid(s.claimantDeviceId)
    && s.publisherDeviceId !== s.claimantDeviceId && !!decodePublicBytes(s.groupId,16,64)
    && privateDirectoryKey(s.digest) && typeof s.baseEpoch === 'string' && /^(0|[1-9][0-9]{0,18})$(?![\s\S])/.test(s.baseEpoch)
    && (s.baseEpoch.length < 19 || s.baseEpoch <= '9223372036854775806')
    && (s.kind !== 'friend' || s.contextId === s.publisherRiderId);
}
export function keyPackageActorMatches(s:KeyPackageScope,riderId:string,deviceId:string):boolean {
  return s.operation === 'publish' ? s.publisherRiderId === riderId && s.publisherDeviceId === deviceId
    : s.claimantRiderId === riderId && s.claimantDeviceId === deviceId;
}
export function validKeyPackagePlan(plan:KeyPackagePlan):boolean {
  return !!plan && privateDirectoryUuid(plan.planId) && typeof plan.applicationRevision==='string'
    && /^(0|[1-9][0-9]{0,18})$(?![\s\S])/.test(plan.applicationRevision)
    && (plan.applicationRevision.length<19 || plan.applicationRevision<='9223372036854775807');
}
export function planMatches(a:KeyPackagePlan,b:KeyPackagePlan):boolean {
  return validKeyPackagePlan(a) && validKeyPackagePlan(b)
    && a.planId===b.planId && a.applicationRevision===b.applicationRevision;
}
export function plannedScopeFields(s:PlannedKeyPackageScope):PlannedKeyPackageScope {
  return {...scopeFields(s),planId:s.planId,applicationRevision:s.applicationRevision};
}
export function plannedScopeMatches(a:PlannedKeyPackageScope,b:PlannedKeyPackageScope):boolean {
  return validKeyPackageScope(a) && validKeyPackageScope(b) && planMatches(a,b)
    && Object.entries(scopeFields(b)).every(([k,v])=>a[k as keyof KeyPackageScope]===v);
}
export function validKeyPackageChallenge(c:KeyPackageChallenge,riderId:string,scope:PlannedKeyPackageScope):boolean {
  return !!c && c.protocol===PRIVATE_KEY_PACKAGE_PROTOCOL && c.riderId===riderId
    && c.transportAvailable===false && plannedScopeMatches(c,scope)
    && privateDirectoryUuid(c.challengeId) && privateDirectoryKey(c.nonce);
}
/** Only the fields native will independently decode and validate. */
export function keyPackageSigningFields(c:KeyPackageChallenge):string[] {
  return [c.operation,c.kind,c.contextId,c.groupId,c.baseEpoch,c.publisherRiderId,c.publisherDeviceId,
    c.claimantRiderId,c.claimantDeviceId,c.digest,c.planId,c.applicationRevision,c.challengeId,c.nonce];
}
