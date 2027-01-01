import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createPeerTrust, type PeerDevice, type TrustLease } from '../src/security/peerTrust.ts';
import { createPrivateRosterAdmission } from '../src/security/privateRosterAdmission.ts';
import type { UnverifiedPrivateDirectory } from '../src/auth/privateDeviceContract.ts';

const makeDevice = (riderId: string, byte: number): PeerDevice => ({
  riderId, deviceId: randomUUID(), publicKey: Buffer.alloc(32, byte).toString('base64url'),
});
const local = makeDevice('alice', 1), bob = makeDevice('bob', 2), carol = makeDevice('carol', 3);
const target = { deviceId: local.deviceId, kind: 'friend' as const, targetId: bob.riderId };
const signal = () => new AbortController().signal;
const fail = /Private conversation verification unavailable/;
const fixture = () => {
  const records = new Map<string, string>();
  let lease: TrustLease = { account: local.riderId, generation: 1 };
  let generation: object = {};
  let active = true;
  const trust = createPeerTrust({
    lease: account => active && account === lease.account ? lease : null,
    get: async key => records.get(key) ?? null,
    set: async (key, value) => { records.set(key, value); },
    remove: async key => { records.delete(key); },
    sha256: async text => createHash('sha256').update(text).digest('hex'),
  });
  const getScope = () => active ? { local, lease, generation } : null;
  const pin = async (peer: PeerDevice) =>
    trust.verify(lease, local, peer, await trust.safetyCode(local, peer), null);
  const reset = () => { lease = { ...lease, generation: lease.generation + 1 }; generation = {}; };
  return { trust, pin, getScope, reset, records, logout: () => { active = false; } };
};
const roster = (members: PeerDevice[]): UnverifiedPrivateDirectory => ({ members, transportAvailable: false });

test('verified pins, not directory alone, authorize only a non-transport snapshot', async () => {
  const f = fixture();
  const admission = createPrivateRosterAdmission(f.getScope, {
    async fetchUnverified(got, key) {
      assert.deepEqual(got, target);
      assert.equal(key, local.publicKey);
      return roster([local, bob]);
    },
  }, f.trust);
  await assert.rejects(admission.verifyRoster(target, signal()), fail);
  assert.equal(f.records.size, 0, 'the server directory never creates a pin');
  await f.pin(bob);
  const result = await admission.verifyRoster(target, signal());
  assert.deepEqual(result, { local, peers: [bob], target, transportAvailable: false });
  assert.ok(Object.isFrozen(result.peers));
  assert.ok(Object.isFrozen(result.peers[0]));
});

test('rejects changed, unverified additional, duplicate and missing self descriptors', async () => {
  const f = fixture();
  await f.pin(bob);
  const ride = { ...target, kind: 'ride' as const, targetId: 'ride-abc' };
  for (const members of [
    [bob, carol], [local, local, bob], [local, makeDevice('bob', 4)],
    [local, bob, carol], [{ ...local, publicKey: carol.publicKey }, bob],
  ]) {
    const admission = createPrivateRosterAdmission(f.getScope, {
      async fetchUnverified() { return roster(members); },
    }, f.trust);
    await assert.rejects(admission.verifyRoster(ride, signal()), fail);
  }
  const wrongFriend = createPrivateRosterAdmission(f.getScope, {
    async fetchUnverified() { return roster([local, carol]); },
  }, f.trust);
  await assert.rejects(wrongFriend.verifyRoster(target, signal()), fail);
});

test('session replacement while directory lookup is in flight denies stale result', async () => {
  const f = fixture();
  await f.pin(bob);
  let resolve!: (value: UnverifiedPrivateDirectory) => void;
  const admission = createPrivateRosterAdmission(f.getScope, {
    fetchUnverified: () => new Promise(r => { resolve = r; }),
  }, f.trust);
  const pending = admission.verifyRoster(target, signal());
  f.reset();
  resolve(roster([local, bob]));
  await assert.rejects(pending, fail);
});

test('rejects aborted session and a trust adapter returning fewer members', async () => {
  const f = fixture();
  const controller = new AbortController();
  let fetched = 0;
  const admission = createPrivateRosterAdmission(f.getScope, {
    async fetchUnverified() { fetched++; return roster([local, bob]); },
  }, { async requireVerifiedRoster() { return []; } });
  controller.abort();
  await assert.rejects(admission.verifyRoster(target, controller.signal), fail);
  assert.equal(fetched, 0);
  await assert.rejects(admission.verifyRoster(target, signal()), fail);
  f.logout();
  await assert.rejects(admission.verifyRoster(target, signal()), fail);
  assert.equal(fetched, 1);
});

test('a generation change during async peer verification cannot yield a roster', async () => {
  const f = fixture();
  let finish!: (value: readonly PeerDevice[]) => void;
  let started!: () => void;
  const entered = new Promise<void>(resolve => { started = resolve; });
  const admission = createPrivateRosterAdmission(f.getScope, {
    async fetchUnverified() { return roster([local, bob]); },
  }, {
    requireVerifiedRoster() { started(); return new Promise(resolve => { finish = resolve; }); },
  });
  const pending = admission.verifyRoster(target, signal());
  await entered;
  f.reset();
  finish([bob]);
  await assert.rejects(pending, fail);
});
