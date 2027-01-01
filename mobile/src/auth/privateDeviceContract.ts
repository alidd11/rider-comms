export const PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL = 'rider-comms:private-device-bootstrap:v1';

export const PRIVATE_DEVICE_DIRECTORY_PROTOCOL = 'rider-comms:private-device-directory:v1';
export type PrivateDirectoryTarget = { deviceId: string; kind: 'friend' | 'ride'; targetId: string };
export type PrivateDirectoryChallenge = PrivateDirectoryTarget & {
  protocol: typeof PRIVATE_DEVICE_DIRECTORY_PROTOCOL;
  riderId: string;
  challengeId: string;
  nonce: string;
};
export type PrivateDirectoryCompletion = PrivateDirectoryTarget & { challengeId: string; signature: string };
// Server-provided hints, NOT cryptographically trusted peers or an epoch grant.
export type UnverifiedPrivateDeviceDescriptor = { riderId: string; deviceId: string; publicKey: string };
export type UnverifiedPrivateDirectory = { members: UnverifiedPrivateDeviceDescriptor[]; transportAvailable: false };
export const privateDirectoryIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$(?![\s\S])/.test(value);
export const privateDirectoryUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/.test(value);
export const privateDirectoryKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$(?![\s\S])/.test(value);
export const privateDirectorySignature = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{85}[AQgw]$(?![\s\S])/.test(value);
export function validPrivateDirectoryTarget(value: PrivateDirectoryTarget): boolean {
  return !!value && privateDirectoryUuid(value.deviceId) && privateDirectoryIdentifier(value.targetId)
    && (value.kind === 'friend' || value.kind === 'ride');
}
export function validPrivateDirectoryChallenge(value: PrivateDirectoryChallenge, riderId: string, target: PrivateDirectoryTarget): boolean {
  return !!value && value.protocol === PRIVATE_DEVICE_DIRECTORY_PROTOCOL && value.riderId === riderId
    && privateDirectoryIdentifier(riderId) && validPrivateDirectoryTarget(target)
    && value.deviceId === target.deviceId && value.kind === target.kind && value.targetId === target.targetId
    && privateDirectoryUuid(value.challengeId) && privateDirectoryKey(value.nonce);
}
