import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { AuthStore, sessionTokenHash, TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests, withTransaction } from '../src/db.ts';
import { createPrivateDeviceRegistry } from '../src/privateDeviceRegistry.ts';
import { keyPackageTranscript, type KeyPackageAdapters } from '../src/privateDeviceKeyPackages.ts';
import { privateMlsEligibilityDigest } from '../src/privateMlsEligibility.ts';
import { bindStoredGroupEpoch, groupRosterDigest } from '../src/privateDeviceGroupLedger.ts';
import { consumeClaimForCandidate } from '../src/privateMlsClaimReceipt.ts';
import { createApp } from '../src/server.ts';
import { RetentionStore } from '../src/retentionStore.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';

const common={rateLimitStore:{async consume(){return {allowed:true,retryAfterSeconds:1};}},
  socialActivityStore:{async touch(){},async getFriendActivity(){return [];}}};
async function start(app:ReturnType<typeof createApp>){
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const address=app.address();assert(address&&typeof address!=='string');
  return (token:string,path:string,body:unknown)=>fetch('http://127.0.0.1:'+address.port+'/auth/private-devices/key-packages/'+path,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
}
const close=(app:ReturnType<typeof createApp>)=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve()));
const digest=(tls:Buffer)=>createHash('sha256').update(tls).digest('base64url');
test('package reservations remain unavailable without both mandatory authority adapters',async()=>{
  const authStore=new AuthStore(),s=authStore.createTestSession('package-disabled');
  const fail=async()=>{throw Error('must not be called');};
  for(const adapters of [undefined,{bindEpoch:fail},{validatePackage:fail}]){
    const app=createApp({...common,authStore,privateDeviceRegistry:createPrivateDeviceRegistry([s.riderId],adapters as KeyPackageAdapters|undefined)});
    const call=await start(app);
    try{for(const path of ['challenge','complete']){const r=await call(s.token,path,{});assert.equal(r.status,404);assert.equal(r.headers.get('cache-control'),'no-store');}}
    finally{await close(app);}
  }
});

const realValidator=process.env.TEST_OPENMLS_PUBLIC_VALIDATOR;
const realFixture=process.env.TEST_OPENMLS_SYNTHETIC_FIXTURE;
if(Boolean(realValidator)!==Boolean(realFixture)) throw Error('Both test-only OpenMLS executables are required');
test('package protocol HTTP and real Postgres: scope, proof, one-use, expiry, rollback, deletion; '+(realValidator?'actual OpenMLS public validation':'fixture adapters only'), {skip:!process.env.DATABASE_URL},async t=>{
  await ensureMigrated();const pool=getPool(),authStore=new AuthStore();
  const ids=Array.from({length:3},()=>randomUUID()),[publisher,claimant]=ids;
  const devices=ids.map(()=>randomUUID()),sessions=ids.map(id=>authStore.createTestSession(id)),same=authStore.createTestSession(publisher);
  const keys=ids.map(()=>generateKeyPairSync('ed25519')),pubs=keys.map(k=>k.publicKey.export({format:'jwk'}).x!);
  const groupId=randomBytes(32).toString('base64url'),wrongGroup=randomBytes(32).toString('base64url');
  const fixturePackages=new Map<string,{notBefore:number;notAfter:number;publisher:string}>();
  const planId=randomUUID(),groupBytes=Buffer.from(groupId,'base64url');
  const descriptors=ids.map((riderId,i)=>({riderId,deviceId:devices[i],publicKey:pubs[i]}));
  const members=descriptors.slice(0,2);
  const resources:{app?:ReturnType<typeof createApp>}={};
  t.after(async()=>{
    try{
      if(resources.app?.listening)await close(resources.app);
      await pool.query('DELETE FROM rider_blocks WHERE rider_id=ANY($1::text[])',[ids]);
      await pool.query('DELETE FROM friendships WHERE rider_id=ANY($1::text[])',[ids]);
      await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
      // The synthetic group digest is deliberately permanent, even after cleanup.
      await pool.query('DELETE FROM private_key_package_digests WHERE digest=ANY($1::bytea[])',[[...fixturePackages.keys()].map(d=>Buffer.from(d,'base64url'))]);
    }finally{await resetDbForTests();}
  });
  const fixtures=(owner=0)=>{
    if(realFixture){
      // Ephemeral synthetic key only; no production keys or private material
      // appear in arguments, output, files, logs or the reservation store.
      const input={synthetic_fixture:true,rider_id:ids[owner],device_id:devices[owner],
        public_key:[...Buffer.from(pubs[owner],'base64url')],seed:[...Buffer.from(keys[owner].privateKey.export({format:'jwk'}).d!,'base64url')]};
      const generated=spawnSync(realFixture,[],{input:JSON.stringify(input),maxBuffer:65536,timeout:5000});
      assert.equal(generated.status,0);
      const fixture=JSON.parse(generated.stdout.toString()) as {package:number[];verified:{not_before:number;not_after:number}};
      assert.ok(Array.isArray(fixture.package)&&fixture.package.length>0&&fixture.package.every(x=>Number.isInteger(x)&&x>=0&&x<=255));
      assert.ok(fixture.verified&&Number.isSafeInteger(fixture.verified.not_before)&&Number.isSafeInteger(fixture.verified.not_after),'expected synthetic fixture with verified lifetime');
      const tls=Buffer.from(fixture.package);
      fixturePackages.set(digest(tls),{notBefore:fixture.verified.not_before,notAfter:fixture.verified.not_after,publisher:devices[owner]});return tls;
    }
    const tls=randomBytes(40),now=Math.floor(Date.now()/1000);
    fixturePackages.set(digest(tls),{notBefore:now-1,notAfter:now+200,publisher:devices[owner]});return tls;
  };
  // Epoch binding remains an explicit synthetic fixture. In opt-in host tests,
  // validation uses actual OpenMLS. Production constructs neither test adapter.
  let liveEpoch='5',rejectValidator=false,throwValidator=false;
  const adapters:KeyPackageAdapters={
    async bindEpoch(tx,scope,directory){return scope.groupId===groupId&&scope.baseEpoch===liveEpoch?bindStoredGroupEpoch(tx,scope,directory):null;},
    async validatePackage(tls,owner){
      if(throwValidator)throw Error('forced validator rollback');
      if(rejectValidator)return null;
      if(realValidator){
        const metadata=Buffer.from(JSON.stringify({rider_id:owner.riderId,device_id:owner.deviceId,
          public_key:[...Buffer.from(owner.publicKey,'base64url')],active:true}));
        const header=Buffer.alloc(4);header.writeUInt32BE(metadata.length);
        const verified=spawnSync(realValidator,[],{input:Buffer.concat([header,metadata,tls]),maxBuffer:65536,timeout:5000});
        if(verified.status!==0)return null;
        const result=JSON.parse(verified.stdout.toString()) as {not_before:number;not_after:number};
        return {notBefore:result.not_before,notAfter:result.not_after};
      }
      const value=fixturePackages.get(digest(tls));
      return value&&value.publisher===owner.deviceId&&owner.publicKey===pubs[0]?value:null;
    },
  };
  for(const [i,id] of ids.entries()){
    await pool.query('INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,$2,now(),$3,now())',[id,'test',TERMS_VERSION]);
    await pool.query('INSERT INTO private_device_identities(id,rider_id,public_key) VALUES($1,$2,$3)',[devices[i],id,Buffer.from(pubs[i],'base64url')]);
  }
  for(const s of [...sessions,same])await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(s.token),s.riderId]);
  await pool.query('INSERT INTO friendships VALUES($1,$2,0),($2,$1,0)',[publisher,claimant]);
  // Explicit pre-existing epoch fixture only; real stored binding is used.
  const sorted=[publisher,claimant].sort();
  await pool.query('INSERT INTO private_mls_group_ids(digest) VALUES($1)',[createHash('sha256').update(groupBytes).digest()]);
  await pool.query(`INSERT INTO private_mls_groups(group_id,scope_key,friend_low,friend_high,creator_device_id,epoch,application_revision,epoch_application_revision,roster_digest,roster_count)
    VALUES($1,$2,$3,$4,$5,5,0,0,$6,1)`,[groupBytes,'friend:'+sorted.join(':'),sorted[0],sorted[1],devices[1],groupRosterDigest([descriptors[1]])]);
  await pool.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',[groupBytes,devices[1],Buffer.from(pubs[1],'base64url')]);
  await pool.query(`INSERT INTO private_mls_epoch_plans(id,group_id,base_epoch,application_revision,operation,sponsor_device_id,sponsor_session_hash,target_device_id,next_digest,next_count,eligible_digest,eligibility_generation_digest,expires_at)
    VALUES($1,$2,5,0,'add',$3,$4,$5,$6,2,$6,$7,now()+interval '10 minutes')`,[planId,groupBytes,devices[1],sessionTokenHash(sessions[1].token),devices[0],groupRosterDigest(members),await privateMlsEligibilityDigest(pool,members)]);
  for(const m of members)await pool.query('INSERT INTO private_mls_plan_members(plan_id,device_id,public_key) VALUES($1,$2,$3)',[planId,m.deviceId,Buffer.from(m.publicKey,'base64url')]);
  let tls=fixtures();
  const registry=createPrivateDeviceRegistry(ids,adapters);resources.app=createApp({...common,authStore,privateDeviceRegistry:registry});const call=await start(resources.app);
  const scope=(operation:'publish'|'claim'='publish',p=tls)=>({operation,kind:'friend' as const,contextId:publisher,groupId,baseEpoch:'5',
    publisherRiderId:publisher,publisherDeviceId:devices[0],claimantRiderId:claimant,claimantDeviceId:devices[1],digest:digest(p)});
  async function begin(operation:'publish'|'claim'='publish',p=tls){
    const s=scope(operation,p),x=sessions[operation==='publish'?0:1];
    const r=await call(x.token,'challenge',s);assert.equal(r.status,200);
    return await r.json() as {challengeId:string;nonce:string;planId:string;applicationRevision:string};
  }
  function proof(ch:{challengeId:string;nonce:string;planId:string;applicationRevision:string},operation:'publish'|'claim'='publish',p=tls,signer=operation==='publish'?0:1){
    const s=scope(operation,p);
    return {...s,challengeId:ch.challengeId,planId:ch.planId,applicationRevision:ch.applicationRevision,signature:sign(null,keyPackageTranscript(s,operation==='publish'?publisher:claimant,ch.challengeId,ch.nonce,ch.planId,ch.applicationRevision),keys[signer].privateKey).toString('base64url'),...(operation==='publish'?{keyPackage:p.toString('base64url')}:{})};
  }
  const publish=async(p=tls)=>call(sessions[0].token,'complete',proof(await begin('publish',p),'publish',p));
  const claim=async(p=tls)=>call(sessions[1].token,'complete',proof(await begin('claim',p),'claim',p));
  {
    const pToken=sessions[0].token,cToken=sessions[1].token;
    for(const bad of [{...scope(),groupId:wrongGroup},{...scope(),baseEpoch:'4'},{...scope(),baseEpoch:'05'},
      {...scope(),baseEpoch:'9223372036854775807'},{...scope(),contextId:claimant},{...scope(),plaintext:'forbidden'},
      {...scope(),publisherDeviceId:devices[2]}])assert.equal((await call(pToken,'challenge',bad)).status,403);
    assert.equal((await call(sessions[2].token,'challenge',scope())).status,403);
    let ch=await begin(),p=proof(ch);
    assert.equal((await call(same.token,'complete',p)).status,403);
    assert.equal((await call(cToken,'complete',p)).status,403);
    assert.equal((await call(pToken,'complete',{...p,planId:randomUUID()})).status,403);
    assert.equal((await call(pToken,'complete',{...p,applicationRevision:'1'})).status,403);
    assert.equal((await call(pToken,'complete',{...p,signature:proof(ch,'publish',tls,1).signature})).status,403);
    assert.equal((await call(pToken,'complete',p)).status,403);
    ch=await begin();p=proof(ch);assert.equal((await call(pToken,'complete',{...p,keyPackage:randomBytes(40).toString('base64url')})).status,403);
    const foreignPackage=fixtures(1);
    assert.equal((await publish(foreignPackage)).status,403); // valid package but wrong registered credential
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_digests WHERE digest=$1',[Buffer.from(digest(foreignPackage),'base64url')])).rowCount,0);
    const trailing=Buffer.concat([tls,Buffer.from([0])]);
    assert.equal((await publish(trailing)).status,403); // signed envelope hash correct, malformed raw TLS
    const reservation=await publish();assert.equal(reservation.status,200);
    assert.deepEqual(Object.keys(await reservation.json()).sort(),['applicationRevision','digest','expiresAt','planId','reserved','transportAvailable']);
    assert.equal((await publish()).status,403);
    ch=await begin('claim');p=proof(ch,'claim');liveEpoch='6';
    assert.equal((await call(cToken,'complete',p)).status,403);liveEpoch='5';

    // Concurrent contenders for one challenge/package cannot both commit.
    ch=await begin('claim');p=proof(ch,'claim');
    throwValidator=true;assert.equal((await call(cToken,'complete',p)).status,503);throwValidator=false;
    const replies=await Promise.all([call(cToken,'complete',p),call(cToken,'complete',p)]);
    assert.equal(replies.filter(r=>r.status===200).length,1);
    assert.ok(replies.every(r=>[200,403,503].includes(r.status)));
    const result=await replies.find(r=>r.status===200)!.json() as Record<string,unknown>;
    assert.equal(result.keyPackage,tls.toString('base64url'));assert.equal(result.transportAvailable,false);
    assert.equal(result.planId,planId);assert.equal(result.applicationRevision,'0');assert.equal(result.groupId,groupId);assert.equal(result.baseEpoch,'5');
    assert.equal((await pool.query('SELECT 1 FROM private_mls_claim_receipts WHERE id=$1 AND digest=$2 AND plan_id=$3 AND consumed_at IS NULL',[result.receiptId,Buffer.from(digest(tls),'base64url'),planId])).rowCount,1);
    const consumeParams={receiptId:result.receiptId as string,candidateId:randomUUID(),planId,applicationRevision:'0',scope:scope('claim'),members,claimantBearer:cToken};
    const consume=(params=consumeParams)=>withTransaction(tx=>consumeClaimForCandidate(tx,params),'BEGIN ISOLATION LEVEL SERIALIZABLE');
    for(const bad of [{...consumeParams,receiptId:randomUUID()},{...consumeParams,planId:randomUUID()},{...consumeParams,applicationRevision:'1'},
      {...consumeParams,claimantBearer:pToken},{...consumeParams,scope:{...consumeParams.scope,digest:digest(randomBytes(20))}}])assert.equal(await consume(bad),null);
    await assert.rejects(withTransaction(async tx=>{assert.ok(await consumeClaimForCandidate(tx,consumeParams));throw Error('fixture rollback');},'BEGIN ISOLATION LEVEL SERIALIZABLE'));
    const contenders=await Promise.allSettled([consume(),consume({...consumeParams,candidateId:randomUUID()})]);
    assert.equal(contenders.filter(x=>x.status==='fulfilled'&&x.value!==null).length,1);
    assert.equal(await consume(),null);
    assert.equal((await pool.query('SELECT 1 FROM private_mls_claim_receipts WHERE id=$1 AND consumed_at IS NOT NULL',[result.receiptId])).rowCount,1);
    assert.equal((await claim()).status,403);assert.equal((await publish()).status,403);
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_reservations WHERE digest=$1',[Buffer.from(digest(tls),'base64url')])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_digests WHERE digest=$1',[Buffer.from(digest(tls),'base64url')])).rowCount,1);

    tls=fixtures();assert.equal((await publish()).status,200);
    const expiringReceipt=await claim();assert.equal(expiringReceipt.status,200);
    const {receiptId:expiredId}=await expiringReceipt.json() as {receiptId:string};
    const expiringParams={...consumeParams,receiptId:expiredId,candidateId:randomUUID(),scope:scope('claim')};
    await pool.query("UPDATE private_mls_claim_receipts SET expires_at=now()-interval '1 second' WHERE id=$1",[expiredId]);
    assert.equal(await consume(expiringParams),null);
    assert.equal((await new RetentionStore().sweep()).privateMlsClaimReceipts,1);
    tls=fixtures();rejectValidator=true;assert.equal((await publish()).status,403);rejectValidator=false;
    ch=await begin();p=proof(ch);throwValidator=true;assert.equal((await call(pToken,'complete',p)).status,503);throwValidator=false;
    assert.equal((await call(pToken,'complete',p)).status,200); // transaction rollback preserves proof
    await pool.query("UPDATE account_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[sessionTokenHash(pToken)]);
    assert.equal((await claim()).status,403);
    await pool.query("UPDATE account_sessions SET expires_at=now()+interval '10 minutes' WHERE token_hash=$1",[sessionTokenHash(pToken)]);
    await pool.query("UPDATE private_key_package_reservations SET expires_at=now()-interval '1 second' WHERE digest=$1",[Buffer.from(digest(tls),'base64url')]);
    assert.equal((await claim()).status,403);
    assert.equal((await new RetentionStore().sweep()).privateKeyPackageReservations,1);
    tls=fixtures();ch=await begin();p=proof(ch);
    await pool.query("UPDATE private_key_package_challenges SET expires_at=now()-interval '1 second' WHERE rider_id=$1",[publisher]);
    assert.equal((await call(pToken,'complete',p)).status,403);
    assert.equal((await new RetentionStore().sweep()).privateKeyPackageChallenges,1);
    assert.equal((await publish()).status,200);
    ch=await begin('claim');p=proof(ch,'claim');
    await pool.query('UPDATE users SET terms_accepted_at=NULL WHERE id=$1',[publisher]);
    assert.equal((await call(cToken,'complete',p)).status,403);
    await pool.query('UPDATE users SET terms_accepted_at=now() WHERE id=$1',[publisher]);
    assert.equal((await call(cToken,'complete',p)).status,403); // restored eligibility cannot revive old plan
    assert.equal(await registry.revoke(claimant,cToken,devices[1]),true);
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_reservations WHERE claimant_device_id=$1',[devices[1]])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM private_mls_claim_receipts WHERE claimant_device_id=$1',[devices[1]])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_digests WHERE digest=$1',[Buffer.from(digest(tls),'base64url')])).rowCount,1);
    await new AccountDeletionStore().deleteRider(publisher);
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_challenges WHERE rider_id=$1',[publisher])).rowCount,0);
    await pool.query("UPDATE private_key_package_digests SET forget_at=now()-interval '1 second' WHERE digest=ANY($1::bytea[])",[[...fixturePackages.keys()].map(d=>Buffer.from(d,'base64url'))]);
    assert.ok((await new RetentionStore().sweep()).privateKeyPackageDigests>=3);
  }
});
