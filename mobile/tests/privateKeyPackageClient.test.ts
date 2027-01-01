import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { test } from 'node:test';
import { RiderCommsClient } from '../src/api/client.ts';
import { createPrivateKeyPackageClient, type KeyPackageSession } from '../src/auth/privateKeyPackageClient.ts';
import { decodePublicBytes, encodePublicBytes, keyPackageSigningFields, scopeFields, validKeyPackagePlan, MAX_KEY_PACKAGE_BYTES, PRIVATE_KEY_PACKAGE_PROTOCOL,
  type KeyPackageScope, type PlannedKeyPackageScope, type KeyPackageChallenge } from '../src/auth/privateKeyPackageContract.ts';
import type { NativeKeyPackageSigner } from '../src/auth/nativePrivateDevice.ts';

const publicTls=randomBytes(192), digest=createHash('sha256').update(publicTls).digest('base64url');
const publisherRiderId='publisher', claimantRiderId='claimant', publisherDeviceId=randomUUID(), claimantDeviceId=randomUUID();
const publisher=generateKeyPairSync('ed25519'), claimant=generateKeyPairSync('ed25519');
const pubKey=publisher.publicKey.export({format:'jwk'}).x!, claimKey=claimant.publicKey.export({format:'jwk'}).x!;
const planId=randomUUID(), applicationRevision='9223372036854775807', receiptId=randomUUID();
const scope:PlannedKeyPackageScope={operation:'publish',kind:'friend',contextId:publisherRiderId,groupId:randomBytes(32).toString('base64url'),
  baseEpoch:'9223372036854775806',publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,digest,planId,applicationRevision};
const challengeId=randomUUID(),nonce=randomBytes(32).toString('base64url'),expiresAt=new Date(Date.now()+300_000).toISOString();
const signal=()=>new AbortController().signal;
function fixture(operation:KeyPackageScope['operation']='publish') {
  const target={...scope,operation};
  const riderId=operation==='publish'?publisherRiderId:claimantRiderId;
  const deviceId=operation==='publish'?publisherDeviceId:claimantDeviceId;
  const publicKey=operation==='publish'?pubKey:claimKey;
  const keys=operation==='publish'?publisher:claimant;
  const goodChallenge:KeyPackageChallenge={...target,protocol:PRIVATE_KEY_PACKAGE_PROTOCOL,riderId,challengeId,nonce,transportAvailable:false};
  const goodReply=operation==='publish'?{reserved:true,digest,planId,applicationRevision,expiresAt,transportAvailable:false}:
    {claimed:true,digest,planId,applicationRevision,receiptId,groupId:target.groupId,baseEpoch:target.baseEpoch,keyPackage:publicTls.toString('base64url'),expiresAt,transportAvailable:false};
  const bytes=Buffer.from(JSON.stringify([PRIVATE_KEY_PACKAGE_PROTOCOL,operation,riderId,target.kind,target.contextId,target.groupId,
    target.baseEpoch,publisherRiderId,publisherDeviceId,claimantRiderId,claimantDeviceId,digest,planId,applicationRevision,challengeId,nonce]));
  let challenge:unknown=goodChallenge, reply:unknown=goodReply, proofDelta:Record<string,unknown>={};
  const effects=Array.from({length:5},()=>()=>{});
  let tls:Uint8Array|null=publicTls, hash:Uint8Array|null=null;
  let available=true,signCalls=0,readCalls=0,hashCalls=0;
  const requests:Array<{url:string;body:Record<string,unknown>}>= [];
  const client=new RiderCommsClient('https://synthetic.invalid',(async(url:string,init?:RequestInit)=>{
    const body=JSON.parse(String(init?.body)); requests.push({url,body});
    assert.equal(init?.redirect,'error'); assert.equal(init?.cache,'no-store'); assert.equal(init?.credentials,'omit');
    assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer synthetic-token');
    if(url.endsWith('/challenge')){effects[2]();return Response.json(challenge);}
    assert.ok(verify(null,bytes,keys.publicKey,Buffer.from(body.signature,'base64url')));
    effects[4]();return Response.json(reply);
  }) as typeof fetch,'synthetic-token');
  let current:KeyPackageSession|null={riderId,deviceId,publicKey,client,generation:{},stagedPlan:{...target}};
  const native:NativeKeyPackageSigner={keyPackagesAvailable:()=>available,async signKeyPackageChallenge(a,c,key,expectedPlan){
    ++signCalls;assert.equal(a,riderId);assert.equal(key,publicKey);assert.deepEqual(c,goodChallenge);assert.deepEqual(expectedPlan,target);
    const fields=keyPackageSigningFields(c);
    const signed=Buffer.from(JSON.stringify([c.protocol,fields[0],a,...fields.slice(1)]));
    assert.deepEqual(signed,bytes); effects[3]();
    return {publicKey,signature:sign(null,signed,keys.privateKey).toString('base64url'),...proofDelta};
  }};
  const core={async readPublicTls(){
    ++readCalls;effects[0]();return tls;
  },async sha256(value:Uint8Array){
    ++hashCalls;effects[1]();return hash??createHash('sha256').update(value).digest();
  }};
  const adapter=createPrivateKeyPackageClient(()=>current,native,core);
  return {adapter,target,goodChallenge,goodReply,requests,client,core,native,counts:()=>({signCalls,readCalls,hashCalls}),
    setChallenge:(v:unknown)=>{challenge=v;},setReply:(v:unknown)=>{reply=v;},setProof:(v:Record<string,unknown>)=>{proofDelta=v;},
    setTls:(v:Uint8Array|null)=>{tls=v;},setHash:(v:Uint8Array)=>{hash=v;},setAvailable:(v:boolean)=>{available=v;},
    setScope:(v:KeyPackageSession|null)=>{current=v;},
    effect:(stage:number,fn:()=>void)=>{effects[stage]=fn;},
    change:(reason:string)=>{ if(!current)throw Error(); switch(reason) {
      case 'rider':current={...current,riderId:'other'};break;
      case 'device':current={...current,deviceId:randomUUID()};break;
      case 'key':current={...current,publicKey:claimKey===publicKey?pubKey:claimKey};break;
      case 'plan':current={...current,stagedPlan:{...current.stagedPlan,planId:randomUUID()}};break;
      case 'revision':current={...current,stagedPlan:{...current.stagedPlan,applicationRevision:'1'}};break;
      case 'pin-replaced':current={...current,stagedPlan:{...current.stagedPlan}};break;
      case 'client':current={...current,client:new RiderCommsClient('https://other.invalid')};break;
      default:current={...current,generation:{},stagedPlan:{...target}};break;
    }},
  };
}
test('canonical bounded base64url codec matches Node exact bytes including boundaries',()=>{
  for (const n of [1,2,3,16,32,64,MAX_KEY_PACKAGE_BYTES]){
    const bytes=randomBytes(n),encoded=encodePublicBytes(bytes);
    assert.equal(encoded,bytes.toString('base64url'));
    assert.deepEqual(Buffer.from(decodePublicBytes(encoded,1,MAX_KEY_PACKAGE_BYTES)!),bytes);
  }
  for(const invalid of [null,'','a','ab','aa=','+_','aa\n','a'.repeat(MAX_KEY_PACKAGE_BYTES*2)])assert.equal(decodePublicBytes(invalid,1,MAX_KEY_PACKAGE_BYTES),null);
  assert.equal(decodePublicBytes('AA',2,64),null);
  assert.equal(decodePublicBytes('AAA',1,1),null);
});
test('publish and claim bind exact actor/transcript/digest; no extra fields, no public bytes in claim request',async()=>{
  const f=fixture();f.setChallenge({...f.goodChallenge,privateKey:'must not forward'});f.setReply({...f.goodReply,epoch:'must not forward'});
  const result=await f.adapter.publish({...f.target},signal());
  assert.deepEqual(result,f.goodReply);
  assert.equal(f.requests.length,2);assert.deepEqual(f.requests[0].body,scopeFields(f.target));
  assert.equal(f.requests[1].body.keyPackage,publicTls.toString('base64url'));
  assert.equal(f.requests[1].body.challengeId,challengeId);
  assert.deepEqual(Object.keys(f.requests[1].body).sort(),[...Object.keys(scope),'challengeId','signature','keyPackage'].sort());
  assert.deepEqual(f.counts(),{signCalls:1,readCalls:1,hashCalls:1});
  const c=fixture('claim');
  const claim=await c.adapter.claimUnverified(c.target,signal());
  assert.deepEqual(claim,{digest,receiptId,planId,applicationRevision,groupId:scope.groupId,baseEpoch:scope.baseEpoch,exactPublicTls:new Uint8Array(publicTls),expiresAt,transportAvailable:false});
  assert.deepEqual(c.requests[0].body,scopeFields(c.target));
  assert.deepEqual(Object.keys(c.requests[1].body).sort(),[...Object.keys(scope),'challengeId','signature'].sort());
  assert.deepEqual(c.counts(),{signCalls:1,readCalls:0,hashCalls:1});
});
test('missing native/core, wrong actors, invalid epoch/digest/group/scope and wrong public bytes fail before fetch',async()=>{
  const f=fixture();f.setAvailable(false);await assert.rejects(f.adapter.publish(scope,signal()));f.setAvailable(true);
  const noCore=createPrivateKeyPackageClient(()=>({riderId:publisherRiderId,deviceId:publisherDeviceId,publicKey:pubKey,client:f.client,generation:{},stagedPlan:scope}),f.native,null);
  await assert.rejects(noCore.publish(scope,signal()));
  for(const patch of [{baseEpoch:'9223372036854775807'},{baseEpoch:'01'},{baseEpoch:'-1'},{baseEpoch:'1\n'},
    {baseEpoch:'10000000000000000000'},{groupId:'AA'},{groupId:randomBytes(65).toString('base64url')},{digest:'a'.repeat(43)},
    {publisherRiderId:'wrong'},{publisherDeviceId:randomUUID()},{contextId:'wrong'},{claimantRiderId:publisherRiderId},
    {claimantDeviceId:publisherDeviceId},{operation:'claim'},{planId:'bad'},{planId:randomUUID()},{applicationRevision:'9223372036854775808'},{applicationRevision:'0'},{applicationRevision:'01'}]){
    await assert.rejects(f.adapter.publish({...scope,...patch} as PlannedKeyPackageScope,signal()));
  }
  for(const value of [null,new Uint8Array(0),new Uint8Array(MAX_KEY_PACKAGE_BYTES+1),randomBytes(12)]){
    f.setTls(value);await assert.rejects(f.adapter.publish(scope,signal()));
  }
  f.setTls(publicTls);f.setHash(new Uint8Array(31));await assert.rejects(f.adapter.publish(scope,signal()));
  const abort=new AbortController();abort.abort();
  await assert.rejects(f.adapter.publish(scope,abort.signal));f.setScope(null);await assert.rejects(f.adapter.publish(scope,signal()));
  assert.equal(f.requests.length,0);assert.equal(f.counts().signCalls,0);
});
test('challenge/proof/receipt/claimed TLS mismatches fail closed with no automatic retries',async()=>{
  for(const change of [{protocol:'wrong'},{protocol:'rider-comms:private-device-key-package:v1'},{planId:randomUUID()},{applicationRevision:'0'},{applicationRevision:'9223372036854775808'},{riderId:'wrong'},{baseEpoch:'1'},{nonce:'a'.repeat(43)},{challengeId:'wrong'},
    {digest:pubKey},{transportAvailable:true},{claimantRiderId:'other'}]){
    const f=fixture();f.setChallenge({...f.goodChallenge,...change});await assert.rejects(f.adapter.publish(scope,signal()));
    assert.equal(f.requests.length,1);assert.equal(f.counts().signCalls,0);
  }
  for(const change of [{publicKey:claimKey},{signature:'bad'}]){
    const f=fixture();f.setProof(change);await assert.rejects(f.adapter.publish(scope,signal()));assert.equal(f.requests.length,1);
  }
  for(const change of [{transportAvailable:true},{planId:randomUUID()},{applicationRevision:'1'},{receiptId:randomUUID()},{digest:pubKey},{expiresAt:'bad'},{expiresAt:new Date(Date.now()-1).toISOString()},{expiresAt:new Date(Date.now()+721_000).toISOString()},{claimed:true},{keyPackage:'AA'},{reserved:false}]){
    const f=fixture();f.setReply({...f.goodReply,...change});await assert.rejects(f.adapter.publish(scope,signal()));assert.equal(f.requests.length,2);
  }
  for(const change of [{claimed:false},{reserved:true},{receiptId:'bad'},{receiptId:null},{planId:randomUUID()},{applicationRevision:'0'},{groupId:pubKey},{baseEpoch:'0'},{keyPackage:'AA'},{keyPackage:'ab'},{keyPackage:'a'.repeat(23000)}]){
    const f=fixture('claim');f.setReply({...f.goodReply,...change});await assert.rejects(f.adapter.claimUnverified(f.target,signal()));assert.equal(f.requests.length,2);
  }
});
test('stale scope/abort fenced across five awaits, no second concurrent call or implicit replay',async()=>{
  for(let stage=0;stage<5;stage++){
    for(const reason of ['rider','device','key','client','generation','plan','revision','pin-replaced','abort']){
      const f=fixture(),abort=new AbortController();
      f.effect(stage,()=>reason==='abort'?abort.abort():f.change(reason));
      await assert.rejects(f.adapter.publish(scope,abort.signal));
      assert.equal(f.requests.length,stage<=1?0:stage<=3?1:2);
    }
  }
  const c=fixture('claim');c.effect(1,()=>c.change('generation'));
  await assert.rejects(c.adapter.claimUnverified(c.target,signal()));assert.equal(c.requests.length,2);
  const f=fixture();const pending=f.adapter.publish(scope,signal());
  await assert.rejects(f.adapter.publish(scope,signal()));await pending;assert.equal(f.requests.length,2);
});

test('cannot derive trusted plan from the challenge, refuses valid-looking but unpinned scope',async()=>{
  const f=fixture();
  const unpinned={...scope,planId:randomUUID()};
  f.setChallenge({...f.goodChallenge,planId:unpinned.planId});
  await assert.rejects(f.adapter.publish(unpinned,signal()));
  assert.equal(f.requests.length,0);
  const otherScope={...scope,groupId:randomBytes(32).toString('base64url')};
  f.setChallenge({...f.goodChallenge,groupId:otherScope.groupId});
  await assert.rejects(f.adapter.publish(otherScope,signal()));
  assert.equal(f.requests.length,0);
  f.setScope({riderId:publisherRiderId,deviceId:publisherDeviceId,publicKey:pubKey,client:f.client,generation:{},stagedPlan:unpinned});
  await assert.rejects(f.adapter.publish(scope,signal())); assert.equal(f.requests.length,0);
});

test('v2 application revision is canonical including zero and signed i64 maximum',()=>{
  for(const revision of ['0','1','9','9223372036854775807']){
    assert.equal(validKeyPackagePlan({planId,applicationRevision:revision}),true);
  }
  for(const revision of ['-1','+1','01','1.0','1e1','1\n','9223372036854775808','9999999999999999999','10000000000000000000','']){
    assert.equal(validKeyPackagePlan({planId,applicationRevision:revision}),false);
  }
  assert.equal(validKeyPackagePlan({planId:'bad',applicationRevision:'1'}),false);
});
