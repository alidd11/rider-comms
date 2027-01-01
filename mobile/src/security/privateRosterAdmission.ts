import type { PeerDevice, TrustLease } from './peerTrust.ts';
import {
  privateDirectoryIdentifier,
  privateDirectoryKey,
  privateDirectoryUuid,
  validPrivateDirectoryTarget,
  type PrivateDirectoryTarget,
  type UnverifiedPrivateDirectory,
} from '../auth/privateDeviceContract.ts';

type Scope = Readonly<{
  generation: object;
  lease: TrustLease;
  local: PeerDevice;
}>;
type Lookup = {
  fetchUnverified(target: PrivateDirectoryTarget, expectedSelfKey: string, signal: AbortSignal): Promise<UnverifiedPrivateDirectory>;
};
type Trust = {
  requireVerifiedRoster(lease: TrustLease, local: PeerDevice, peers: readonly PeerDevice[]): Promise<readonly PeerDevice[]>;
};
const unavailable = (): never => { throw Error('Private conversation verification unavailable.'); };
const copyDevice = (value: PeerDevice): PeerDevice => Object.freeze({ riderId: value.riderId, deviceId: value.deviceId, publicKey: value.publicKey });
const same = (a: PeerDevice, b: PeerDevice) =>
  a.riderId === b.riderId && a.deviceId === b.deviceId && a.publicKey === b.publicKey;

/** An independently pin-verified snapshot, NOT an epoch, lease, or permission
 * to send. A native MLS owner must consume current authenticated authority
 * receipts separately, and recheck the active account before any operation. */
export function createPrivateRosterAdmission(getScope: () => Scope | null, directory: Lookup, trust: Trust) {
  return {
    async verifyRoster(target: PrivateDirectoryTarget, signal: AbortSignal) {
      const active = getScope();
      if (!active || signal.aborted || !validPrivateDirectoryTarget(target)
        || !privateDirectoryIdentifier(active.local.riderId) || !privateDirectoryUuid(active.local.deviceId)
        || !privateDirectoryKey(active.local.publicKey) || active.local.deviceId !== target.deviceId
        || active.lease.account !== active.local.riderId) return unavailable();
      const bound = Object.freeze({ deviceId: target.deviceId, kind: target.kind, targetId: target.targetId });
      const local = copyDevice(active.local);
      const { lease, generation } = active;
      const current = () => {
        const now = getScope();
        if (signal.aborted || !now || now.generation !== generation || now.lease !== lease
          || !same(now.local, local)) unavailable();
      };
      try {
        const snapshot = await directory.fetchUnverified(bound, local.publicKey, signal);
        current();
        if (snapshot.transportAvailable !== false || !Array.isArray(snapshot.members)
          || snapshot.members.length < 2 || snapshot.members.length > 20) unavailable();
        const selves = snapshot.members.filter(member => member.riderId === local.riderId);
        if (selves.length !== 1 || !same(selves[0], local)) unavailable();
        const peers = snapshot.members.filter(member => member.riderId !== local.riderId);
        if (bound.kind === 'friend' && (peers.length !== 1 || peers[0].riderId !== bound.targetId)) unavailable();
        const verified = await trust.requireVerifiedRoster(lease, local, peers);
        current();
        // The trust store must validate exactly this set, never a subset.
        if (verified.length !== peers.length || verified.some((peer, index) => !same(peer, peers[index]))) unavailable();
        return Object.freeze({
          local,
          peers: Object.freeze(verified.map(copyDevice)),
          target: bound,
          transportAvailable: false as const,
        });
      } catch { return unavailable(); }
    },
  };
}
