import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { RiderCommsClient } from '../src/api/client.ts';
import { createPrivateDeviceEnrollment, type PrivateDeviceScope } from '../src/auth/privateDeviceEnrollment.ts';
import { PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL } from '../src/auth/privateDeviceContract.ts';
import type { NativePrivateDevice, PrivateDeviceProof } from '../src/auth/nativePrivateDevice.ts';

const account = 'synthetic-rider';
const request = { protocol: PRIVATE_DEVICE_BOOTSTRAP_PROTOCOL, riderId: account, challenge: randomBytes(32).toString('base64url') };
const ed = generateKeyPairSync('ed25519'), key = ed.publicKey.export({ format: 'jwk' }).x!;
const transcript = Buffer.from(JSON.stringify([request.protocol, account, request.challenge, key]));
const proof = { publicKey: key, signature: sign(null, transcript, ed.privateKey).toString('base64url'), ignored: 'never-serialize' };
const id = randomUUID(), now = '2026-12-29T00:00:00.000Z';
const device = { id, createdAt: now, revokedAt: null };
const signal = () => new AbortController().signal;
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fail = /Private device identity is unavailable/;
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};

function fixture(overrides: Partial<NativePrivateDevice> = {}) {
  const requests: Array<[string, string | undefined, string | undefined, unknown]> = [];
  let prepared = 0, signed = 0, unauthorized = 0;
  const replies: Record<string, () => Response | Promise<Response>> = {
    '': () => response({ devices: [device] }),
    '/enrol/challenge': () => response(request),
    '/enrol/complete': () => response({ id }, 201),
    '/revoke': () => response({ revoked: true }),
  };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname.replace('/auth/private-devices', '');
    requests.push([path, init?.method, (init?.headers as Record<string,string>)?.Authorization,
      init?.body ? JSON.parse(String(init.body)) : undefined]);
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.credentials, 'omit');
    return replies[path]!();
  }) as typeof fetch;
  const client = new RiderCommsClient('https://fixture.test', fetchImpl, 'existing-session', () => { unauthorized++; });
  let current: PrivateDeviceScope | null = { riderId: account, client, generation: {} };
  const native: NativePrivateDevice = {
    available: () => true,
    async prepareBootstrapKey(rider) { assert.equal(rider, account); prepared++; return key; },
    async signBootstrapChallenge(rider, challenge, expectedKey) {
      assert.equal(rider, account); assert.deepEqual(challenge, request); assert.equal(expectedKey,key);
      signed++; return proof;
    },
    ...overrides,
  };
  const service = createPrivateDeviceEnrollment(() => current, native);
  return { service, requests, replies, client, fetchImpl,
    count: () => ({ prepared, signed, unauthorized }),
    switch: (value: PrivateDeviceScope | null) => { current = value; },
    scope: () => current!,
  };
}

test('product client sends only bearer-scoped private device proof, list and revoke', async () => {
  const f = fixture();
  assert.deepEqual(await f.service.list(signal()), [device]);
  assert.deepEqual(await f.service.enrol(signal()), {id});
  await f.service.revoke(id, signal());
  assert.deepEqual(f.requests, [
    ['', 'GET', 'Bearer existing-session', undefined],
    ['/enrol/challenge', 'POST', 'Bearer existing-session', {}],
    ['/enrol/complete', 'POST', 'Bearer existing-session', {publicKey: key, signature: proof.signature}],
    ['/revoke', 'POST', 'Bearer existing-session', {id}],
  ]);
  assert.deepEqual(f.count(), {prepared:1,signed:1,unauthorized:0});
  f.replies[''] = () => response({devices:[{...device,revokedAt:now,rawKey:'ignored'}]});
  assert.deepEqual(await f.service.list(signal()), [{...device,revokedAt:now}]);
  f.replies[''] = () => response({devices:[]});
  assert.deepEqual(await f.service.list(signal()), []);
});

test('client requires bearer and rejects canceled requests before network; errors redact any private proof', async () => {
  const f = fixture(), anonymous = new RiderCommsClient('https://fixture.test',f.fetchImpl);
  await assert.rejects(anonymous.listPrivateDevices(signal()),fail);
  const aborted = new AbortController(); aborted.abort();
  await assert.rejects(f.client.beginPrivateDeviceEnrollment(aborted.signal),fail);
  assert.equal(f.requests.length,0);
  f.replies['/enrol/challenge'] = () => response({error: 'not_found', signature: proof.signature}, 404);
  await assert.rejects(f.service.enrol(signal()),fail);
  assert.equal(f.count().prepared,0);
  f.replies[''] = () => response({error: proof.signature},401);
  await assert.rejects(f.client.listPrivateDevices(signal()), error => error instanceof Error && !error.message.includes(proof.signature));
  assert.equal(f.count().unauthorized,1);
});

test('malformed or cross-account challenge never creates a key; malformed native proof is never sent', async () => {
  for (const malformed of [null, {...request,riderId:'other'}, {...request,protocol:'other'}, {...request,challenge:10}, {...request,challenge:'a'.repeat(43)}]) {
    const f = fixture(); f.replies['/enrol/challenge'] = () => response(malformed);
    await assert.rejects(f.service.enrol(signal()),fail);
    assert.equal(f.count().prepared,0); assert.equal(f.requests.length,1);
  }
  const wrongKey = fixture({ prepareBootstrapKey: async () => 'invalid' });
  await assert.rejects(wrongKey.service.enrol(signal()),fail);
  assert.equal(wrongKey.count().signed,0);
  for (const bad of [null, {...proof, publicKey:'bad'}, {...proof,signature:'bad'}]) {
    const f = fixture({ signBootstrapChallenge: async () => bad as PrivateDeviceProof });
    await assert.rejects(f.service.enrol(signal()),fail);
    assert.equal(f.requests.length,1);
  }
  const f = fixture(); f.replies['/enrol/complete'] = () => response({id:'invalid'});
  await assert.rejects(f.service.enrol(signal()),fail);
  assert.equal(f.requests.length,2);
  const unavailable = fixture({available:()=>false});
  await assert.rejects(unavailable.service.enrol(signal()),fail);
  assert.equal(unavailable.requests.length,0);
});

test('scope generation fences late challenge and disallows concurrent mutation; no silent retry', async () => {
  const f = fixture();
  const pending = deferred<Response>(); f.replies['/enrol/challenge'] = () => pending.promise;
  const promise=f.service.enrol(signal());
  await assert.rejects(f.service.enrol(signal()),fail);
  await assert.rejects(f.service.revoke(id,signal()),fail);
  const old = f.scope();
  f.switch(null);
  f.switch({...old,generation:{}});
  pending.resolve(response(request));
  await assert.rejects(promise,fail);
  assert.equal(f.count().prepared,0);
  f.replies['/enrol/challenge'] = () => response(request);
  assert.deepEqual(await f.service.enrol(signal()),{id});
});

test('late native preparation/signature and response cannot affect a changed account or client', async () => {
  const prep = deferred<string>(); const started = deferred<void>();
  const first = fixture({prepareBootstrapKey:() => {started.resolve();return prep.promise;}});
  const a = first.service.enrol(signal()); await started.promise;
  first.switch({...first.scope(),riderId:'other'});
  prep.resolve(key); await assert.rejects(a,fail);
  assert.equal(first.count().signed,0);
  const signed = deferred<PrivateDeviceProof>(), signStarted = deferred<void>();
  const second = fixture({signBootstrapChallenge:()=>{signStarted.resolve();return signed.promise;}});
  const b=second.service.enrol(signal()); await signStarted.promise;
  second.switch({...second.scope(),client:new RiderCommsClient('https://fixture.test', second.fetchImpl,'replacement-token')});
  signed.resolve(proof); await assert.rejects(b,fail); assert.equal(second.requests.length,1);
  const done = deferred<Response>(), sent = deferred<void>();
  const third=fixture(); third.replies['/enrol/complete']=()=>{sent.resolve();return done.promise;};
  const c=third.service.enrol(signal()); await sent.promise;
  third.switch(null); done.resolve(response({id},201)); await assert.rejects(c,fail);
  assert.equal(third.requests.length,2); // already dispatched, no retry/rollback inferred
});

test('list and revoke discard stale results, validate metadata and reject absent account', async () => {
  const f = fixture();
  for (const bad of [null,{devices:[device,device]}, {devices:[null]}, {devices:[{...device,id:'bad'}]},
    {devices:[{...device,createdAt:'invalid'}]}, {devices:[{...device,createdAt:'2026-02-31T00:00:00.000Z'}]},
    {devices:[{...device,revokedAt:'2026-01-01T00:00:00.000Z'}]}]) {
    f.replies['']=()=>response(bad); await assert.rejects(f.service.list(signal()),fail);
  }
  await assert.rejects(f.service.revoke('invalid',signal()),fail);
  f.replies['/revoke']=()=>response({revoked:false}); await assert.rejects(f.service.revoke(id,signal()),fail);
  const pending=deferred<Response>(); f.replies['']=()=>pending.promise;
  const a=f.service.list(signal()); f.switch(null); pending.resolve(response({devices:[]}));
  await assert.rejects(a,fail);
  await assert.rejects(f.service.list(signal()),fail);
  f.switch({riderId:account+'\n',client:f.client,generation:{}}); await assert.rejects(f.service.enrol(signal()),fail);
  f.switch({riderId:account,client:f.client,generation:{}});
  const pendingRevoke=deferred<Response>(); f.replies['/revoke']=()=>pendingRevoke.promise;
  const abort=new AbortController(); const b=f.service.revoke(id,abort.signal); abort.abort();
  pendingRevoke.resolve(response({revoked:true})); await assert.rejects(b,fail);
});
