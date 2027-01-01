import type { KeyPackageChallenge, PlannedKeyPackageScope } from './privateKeyPackageContract';
import type { PrivateDirectoryChallenge } from './privateDeviceContract';
export type PrivateDeviceChallenge = { protocol: string; riderId: string; challenge: string };
export type PrivateDeviceProof = { publicKey: string; signature: string };
export type NativePrivateDevice = {
  available: () => boolean;
  prepareBootstrapKey: (account: string) => Promise<string>;
  signBootstrapChallenge: (account: string, challenge: PrivateDeviceChallenge, expectedPublicKey: string) => Promise<PrivateDeviceProof>;
};
export type NativePrivateDeviceDirectory = {
  directoryAvailable: () => boolean;
  signDirectoryChallenge: (account: string, challenge: PrivateDirectoryChallenge, expectedPublicKey: string) => Promise<PrivateDeviceProof>;
};
export type NativeKeyPackageSigner = {
  keyPackagesAvailable: () => boolean;
  signKeyPackageChallenge: (account:string, challenge:KeyPackageChallenge, expectedPublicKey:string, expectedPlan:PlannedKeyPackageScope) => Promise<PrivateDeviceProof>;
};
const unavailable = async (): Promise<never> => { throw new Error('Private device identity is unavailable.'); };
export const nativePrivateDevice: NativePrivateDevice & NativePrivateDeviceDirectory & NativeKeyPackageSigner = {
  available: () => false,
  keyPackagesAvailable: () => false,
  signKeyPackageChallenge: unavailable,
  directoryAvailable: () => false,
  signDirectoryChallenge: unavailable,
  prepareBootstrapKey: unavailable,
  signBootstrapChallenge: unavailable,
};
