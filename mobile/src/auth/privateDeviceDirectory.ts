import type { RiderCommsClient } from '../api/client.ts';
import type { NativePrivateDeviceDirectory } from './nativePrivateDevice.ts';
import { privateDirectoryIdentifier, privateDirectoryKey, privateDirectorySignature, privateDirectoryUuid,
  validPrivateDirectoryChallenge, validPrivateDirectoryTarget,
  type PrivateDirectoryTarget, type UnverifiedPrivateDirectory, type UnverifiedPrivateDeviceDescriptor } from './privateDeviceContract.ts';

type DirectoryClient = Pick<RiderCommsClient, 'beginPrivateDeviceDirectory' | 'completePrivateDeviceDirectory'>;
export type PrivateDirectoryScope = {
  riderId: string;
  client: DirectoryClient;
  // Change on *every* session/logout/account/token transition, including
  // returning to an earlier account.
  generation: object;
};
const unavailable = () => new Error('Private device directory is unavailable.');

function parseRoster(reply: UnverifiedPrivateDirectory, riderId: string, target: PrivateDirectoryTarget,
  selfKey: string): UnverifiedPrivateDirectory {
  if (!reply || reply.transportAvailable !== false || !Array.isArray(reply.members)
    || reply.members.length < 2 || reply.members.length > 20) throw unavailable();
  const deviceIds = new Set<string>(), publicKeys = new Set<string>();
  let previous = '';
  let self = false, friend = false;
  const members: UnverifiedPrivateDeviceDescriptor[] = [];
  for (const entry of reply.members) {
    if (!entry || !privateDirectoryIdentifier(entry.riderId) || entry.riderId <= previous
      || !privateDirectoryUuid(entry.deviceId) || !privateDirectoryKey(entry.publicKey)
      || deviceIds.has(entry.deviceId) || publicKeys.has(entry.publicKey)) throw unavailable();
    previous = entry.riderId;
    deviceIds.add(entry.deviceId);
    publicKeys.add(entry.publicKey);
    if (entry.riderId === riderId) {
      if (entry.deviceId !== target.deviceId || entry.publicKey !== selfKey) throw unavailable();
      self = true;
    } else if (target.kind === 'friend' && entry.riderId === target.targetId) friend = true;
    // Never forward unknown response fields, persist, or silently pin members.
    members.push({ riderId: entry.riderId, deviceId: entry.deviceId, publicKey: entry.publicKey });
  }
  if (!self || (target.kind === 'friend' && (!friend || members.length !== 2))) throw unavailable();
  return { members, transportAvailable: false };
}

/** Explicit, default-unwired lookup of unverified public descriptors. It grants
 * no trust, epoch, lease, transport, encryption or automatic fallback. An
 * independently verified local trust store is required before using any peer.
 * Concurrent operations are refused rather than superseding a live challenge. */
export function createPrivateDeviceDirectory(getScope: () => PrivateDirectoryScope | null, native: NativePrivateDeviceDirectory) {
  let lookingUp = false;
  function assertCurrent(scope: PrivateDirectoryScope, signal: AbortSignal) {
    const current = getScope();
    if (signal.aborted || !current || current.riderId !== scope.riderId || current.client !== scope.client
      || current.generation !== scope.generation) throw unavailable();
  }
  return {
    async fetchUnverified(target: PrivateDirectoryTarget, expectedSelfKey: string, signal: AbortSignal): Promise<UnverifiedPrivateDirectory> {
      const current = getScope();
      if (!current || signal.aborted || lookingUp || !native.directoryAvailable()
        || !privateDirectoryIdentifier(current.riderId) || !validPrivateDirectoryTarget(target)
        || !privateDirectoryKey(expectedSelfKey) || (target.kind === 'friend' && target.targetId === current.riderId)) throw unavailable();
      const scope = { ...current };
      const bound = { deviceId: target.deviceId, kind: target.kind, targetId: target.targetId };
      lookingUp = true;
      try {
        const challenge = await scope.client.beginPrivateDeviceDirectory(bound, signal);
        assertCurrent(scope, signal);
        if (!validPrivateDirectoryChallenge(challenge, scope.riderId, bound)) throw unavailable();
        // Copy exactly the validated fields before crossing the asynchronous
        // native boundary; do not sign server extras or a mutated response.
        const challengeId = challenge.challengeId;
        const proof = await native.signDirectoryChallenge(scope.riderId, {
          ...bound, protocol: challenge.protocol, riderId: scope.riderId, challengeId, nonce: challenge.nonce,
        }, expectedSelfKey);
        assertCurrent(scope, signal);
        if (!proof || proof.publicKey !== expectedSelfKey || !privateDirectorySignature(proof.signature)) throw unavailable();
        const reply = await scope.client.completePrivateDeviceDirectory({
          ...bound, challengeId, signature: proof.signature,
        }, signal);
        assertCurrent(scope, signal);
        return parseRoster(reply, scope.riderId, bound, expectedSelfKey);
      } catch { throw unavailable(); }
      finally { lookingUp = false; }
    },
  };
}
