import { createHash as mockCreateHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { RiderCommsClient } from '../../src/api/client';
import { createPrivateKeyPackageClient, type KeyPackageSession } from '../../src/auth/privateKeyPackageClient';
import { PRIVATE_KEY_PACKAGE_PROTOCOL, MAX_KEY_PACKAGE_BYTES, scopeFields, plannedScopeFields, validKeyPackagePlan,
  type KeyPackageChallenge, type PlannedKeyPackageScope } from '../../src/auth/privateKeyPackageContract';
import { sha256PublicKeyPackage } from '../../src/auth/privateKeyPackageSha256';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256:'SHA-256' },
  digest: jest.fn(async (algorithm:string, bytes:Uint8Array) => {
    if (algorithm !== 'SHA-256') throw new Error('unexpected digest algorithm');
    return Uint8Array.from(mockCreateHash('sha256').update(bytes).digest()).buffer;
  }),
}));

const publisher=generateKeyPairSync('ed25519'), claimant=generateKeyPairSync('ed25519');
const publisherRiderId='publisher', claimantRiderId='claimant';
const publisherDeviceId=randomUUID(), claimantDeviceId=randomUUID();
const scope:PlannedKeyPackageScope = {
  operation:'publish',kind:'ride',contextId:'private-ride',groupId:randomBytes(64).toString('base64url'),
  baseEpoch:'9223372036854775806',publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,
  digest:'',planId:randomUUID(),applicationRevision:'9223372036854775807',
};
const signal = () => new AbortController().signal;
const native = (proof:jest.Mock) => {
  const expo = jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const original = expo.requireOptionalNativeModule;
  // Actual iOS adapter, with the only native boundary replaced. No Keychain
  // or Expo native signing is claimed; Node produces real Ed25519 proof.
  jest.spyOn(expo,'requireOptionalNativeModule').mockImplementation(name => name==='RiderPrivateDevice'
    ? {signKeyPackageChallengeV2:proof} : original(name));
  let adapter!:typeof import('../../src/auth/nativePrivateDevice.ios')['nativePrivateDevice'];
  jest.isolateModules(() => {
    adapter=jest.requireActual<typeof import('../../src/auth/nativePrivateDevice.ios')>('../../src/auth/nativePrivateDevice.ios').nativePrivateDevice;
  });
  return adapter;
};
afterEach(()=>jest.restoreAllMocks());

function fixture(operation:PlannedKeyPackageScope['operation'], length=257) {
  const publicTls=Uint8Array.from(randomBytes(length));
  const digest=mockCreateHash('sha256').update(publicTls).digest('base64url');
  const plan={...scope,operation,digest};
  const keys=operation==='publish'?publisher:claimant;
  const riderId=operation==='publish'?publisherRiderId:claimantRiderId;
  const deviceId=operation==='publish'?publisherDeviceId:claimantDeviceId;
  const publicKey=keys.publicKey.export({format:'jwk'}).x!;
  const challengeId=randomUUID(), nonce=randomBytes(32).toString('base64url');
  const expiresAt=new Date(Date.now()+180_000).toISOString(), receiptId=randomUUID();
  const challenge:KeyPackageChallenge={...plan,protocol:PRIVATE_KEY_PACKAGE_PROTOCOL,riderId,challengeId,nonce,transportAvailable:false};
  const transcript=Buffer.from(JSON.stringify([PRIVATE_KEY_PACKAGE_PROTOCOL,operation,riderId,plan.kind,plan.contextId,plan.groupId,
    plan.baseEpoch,publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,digest,plan.planId,
    plan.applicationRevision,challengeId,nonce]));
  const reservation={reserved:true,digest,planId:plan.planId,applicationRevision:plan.applicationRevision,expiresAt,transportAvailable:false};
  const claim={claimed:true,receiptId,digest,planId:plan.planId,applicationRevision:plan.applicationRevision,
    groupId:plan.groupId,baseEpoch:plan.baseEpoch,keyPackage:Buffer.from(publicTls).toString('base64url'),expiresAt,transportAvailable:false};
  let beginReply:unknown=challenge, completeReply:unknown=operation==='publish'?reservation:claim;
  let afterBegin=()=>{}, afterComplete=()=>{}, nativeEffect=()=>{};
  let nativeError:unknown=null;
  let scopeLease:Readonly<PlannedKeyPackageScope>=Object.freeze({...plan});
  let session:KeyPackageSession|null;
  const requests: Array<{ url:string; body:Record<string,unknown> }> = [];
  const proof=jest.fn(async (owner:string, fields:string[], expected:string)=>{
    const exact=Buffer.from(JSON.stringify([PRIVATE_KEY_PACKAGE_PROTOCOL,fields[0],owner,...fields.slice(1)]));
    expect(owner).toBe(riderId);expect(expected).toBe(publicKey);expect(exact).toEqual(transcript);
    nativeEffect();
    if(nativeError)throw nativeError;
    return {publicKey,signature:sign(null,exact,keys.privateKey).toString('base64url'),rawSecret:'must not escape'};
  });
  const adapter=native(proof);
  const fetchMock=jest.fn(async(url:string,init:RequestInit)=>{
    expect(init.redirect).toBe('error');expect(init.cache).toBe('no-store');expect(init.credentials).toBe('omit');
    expect((init.headers as Record<string,string>).Authorization).toBe('Bearer synthetic-test');
    const body=JSON.parse(String(init.body)); requests.push({url,body});
    let response:unknown;
    if(url.endsWith('/challenge')) {
      expect(body).toEqual(scopeFields(plan));
      afterBegin();
      response=beginReply;
    } else {
      expect(url.endsWith('/complete')).toBe(true);
      expect(verify(null,transcript,keys.publicKey,Buffer.from(body.signature,'base64url'))).toBe(true);
      expect(body).toEqual({...plan,challengeId,signature:body.signature,
        ...(operation==='publish'?{keyPackage:Buffer.from(publicTls).toString('base64url')}:{})});
      afterComplete();
      response=completeReply;
    }
    return {status:200,ok:true,headers:{get:()=> 'application/json'},json:async()=>response} as unknown as Response;
  });
  const client=new RiderCommsClient('https://synthetic.invalid',fetchMock as unknown as typeof fetch,'synthetic-test');
  session={riderId,deviceId,publicKey,client,generation:{},stagedPlan:scopeLease};
  const readPublicTls=jest.fn(async (requested:Readonly<PlannedKeyPackageScope>)=>{
    expect(requested).toEqual(plan);expect(Object.isFrozen(requested)).toBe(true);
    return publicTls;
  });
  const sha256=jest.fn(sha256PublicKeyPackage);
  const core={readPublicTls,sha256};
  const runtime=createPrivateKeyPackageClient(()=>session,adapter,core);
  return { runtime,plan,challenge,claim,reservation,publicTls,requests,proof,fetchMock,adapter,client,core,
    setChallenge:(v:unknown)=>{beginReply=v;},setReceipt:(v:unknown)=>{completeReply=v;},
    setAfterBegin:(fn:()=>void)=>{afterBegin=fn;},setAfterComplete:(fn:()=>void)=>{afterComplete=fn;},
    setNativeEffect:(fn:()=>void)=>{nativeEffect=fn;},setNativeError:(e:unknown)=>{nativeError=e;},
    replacePin:(v:Readonly<PlannedKeyPackageScope> = {...scopeLease})=>{
      scopeLease=v; if(session)session={...session,stagedPlan:scopeLease};
    },
    session:()=>session,
    setSession:(s:KeyPackageSession|null)=>{session=s;},
  };
}

test('actual runtime adapters publish and claim exact v2 bytes/proof against the independent stage pin',async()=>{
  const p=fixture('publish',258);
  p.setChallenge({...p.challenge,unknownSecret:'strip'});
  p.setReceipt({...p.reservation,unknownSecret:'strip'});
  await expect(p.runtime.publish(p.plan,signal())).resolves.toEqual(p.reservation);
  expect(p.requests).toHaveLength(2);expect(p.proof).toHaveBeenCalledTimes(1);
  expect(p.core.readPublicTls).toHaveBeenCalledTimes(1);expect(p.core.sha256).toHaveBeenCalledTimes(1);
  expect(p.requests[0].body).not.toHaveProperty('planId');
  expect(p.requests[1].body).not.toHaveProperty('rawSecret');
  jest.restoreAllMocks();
  const c=fixture('claim',256); c.setReceipt({...c.claim,receiptSignature:'not-authenticated',unknownSecret:'strip'});
  expect(await c.runtime.claimUnverified(c.plan,signal())).toEqual({
    receiptId:c.claim.receiptId,digest:c.plan.digest,planId:c.plan.planId,applicationRevision:c.plan.applicationRevision,
    groupId:c.plan.groupId,baseEpoch:c.plan.baseEpoch,exactPublicTls:c.publicTls,expiresAt:c.claim.expiresAt,transportAvailable:false,
  });
  expect(c.requests).toHaveLength(2);expect(c.requests[1].body).not.toHaveProperty('keyPackage');
  expect(c.core.readPublicTls).not.toHaveBeenCalled();expect(c.core.sha256).toHaveBeenCalledTimes(1);
});

test('runtime rejects noncanonical stage scope, wrong actor, plan/revision and old/malformed challenge without signing',async()=>{
  const f=fixture('publish');
  for(const change of [{baseEpoch:'01'},{baseEpoch:'9223372036854775807'},{baseEpoch:'1\n'},
    {groupId:'AA'},{groupId:randomBytes(65).toString('base64url')},{groupId:'A'.repeat(21)+'B'},
    {groupId:'AAAA='},{groupId:'AAAA\n'},{applicationRevision:'9223372036854775808'},
    {applicationRevision:'01'},{planId:'bad'},{publisherRiderId:'other'},{publisherDeviceId:randomUUID()}]){
    const bad={...f.plan,...change};
    // A matching local input and pin still cannot legalize a malformed scope.
    f.replacePin(bad);
    f.setChallenge({...f.challenge,...change});
    await expect(f.runtime.publish(bad,signal())).rejects.toThrow('Private key package is unavailable.');
    expect(f.requests).toHaveLength(0);
  }
  f.replacePin(f.plan);
  for(const change of [{protocol:'rider-comms:private-device-key-package:v1'},{planId:randomUUID()},
    {applicationRevision:'0'},{riderId:'impostor'},{baseEpoch:'0'},{nonce:'bad'},{transportAvailable:true}]){
    f.setChallenge({...f.challenge,...change});
    await expect(f.runtime.publish(f.plan,signal())).rejects.toThrow();
  }
  expect(f.requests).toHaveLength(7);expect(f.proof).not.toHaveBeenCalled();
  expect(validKeyPackagePlan({planId:f.plan.planId,applicationRevision:'0'})).toBe(true);
  expect(validKeyPackagePlan({planId:f.plan.planId,applicationRevision:'9223372036854775807'})).toBe(true);
  expect(validKeyPackagePlan({planId:f.plan.planId,applicationRevision:'9223372036854775808'})).toBe(false);
});

test('actual runtime refuses forged receipts, wrong exact TLS digest and wrong or missing proof',async()=>{
  const publish=fixture('publish');
  for(const change of [{planId:randomUUID()},{applicationRevision:'0'},{digest:randomBytes(32).toString('base64url')},
    {transportAvailable:true},{expiresAt:new Date(Date.now()-100).toISOString()},{reserved:false},{receiptId:randomUUID()}]){
    publish.setReceipt({...publish.reservation,...change});
    await expect(publish.runtime.publish(publish.plan,signal())).rejects.toThrow();
  }
  publish.setNativeError(new Error('fake secret must never be logged'));
  await expect(publish.runtime.publish(publish.plan,signal())).rejects.toThrow('Private key package is unavailable.');
  expect(publish.requests).toHaveLength(15); // seven exact two-step attempts and one refused signer
  jest.restoreAllMocks();
  const claim=fixture('claim');
  for(const change of [{planId:randomUUID()},{applicationRevision:'0'},{groupId:randomBytes(16).toString('base64url')},
    {baseEpoch:'0'},{receiptId:'bad'},{receiptId:null},{claimed:false},{reserved:true},{keyPackage:'ab'},
    {keyPackage:'A'.repeat(Math.ceil(MAX_KEY_PACKAGE_BYTES*4/3)+1)},{keyPackage:randomBytes(257).toString('base64url')}]) {
    claim.setReceipt({...claim.claim,...change});
    await expect(claim.runtime.claimUnverified(claim.plan,signal())).rejects.toThrow();
  }
  expect(claim.requests).toHaveLength(22); // no automatic retries
});

test('changing the independently pinned stage while the native proof or HTTP receipt resolves cannot complete stale work',async()=>{
  const f=fixture('publish');
  f.setAfterBegin(()=>f.replacePin());
  await expect(f.runtime.publish(f.plan,signal())).rejects.toThrow();
  expect(f.proof).not.toHaveBeenCalled();expect(f.requests).toHaveLength(1);
  f.setAfterBegin(()=>{});
  f.setNativeEffect(()=>f.replacePin({...f.plan,applicationRevision:'0'}));
  await expect(f.runtime.publish(f.plan,signal())).rejects.toThrow();
  expect(f.requests).toHaveLength(2); // stale proof never sent
  f.replacePin(plannedScopeFields(f.plan));
  f.setNativeEffect(()=>{});
  const abort=new AbortController();
  f.setAfterComplete(()=>abort.abort());
  await expect(f.runtime.publish(f.plan,abort.signal)).rejects.toThrow();
  expect(f.requests).toHaveLength(4); // dispatched request is not undone, no stale result returned
  f.setSession(null);
  await expect(f.runtime.publish(f.plan,signal())).rejects.toThrow();expect(f.requests).toHaveLength(4);
});

test('malformed public TLS from native core and a lease expiring during receipt hash are denied',async()=>{
  const p=fixture('publish');
  p.core.readPublicTls.mockResolvedValueOnce(new Uint8Array(0));
  await expect(p.runtime.publish(p.plan,signal())).rejects.toThrow();
  p.core.sha256.mockResolvedValueOnce(new Uint8Array(31));
  await expect(p.runtime.publish(p.plan,signal())).rejects.toThrow();
  expect(p.requests).toHaveLength(0);expect(p.proof).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  const c=fixture('claim');
  const now=Date.now(), clock=jest.spyOn(Date,'now').mockReturnValue(now);
  c.core.sha256.mockImplementationOnce(async bytes=>{
    const digest=await sha256PublicKeyPackage(bytes);
    clock.mockReturnValue(Date.parse(c.claim.expiresAt)+1);
    return digest;
  });
  await expect(c.runtime.claimUnverified(c.plan,signal())).rejects.toThrow();
  expect(c.requests).toHaveLength(2);
});
