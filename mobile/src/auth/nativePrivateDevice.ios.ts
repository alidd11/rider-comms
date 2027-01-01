import { requireOptionalNativeModule } from 'expo-modules-core';
import type { NativePrivateDevice, NativePrivateDeviceDirectory, NativeKeyPackageSigner, PrivateDeviceProof } from './nativePrivateDevice';
import { PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL, privateDirectoryKey, privateDirectorySignature, validPrivateDirectoryChallenge } from './privateDeviceContract';

import { keyPackageSigningFields, validKeyPackageChallenge, keyPackageActorMatches } from './privateKeyPackageContract';

const nativeModule = requireOptionalNativeModule<{
  prepareBootstrapKey(account: string): Promise<string>;
  signBootstrapChallenge(account: string, challenge: string): Promise<PrivateDeviceProof>;
  signDirectoryChallenge?: (account: string, deviceId: string, kind: string, targetId: string,
    challengeId: string, nonce: string, expectedPublicKey: string) => Promise<PrivateDeviceProof>;
  signKeyPackageChallengeV2?: (account:string, fields:string[], expectedPublicKey:string) => Promise<PrivateDeviceProof>;
}>('RiderPrivateDevice');

// Canonical unpadded base64url: unused low bits of the last character must be zero.
const bytes32 = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$(?![\s\S])/;
const bytes64 = /^[A-Za-z0-9_-]{85}[AQgw]$(?![\s\S])/;
const validAccount = /^[A-Za-z0-9_-]{1,128}$(?![\s\S])/;
const unavailable = () => new Error('Private device identity is unavailable.');

export const nativePrivateDevice: NativePrivateDevice & NativePrivateDeviceDirectory & NativeKeyPackageSigner = {
  available: () => Boolean(nativeModule),
  keyPackagesAvailable: () => typeof nativeModule?.signKeyPackageChallengeV2 === 'function',
  async signKeyPackageChallenge(account, challenge, expectedPublicKey, expectedPlan) {
    if (!nativeModule?.signKeyPackageChallengeV2 || !validKeyPackageChallenge(challenge,account,expectedPlan)
      || !keyPackageActorMatches(challenge,account,challenge.operation==='publish'?challenge.publisherDeviceId:challenge.claimantDeviceId)
      || !privateDirectoryKey(expectedPublicKey)) throw unavailable();
    const proof = await nativeModule.signKeyPackageChallengeV2(account,keyPackageSigningFields(challenge),expectedPublicKey);
    if(!proof || proof.publicKey!==expectedPublicKey || !privateDirectorySignature(proof.signature)) throw unavailable();
    return {publicKey:proof.publicKey,signature:proof.signature};
  },
  directoryAvailable: () => typeof nativeModule?.signDirectoryChallenge === 'function',
  async signDirectoryChallenge(account, challenge, expectedPublicKey) {
    if (!nativeModule?.signDirectoryChallenge || !validPrivateDirectoryChallenge(challenge, account, challenge)
      || !privateDirectoryKey(expectedPublicKey)) throw unavailable();
    const proof = await nativeModule.signDirectoryChallenge(account, challenge.deviceId, challenge.kind,
      challenge.targetId, challenge.challengeId, challenge.nonce, expectedPublicKey);
    if (!proof || proof.publicKey !== expectedPublicKey || !privateDirectorySignature(proof.signature)) throw unavailable();
    return { publicKey: proof.publicKey, signature: proof.signature };
  },
  async prepareBootstrapKey(account) {
    if (!nativeModule || !validAccount.test(account)) throw unavailable();
    const key = await nativeModule.prepareBootstrapKey(account);
    if (typeof key !== 'string' || !bytes32.test(key)) throw unavailable();
    return key;
  },
  async signBootstrapChallenge(account, options, expectedPublicKey) {
    if (!nativeModule || !validAccount.test(account) || options.protocol !== PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL
      || options.riderId !== account || !bytes32.test(options.challenge) || !bytes32.test(expectedPublicKey)) throw unavailable();
    const proof = await nativeModule.signBootstrapChallenge(account, options.challenge);
    if (!proof || proof.publicKey !== expectedPublicKey || typeof proof.signature !== 'string' || !bytes64.test(proof.signature))
      throw unavailable();
    // Allowlist output so even a future native bridge cannot forward unexpected fields.
    return { publicKey: proof.publicKey, signature: proof.signature };
  },
};
