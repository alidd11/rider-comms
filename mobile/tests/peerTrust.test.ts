import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createPeerTrust, type TrustLease } from '../src/security/peerTrust.ts';

const local = { riderId: 'alex', deviceId: '00000000-0000-4000-8000-000000000001', publicKey: 'A'.repeat(43) };
const peer = { riderId: 'bob', deviceId: '00000000-0000-4000-8000-000000000002', publicKey: 'E'.repeat(43) };
const rotated = { ...peer, deviceId: '00000000-0000-4000-8000-000000000003', publicKey: 'I'.repeat(43) };
function fixture() {
  const data = new Map<string,string>();
  let lease: TrustLease | null = { account: local.riderId, generation: 1 };
  const key = 'privatePeerTrust.v1.alex';
  let getHook: (() => Promise<void>) | null = null;
  let setHook: (() => Promise<void>) | null = null;
  let removeHook: (() => Promise<void>) | null = null;
  const trust = createPeerTrust({
    lease: account => lease?.account === account ? lease : null,
    get: async k => { await getHook?.(); return data.get(k) ?? null; },
    set: async (k,v) => { await setHook?.(); data.set(k,v); },
    remove: async k => { await removeHook?.(); data.delete(k); },
    sha256: async value => createHash('sha256').update(value).digest('hex'),
  });
  return { trust, data, key, lease: () => lease!, switch: (next: TrustLease | null) => { lease = next; },
    onGet: (fn: (() => Promise<void>) | null) => { getHook = fn; }, onSet: (fn: (() => Promise<void>) | null) => { setHook = fn; },
    onRemove: (fn: (() => Promise<void>) | null) => { removeHook = fn; } };
}
const unavailable = /Private peer trust unavailable/;
test('canonical full digest is symmetric and binds both device identities and keys', async () => {
  const {trust} = fixture();
  const code = await trust.safetyCode(local, peer);
  assert.equal(code.length,64);
  assert.equal(await trust.safetyCode(peer, local),code);
  assert.notEqual(await trust.safetyCode(local, rotated),code);
  assert.notEqual(await trust.safetyCode({...local,publicKey:'M'.repeat(43)},peer),code);
  await assert.rejects(trust.safetyCode(local,{...peer,publicKey:'B'.repeat(43)}),unavailable);
  await assert.rejects(trust.safetyCode(local,local),unavailable);
});
test('server descriptor is unverified; full independently compared digest only', async () => {
  const f=fixture(), {trust}=f, l=f.lease();
  assert.deepEqual(await trust.inspect(l,local,peer),{status:'unverified',previous:null});
  await assert.rejects(trust.requireVerified(l,local,peer),unavailable);
  const code=await trust.safetyCode(local,peer);
  await assert.rejects(trust.verify(l,local,peer,code.slice(0,12),null),unavailable);
  await assert.rejects(trust.verify(l,local,peer,'f'.repeat(64),null),unavailable);
  assert.equal(f.data.size,0);
  await trust.verify(l,local,peer,code,null);
  assert.deepEqual(await trust.requireVerified(l,local,peer),peer);
  assert.deepEqual(await trust.inspect(l,local,peer),{status:'verified',previous:code});
  await trust.verify(l,local,peer,code,code);
});
test('explicit rotation, immutable UUID, revoked and retired tombstones', async () => {
  const f=fixture(), {trust}=f, l=f.lease();
  const code=await trust.safetyCode(local,peer), next=await trust.safetyCode(local,rotated);
  await trust.verify(l,local,peer,code,null);
  assert.equal((await trust.inspect(l,local,rotated)).status,'key-changed');
  await assert.rejects(trust.requireVerified(l,local,rotated),unavailable);
  const sameUuid={...peer,publicKey:rotated.publicKey};
  await assert.rejects(trust.verify(l,local,sameUuid,await trust.safetyCode(local,sameUuid),code),unavailable);
  await assert.rejects(trust.verify(l,local,rotated,next,null),unavailable);
  await trust.revoke(l,local,peer);
  await trust.revoke(l,local,peer);
  assert.equal((await trust.inspect(l,local,peer)).status,'revoked');
  await assert.rejects(trust.verify(l,local,peer,code,code),unavailable);
  await assert.rejects(trust.verify(l,local,rotated,next,code),unavailable);
  await trust.verify(l,local,rotated,next,code+':revoked');
  assert.equal((await trust.inspect(l,local,peer)).status,'revoked');
  await assert.rejects(trust.verify(l,local,peer,code,next),unavailable);
  await assert.rejects(trust.revoke(l,local,peer),unavailable);
  assert.equal((await trust.inspect(l,local,rotated)).status,'verified');
});
test('corrupt/foreign storage fails closed rather than overwriting', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer);
  for(const raw of ['{','{}',JSON.stringify({version:1,local:peer,pins:[]}),JSON.stringify({version:1,local,pins:[{device:peer,revoked:'no',retired:[]}]})]) {
    f.data.set(f.key,raw);
    await assert.rejects(f.trust.verify(l,local,peer,code,null),unavailable);
    assert.equal(f.data.get(f.key),raw);
  }
  f.data.delete(f.key);
  f.onSet(async()=>{throw Error('locked');});
  await assert.rejects(f.trust.verify(l,local,peer,code,null),unavailable);
  assert.equal(f.data.size,0);
  f.onGet(async()=>{throw Error('locked');});
  await assert.rejects(f.trust.inspect(l,local,peer),unavailable);
});
test('account switch, ABA generation and stale write completion cannot authorize', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer);
  f.onGet(async()=>{ f.switch({account:local.riderId,generation:2}); });
  await assert.rejects(f.trust.verify(l,local,peer,code,null),unavailable);
  f.onGet(null);
  const newer=f.lease();
  f.onSet(async()=>{ f.switch({account:'another',generation:3}); });
  await assert.rejects(f.trust.verify(newer,local,peer,code,null),unavailable);
  assert.equal(f.data.has('privatePeerTrust.v1.another'),false);
  await assert.rejects(f.trust.requireVerified(newer,local,peer),unavailable);
  f.onSet(null);
  f.switch({account:local.riderId,generation:4});
  assert.equal((await f.trust.inspect(f.lease(),local,peer)).status,'verified');
  await assert.rejects(f.trust.inspect(f.lease(),{...local,publicKey:'M'.repeat(43)},peer),unavailable);
});
test('serialized stale verification cannot replace a pin from another verification screen', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer), next=await f.trust.safetyCode(local,rotated);
  const results=await Promise.allSettled([f.trust.verify(l,local,peer,code,null), f.trust.verify(l,local,rotated,next,null)]);
  assert.deepEqual(results.map(r=>r.status),['fulfilled','rejected']);
  assert.deepEqual(await f.trust.requireVerified(l,local,peer),peer);
});

test('roster requires every distinct pinned peer in one snapshot', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer);
  const other={...rotated,riderId:'charlie'};
  await f.trust.verify(l,local,peer,code,null);
  await assert.rejects(f.trust.requireVerifiedRoster(l,local,[peer,other]),unavailable);
  await f.trust.verify(l,local,other,await f.trust.safetyCode(local,other),null);
  assert.deepEqual(await f.trust.requireVerifiedRoster(l,local,[peer,other]),[peer,other]);
  await assert.rejects(f.trust.requireVerifiedRoster(l,local,[peer,peer]),unavailable);
  await assert.rejects(f.trust.requireVerifiedRoster(l,local,[]),unavailable);
  await f.trust.revoke(l,local,other);
  await assert.rejects(f.trust.requireVerifiedRoster(l,local,[peer,other]),unavailable);
});
test('confirmed deletion fences queued and in-flight mutations and deletes only the exact account', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer);
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve=>{entered=resolve;});
  const hold = new Promise<void>(resolve=>{release=resolve;});
  f.onSet(async()=>{entered(); await hold;});
  const inFlight = f.trust.verify(l,local,peer,code,null);
  const rejected = assert.rejects(inFlight,unavailable);
  await started;
  const queued = assert.rejects(f.trust.verify(l,local,peer,code,null),unavailable);
  f.data.set('privatePeerTrust.v1.another','untouched');
  const forgetting = f.trust.forgetDeletedAccount(local.riderId);
  release();
  await Promise.all([forgetting,rejected,queued]);
  assert.equal(f.data.has(f.key),false);
  assert.equal(f.data.get('privatePeerTrust.v1.another'),'untouched');
  f.switch({account:local.riderId,generation:2});
  await assert.rejects(f.trust.verify(f.lease(),local,peer,code,null),unavailable);
  await assert.rejects(f.trust.forgetDeletedAccount('alex/another'),unavailable);
});
test('deletion failure keeps account denied; other accounts remain available', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer);
  await f.trust.verify(l,local,peer,code,null);
  f.onRemove(async()=>{throw Error('locked');});
  await assert.rejects(f.trust.forgetDeletedAccount(local.riderId),unavailable);
  assert.deepEqual(JSON.parse(f.data.get(f.key)!), {version:1,deleted:true});
  await assert.rejects(f.trust.requireVerified(l,local,peer),unavailable);
  const other={...local,riderId:'another'};
  f.switch({account:other.riderId,generation:2});
  await f.trust.verify(f.lease(),other,peer,await f.trust.safetyCode(other,peer),null);
  assert.equal((await f.trust.inspect(f.lease(),other,peer)).status,'verified');
  f.onRemove(null);
  await f.trust.forgetDeletedAccount(local.riderId);
  assert.equal(f.data.has(f.key),false);
  assert.equal(f.data.has('privatePeerTrust.v1.another'),true);
});
test('fully inaccessible secure storage cannot reauthorize deleted account in this process', async () => {
  const f=fixture(), l=f.lease(), code=await f.trust.safetyCode(local,peer);
  await f.trust.verify(l,local,peer,code,null);
  f.onRemove(async()=>{throw Error('locked');});
  f.onSet(async()=>{throw Error('locked');});
  await assert.rejects(f.trust.forgetDeletedAccount(local.riderId),unavailable);
  f.switch({account:local.riderId,generation:2});
  assert.equal(f.data.has(f.key),true); // storage failure is not claimed erased
  await assert.rejects(f.trust.requireVerified(f.lease(),local,peer),unavailable);
  f.onRemove(null);
  await f.trust.forgetDeletedAccount(local.riderId);
  assert.equal(f.data.has(f.key),false);
});
