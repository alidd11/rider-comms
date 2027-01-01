import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createStagedDeviceTrust, type DeviceAudience, type StagedDevice } from '../src/security/stagedDeviceTrust.ts';
import type { TrustLease } from '../src/security/peerTrust.ts';

const make=(riderId:string,n:number,key:string,audience:DeviceAudience='rider-comms'):StagedDevice=>({riderId,deviceId:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,publicKey:key.repeat(43),audience});
const local=make('alex',1,'A'), peer=make('bob',2,'E'), sibling=make('bob',3,'I'), ownSibling=make('alex',4,'M');
const unavailable=/Staged device trust unavailable/;
function fixture(audience:DeviceAudience='rider-comms',data=new Map<string,string>()){
  let lease:TrustLease|null={account:'alex',generation:1};
  let getHook:(()=>Promise<void>)|null=null,setHook:(()=>Promise<void>)|null=null,removeHook:(()=>Promise<void>)|null=null;
  const trust=createStagedDeviceTrust({audience,lease:account=>lease?.account===account?lease:null,
    get:async key=>{await getHook?.();return data.get(key)??null;},set:async(key,value)=>{await setHook?.();data.set(key,value);},remove:async key=>{await removeHook?.();data.delete(key);},
    sha256:async value=>createHash('sha256').update(value).digest('hex')});
  return {trust,data,key:`privatePeerTrust.v2.${audience}.alex`,lease:()=>lease!,switch:(v:TrustLease|null)=>{lease=v;},onGet:(v:typeof getHook)=>{getHook=v;},onSet:(v:typeof setHook)=>{setHook=v;},onRemove:(v:typeof removeHook)=>{removeHook=v;}};
}
async function pin(f:ReturnType<typeof fixture>,d:StagedDevice,own=local){await f.trust.verify(f.lease(),own,d,await f.trust.safetyCode(own,d),null);}

test('v1 never migrates or mutates; sibling and owned device need independent comparison',async()=>{
  const f=fixture(); f.data.set('privatePeerTrust.v1.alex','existing-v1-unchanged');
  assert.equal((await f.trust.inspect(f.lease(),local,peer)).status,'unverified');
  const code=await f.trust.safetyCode(local,peer);
  assert.equal(code,await f.trust.safetyCode(peer,local));
  assert.notEqual(code,await f.trust.safetyCode(local,sibling));
  await assert.rejects(f.trust.verify(f.lease(),local,peer,code.slice(0,12),null),unavailable);
  await pin(f,peer);
  assert.equal((await f.trust.inspect(f.lease(),local,sibling)).status,'unverified');
  assert.equal((await f.trust.inspect(f.lease(),local,ownSibling)).status,'unverified');
  await pin(f,sibling);await pin(f,ownSibling);
  assert.equal((await f.trust.inspect(f.lease(),local,peer)).status,'verified');
  assert.equal((await f.trust.inspect(f.lease(),local,sibling)).status,'verified');
  assert.equal(f.data.get('privatePeerTrust.v1.alex'),'existing-v1-unchanged');
  const raw=f.data.get(f.key)!;assert.ok(!raw.includes(peer.publicKey));assert.ok(!raw.includes(local.publicKey));
});

test('same UUID cannot rotate, change rider or revive; other exact devices remain independent',async()=>{
  const f=fixture();await pin(f,peer);await pin(f,sibling);
  const changed={...peer,publicKey:'Q'.repeat(43)};
  const seen=await f.trust.inspect(f.lease(),local,changed);assert.equal(seen.status,'key-changed');
  await assert.rejects(f.trust.verify(f.lease(),local,changed,await f.trust.safetyCode(local,changed),seen.previous),unavailable);
  const changedRider={...peer,riderId:'another'};
  assert.equal((await f.trust.inspect(f.lease(),local,changedRider)).status,'key-changed');
  await f.trust.revoke(f.lease(),local,peer);
  const revoked=await f.trust.inspect(f.lease(),local,changed);assert.equal(revoked.status,'revoked');
  await assert.rejects(f.trust.verify(f.lease(),local,peer,await f.trust.safetyCode(local,peer),revoked.previous),unavailable);
  assert.equal((await f.trust.inspect(f.lease(),local,sibling)).status,'verified');
  const sameKey={...sibling,deviceId:ownSibling.deviceId};
  await assert.rejects(pin(f,sameKey),unavailable);
});

test('audiences are separate even for same account; restored local key cannot inherit old pins',async()=>{
  const f=fixture();await pin(f,peer);
  const social=fixture('social',f.data), socialLocal=make('alex',5,'Q','social'), socialPeer=make('bob',6,'U','social');
  await assert.rejects(f.trust.inspect(f.lease(),socialLocal,socialPeer),unavailable);
  await assert.rejects(f.trust.inspect(f.lease(),local,socialPeer),unavailable);
  assert.equal((await social.trust.inspect(social.lease(),socialLocal,socialPeer)).status,'unverified');
  await pin(social,socialPeer,socialLocal);
  assert.equal((await social.trust.inspect(social.lease(),socialLocal,socialPeer)).status,'verified');
  const replacement=make('alex',7,'Y');
  await assert.rejects(f.trust.inspect(f.lease(),replacement,peer),unavailable);
  const empty=fixture();assert.equal((await empty.trust.inspect(empty.lease(),replacement,peer)).status,'unverified');
  await f.trust.forgetDeletedAccount('alex');assert.equal(f.data.has(f.key),false);assert.equal(social.data.has(social.key),true);
});

test('roster is exact devices, not riders; missing unverified or revoked leaf denies',async()=>{
  const f=fixture();await pin(f,peer);await pin(f,sibling);const roster=[local,peer,sibling,ownSibling],ids=roster.map(d=>d.deviceId);
  await assert.rejects(f.trust.requireVerifiedRoster(f.lease(),local,roster,ids),unavailable);
  await pin(f,ownSibling);
  assert.deepEqual(await f.trust.requireVerifiedRoster(f.lease(),local,roster,ids),roster);
  await assert.rejects(f.trust.requireVerifiedRoster(f.lease(),local,roster.slice(0,3),ids),unavailable);
  await assert.rejects(f.trust.requireVerifiedRoster(f.lease(),local,[peer,sibling],[peer.deviceId,sibling.deviceId]),unavailable);
  await assert.rejects(f.trust.requireVerifiedRoster(f.lease(),local,[local,peer,peer],[local.deviceId,peer.deviceId,sibling.deviceId]),unavailable);
  await f.trust.revoke(f.lease(),local,ownSibling);
  await assert.rejects(f.trust.requireVerifiedRoster(f.lease(),local,roster,ids),unavailable);
});

test('scope switch, stale screen and deletion fence queued and dispatched operations',async()=>{
  const f=fixture(),l=f.lease(),code=await f.trust.safetyCode(local,peer);
  f.onGet(async()=>{f.switch({account:'alex',generation:2});});
  await assert.rejects(f.trust.verify(l,local,peer,code,null),unavailable);f.onGet(null);
  await pin(f,peer);const screen=await f.trust.inspect(f.lease(),local,peer);
  await f.trust.revoke(f.lease(),local,peer);
  await assert.rejects(f.trust.verify(f.lease(),local,peer,code,screen.previous),unavailable);
  let enter!:()=>void,release!:()=>void;
  const entered=new Promise<void>(r=>{enter=r;}),held=new Promise<void>(r=>{release=r;});
  f.onSet(async()=>{enter();await held;});
  const inFlight=assert.rejects(pin(f,sibling),unavailable);await entered;
  const queued=assert.rejects(pin(f,ownSibling),unavailable);
  const deleteWork=f.trust.forgetDeletedAccount('alex');release();await Promise.all([inFlight,queued,deleteWork]);
  assert.equal(f.data.has(f.key),false);f.switch({account:'alex',generation:3});
  await assert.rejects(pin(f,sibling),unavailable);
});

test('storage corruption and locked deletion remain fail-closed, never import legacy records',async()=>{
  const f=fixture();f.data.set(f.key,'{');await assert.rejects(pin(f,peer),unavailable);assert.equal(f.data.get(f.key),'{');
  f.data.delete(f.key);await pin(f,peer);
  f.onRemove(async()=>{throw Error('locked');});await assert.rejects(f.trust.forgetDeletedAccount('alex'),unavailable);
  assert.deepEqual(JSON.parse(f.data.get(f.key)!),{version:2,deleted:true});
  const relaunched=fixture('rider-comms',f.data);await assert.rejects(relaunched.trust.inspect(relaunched.lease(),local,peer),unavailable);
  f.onSet(async()=>{throw Error('locked');});await assert.rejects(f.trust.forgetDeletedAccount('alex'),unavailable);
  f.switch({account:'alex',generation:2});await assert.rejects(pin(f,peer),unavailable);
});

test('different account lease never reads or deletes another account’s exact ledger',async()=>{
  const f=fixture();const l=f.lease(),code=await f.trust.safetyCode(local,peer), other=make('charlie',9,'c');
  f.onSet(async()=>{f.switch({account:'charlie',generation:2});});
  await assert.rejects(f.trust.verify(l,local,peer,code,null),unavailable);
  f.onSet(null);await pin(f,peer,other);
  const otherKey='privatePeerTrust.v2.rider-comms.charlie';
  assert.equal((await f.trust.inspect(f.lease(),other,peer)).status,'verified');
  await assert.rejects(f.trust.inspect(l,local,peer),unavailable);
  await f.trust.forgetDeletedAccount('alex');assert.equal(f.data.has(f.key),false);assert.equal(f.data.has(otherKey),true);
  assert.equal((await f.trust.inspect(f.lease(),other,peer)).status,'verified');
  f.onGet(async()=>{throw Error('locked');});await assert.rejects(f.trust.inspect(f.lease(),other,peer),unavailable);
  f.onGet(null);f.onSet(async()=>{throw Error('locked');});await assert.rejects(pin(f,sibling,other),unavailable);
  assert.equal((await f.trust.inspect(f.lease(),other,sibling)).status,'unverified');
});
