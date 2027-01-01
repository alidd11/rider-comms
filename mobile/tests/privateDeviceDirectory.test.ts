import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { test } from 'node:test';
import { RiderCommsClient } from '../src/api/client.ts';
import { createPrivateDeviceDirectory, type PrivateDirectoryScope } from '../src/auth/privateDeviceDirectory.ts';
import { PRIVATE_DEVICE_DIRECTORY_PROTOCOL, type PrivateDirectoryTarget, type PrivateDirectoryChallenge } from '../src/auth/privateDeviceContract.ts';
import type { NativePrivateDeviceDirectory } from '../src/auth/nativePrivateDevice.ts';

const riderId = 'rider-A', peerId = 'rider-B';
const deviceId = randomUUID(), peerDevice = randomUUID(), challengeId = randomUUID();
const nonce = randomBytes(32).toString('base64url');
const own = generateKeyPairSync('ed25519'), peer = generateKeyPairSync('ed25519');
const selfKey = own.publicKey.export({ format: 'jwk' }).x!, peerKey = peer.publicKey.export({ format: 'jwk' }).x!;
const target: PrivateDirectoryTarget = { deviceId, kind: 'friend', targetId: peerId };
const goodChallenge: PrivateDirectoryChallenge = { ...target, protocol: PRIVATE_DEVICE_DIRECTORY_PROTOCOL, riderId, challengeId, nonce };
const transcript = Buffer.from(JSON.stringify([PRIVATE_DEVICE_DIRECTORY_PROTOCOL,riderId,deviceId,target.kind,target.targetId,challengeId,nonce]));
const self = { riderId, deviceId, publicKey: selfKey }, other = { riderId: peerId, deviceId: peerDevice, publicKey: peerKey };
const goodReply = { members: [self, other], transportAvailable: false };
const controller = () => new AbortController();

function fixture() {
  let challenge: unknown = goodChallenge, reply: unknown = goodReply;
  let proofDelta: Record<string, unknown> = {};
  let beginEffect = () => {}, signEffect = () => {}, completeEffect = () => {};
  let available = true;
  let signCalls = 0;
  const requests: Array<{ url: string; body: unknown; headers: HeadersInit | undefined }> = [];
  const client = new RiderCommsClient('https://synthetic.invalid', (async (url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push({ url, body, headers: init?.headers });
    assert.equal(init?.redirect, 'error'); assert.equal(init?.credentials, 'omit'); assert.equal(init?.cache, 'no-store');
    if (url.endsWith('/challenge')) { beginEffect(); return Response.json(challenge); }
    assert.ok(url.endsWith('/complete'));
    assert.ok(verify(null, transcript, own.publicKey, Buffer.from(body.signature,'base64url')));
    completeEffect();
    return Response.json(reply);
  }) as typeof fetch, 'synthetic-token');
  let scope: PrivateDirectoryScope | null = { riderId, client, generation: {} };
  const native: NativePrivateDeviceDirectory = {
    directoryAvailable: () => available,
    async signDirectoryChallenge(account, c, key) {
      ++signCalls;
      assert.equal(account, riderId); assert.equal(key, selfKey);
      assert.deepEqual(c, goodChallenge);
      const bytes = Buffer.from(JSON.stringify([c.protocol, account, c.deviceId, c.kind, c.targetId, c.challengeId, c.nonce]));
      signEffect();
      return { publicKey: selfKey, signature: sign(null, bytes, own.privateKey).toString('base64url'), ...proofDelta };
    },
  };
  return { adapter: createPrivateDeviceDirectory(() => scope, native), client, native, requests,
    setChallenge(v: unknown) { challenge=v; }, setReply(v: unknown) { reply=v; }, setProofDelta(v: Record<string, unknown>) { proofDelta=v; },
    setAvailable(v:boolean) { available=v; }, signCalls: () => signCalls, setScope(s:PrivateDirectoryScope | null){scope=s;},
    switchAccount(){ scope = { riderId:peerId, client, generation:{} }; },
    switchGeneration(){ scope = { riderId, client, generation:{} }; },
    switchClient(){ scope = { riderId, client: new RiderCommsClient('https://other.invalid'), generation:scope!.generation }; },
    effects(begin = ()=>{}, signing = ()=>{}, complete = ()=>{}) { beginEffect = begin; signEffect = signing; completeEffect = complete; },
  };
}

test('real Ed25519 verifies exact proof, HTTP sends only scoped fields, output excludes server extras', async () => {
  const f = fixture();
  f.setChallenge({ ...goodChallenge, privateKey: 'bad' });
  f.setReply({ ...goodReply, epoch: 9, members: [{ ...self, secret: 'bad' }, other] });
  const result = await f.adapter.fetchUnverified({ ...target }, selfKey, controller().signal);
  assert.deepEqual(result,goodReply);
  assert.equal(f.signCalls(),1);
  assert.equal(f.requests.length,2);
  assert.deepEqual(f.requests[0], { url:'https://synthetic.invalid/auth/private-devices/directory/challenge',
    body: target, headers: { 'Content-Type':'application/json', Authorization:'Bearer synthetic-token' } });
  assert.deepEqual(f.requests[1].body, { ...target, challengeId, signature: sign(null,transcript,own.privateKey).toString('base64url') });
});

test('wrong challenges never reach the native signer; old native, invalid self/target and abort never fetch', async () => {
  for (const challenge of [null,{...goodChallenge,protocol:'other'},{...goodChallenge,riderId:peerId},
    {...goodChallenge,deviceId:peerDevice},{...goodChallenge,targetId:'wrong'}, {...goodChallenge,kind:'ride'},
    {...goodChallenge,challengeId:'not-uuid'}, {...goodChallenge,nonce:'a'.repeat(43)}]){
    const f=fixture(); f.setChallenge(challenge);
    await assert.rejects(f.adapter.fetchUnverified(target,selfKey,controller().signal));
    assert.equal(f.signCalls(), 0); assert.equal(f.requests.length,1);
  }
  const f = fixture();
  f.setAvailable(false);
  await assert.rejects(f.adapter.fetchUnverified(target,selfKey,controller().signal));
  f.setAvailable(true);
  for(const t of [{...target,deviceId:'bad'},{...target,targetId:riderId},{...target,targetId:'bad\n'}]){
    await assert.rejects(f.adapter.fetchUnverified(t,selfKey,controller().signal));
  }
  await assert.rejects(f.adapter.fetchUnverified(target,'bad',controller().signal));
  const abort = controller(); abort.abort();
  await assert.rejects(f.adapter.fetchUnverified(target,selfKey,abort.signal));
  f.setScope(null);
  await assert.rejects(f.adapter.fetchUnverified(target,selfKey,controller().signal));
  assert.equal(f.requests.length,0);
});

test('rejects wrong native key, invalid proof, and inconsistent/unsafe rosters', async () => {
  for(const change of [{publicKey:peerKey},{signature:'bad'}]){
    const f=fixture(); f.setProofDelta(change);
    await assert.rejects(f.adapter.fetchUnverified(target,selfKey,controller().signal)); assert.equal(f.requests.length,1);
  }
  for(const reply of [null,{...goodReply,transportAvailable:true},{...goodReply,members:null},
    {...goodReply,members:[other]},{...goodReply,members:[other,self]},{...goodReply,members:[self,self]},
    {...goodReply,members:[{...self,publicKey:peerKey},other]},
    {...goodReply,members:[{...self,deviceId:randomUUID()},other]},
    {...goodReply,members:[self,{...other,deviceId}]},
    {...goodReply,members:[self,{...other,publicKey:selfKey}]},
    {...goodReply,members:[self,{...other,riderId:'wrong'}]},
    {...goodReply,members:[self,other,{...other,riderId:'rider-C',deviceId:randomUUID(),publicKey:randomBytes(32).toString('base64url')}]},
    {...goodReply,members:[self,...Array(20).fill(other)]},{...goodReply,members:[self,null]},
    {...goodReply,members:[self,{...other,riderId:'rider-B\n'}]}]){
    const f=fixture(); f.setReply(reply);
    await assert.rejects(f.adapter.fetchUnverified(target,selfKey,controller().signal));
    assert.equal(f.requests.length,2);
  }
});

test('fences stale generation, account, client, and signal in every async step; no concurrent retry', async () => {
  for(let stage=0;stage<3;stage++){
    for(const reason of ['account','generation','client','abort'] as const){
      const f=fixture(), abort=controller();
      const change=reason==='account'?f.switchAccount:reason==='generation'?f.switchGeneration:reason==='client'?f.switchClient:()=>abort.abort();
      const effects=[()=>{},()=>{},()=>{}]; effects[stage]=change;
      f.effects(...effects as [()=>void,()=>void,()=>void]);
      await assert.rejects(f.adapter.fetchUnverified(target,selfKey,abort.signal));
      assert.equal(f.requests.length,stage===2?2:1);
    }
  }
  const f=fixture(); const pending=f.adapter.fetchUnverified(target,selfKey,controller().signal);
  await assert.rejects(f.adapter.fetchUnverified(target,selfKey,controller().signal));
  assert.deepEqual(await pending,goodReply); assert.equal(f.requests.length,2);
  assert.deepEqual(await f.adapter.fetchUnverified(target,selfKey,controller().signal),goodReply);
});

test('ride directory accepts only a sorted bounded current-looking roster with exact self descriptor; still unverified', async () => {
  const ride: PrivateDirectoryTarget={ ...target, kind:'ride', targetId:'ride-demo' };
  const c={ ...goodChallenge, ...ride };
  const third={ riderId:'rider-C', deviceId:randomUUID(), publicKey:randomBytes(32).toString('base64url') };
  const client = {
    async beginPrivateDeviceDirectory() { return c; },
    async completePrivateDeviceDirectory() { return { members:[self,other,third],transportAvailable:false as const }; },
  };
  const native:NativePrivateDeviceDirectory = { directoryAvailable:()=>true,
    async signDirectoryChallenge(a,challenge,key) {
      assert.deepEqual(challenge,c); assert.equal(a,riderId); assert.equal(key,selfKey);
      return {publicKey:selfKey,signature:sign(null,Buffer.from(JSON.stringify([challenge.protocol,a,challenge.deviceId,challenge.kind,challenge.targetId,challenge.challengeId,challenge.nonce])),own.privateKey).toString('base64url')};
    },
  };
  const generation={};
  const adapter=createPrivateDeviceDirectory(()=>({riderId,client,generation}),native);
  assert.deepEqual(await adapter.fetchUnverified(ride,selfKey,controller().signal),{members:[self,other,third],transportAvailable:false});
});

test('unauthenticated API methods fail without fetch; server errors hide response text', async () => {
  let calls=0;
  const fail = (async()=>{++calls; return Response.json({privateKey:'sensitive'}, {status:403});}) as typeof fetch;
  const anonymous=new RiderCommsClient('https://synthetic.invalid',fail);
  const signal=controller().signal;
  await assert.rejects(anonymous.beginPrivateDeviceDirectory(target,signal));
  await assert.rejects(anonymous.completePrivateDeviceDirectory({...target,challengeId, signature:'bad'},signal));
  assert.equal(calls,0);
  const authenticated=new RiderCommsClient('https://synthetic.invalid',fail,'synthetic-token');
  await assert.rejects(authenticated.beginPrivateDeviceDirectory(target,signal), (error:Error)=>!error.message.includes('sensitive'));
  assert.equal(calls,1);
});
