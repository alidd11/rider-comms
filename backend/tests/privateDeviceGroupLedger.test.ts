import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { AuthStore, sessionTokenHash, TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { createPrivateDeviceRegistry } from '../src/privateDeviceRegistry.ts';
import { bindStoredGroupEpoch, groupLedgerTranscript, groupRosterDigest } from '../src/privateDeviceGroupLedger.ts';
import { keyPackageTranscript } from '../src/privateDeviceKeyPackages.ts';
import { createApp } from '../src/server.ts';
import { RetentionStore } from '../src/retentionStore.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';

const common={rateLimitStore:{async consume(){return {allowed:true,retryAfterSeconds:1};}},socialActivityStore:{async touch(){},async getFriendActivity(){return [];}}};
async function start(app:ReturnType<typeof createApp>){
  app.listen(0,'127.0.0.1');await once(app,'listening');const address=app.address();assert(address&&typeof address!=='string');
  return (token:string,path:string,body:unknown)=>fetch('http://127.0.0.1:'+address.port+'/auth/private-devices/'+path,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
}
const close=(app:ReturnType<typeof createApp>)=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve()));
type Request=Parameters<typeof groupLedgerTranscript>[1];
type Challenge={scopeKey:string;baseDigest:string;nextDigest:string;eligibleDigest:string;applicationRevision:string;challengeId:string;nonce:string};
test('ledger routes are unavailable without explicit pilot construction',async()=>{
  const authStore=new AuthStore(),s=authStore.createTestSession('ledger-default-off');
  const app=createApp({...common,authStore,privateDeviceRegistry:createPrivateDeviceRegistry([s.riderId])});
  const call=await start(app);
  try{for(const path of ['challenge','complete']){const r=await call(s.token,'group-ledger/'+path,{});assert.equal(r.status,404);assert.equal(r.headers.get('cache-control'),'no-store');}}
  finally{await close(app);}
});
test('real Postgres HTTP group ledger: signed scope, one live epoch, plan, rollback, package binding and deletion', {skip:!process.env.DATABASE_URL},async()=>{
  await ensureMigrated();const pool=getPool(),authStore=new AuthStore();
  const ids=Array.from({length:4},()=>randomUUID()),[a,b,c,d]=ids;
  const devices=ids.map(()=>randomUUID()),sessions=ids.map(id=>authStore.createTestSession(id)),same=authStore.createTestSession(a);
  const keys=ids.map(()=>generateKeyPairSync('ed25519')),pubs=keys.map(k=>k.publicKey.export({format:'jwk'}).x!);
  const desc=(i:number)=>({riderId:ids[i],deviceId:devices[i],publicKey:pubs[i]});
  const groupId=randomBytes(32).toString('base64url'),otherGroup=randomBytes(32).toString('base64url'),rideGroup=randomBytes(32).toString('base64url'),ride=randomUUID();
  const tls=randomBytes(40),digest=createHash('sha256').update(tls).digest('base64url');
  const now=Math.floor(Date.now()/1000);
  // Explicit package validation fixture only: actual OpenMLS parser covered
  // by 0122 host integration. Epoch binding is the real 0123 stored adapter.
  const registry=createPrivateDeviceRegistry(ids,{bindEpoch:bindStoredGroupEpoch,async validatePackage(raw,owner){
    return raw.equals(tls)&&owner.deviceId===devices[1]?{notBefore:now-1,notAfter:now+300}:null;
  }},true);
  const app=createApp({...common,authStore,privateDeviceRegistry:registry}),call=await start(app);
  for(const [i,id] of ids.entries()){
    await pool.query('INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,$2,now(),$3,now())',[id,'test',TERMS_VERSION]);
    await pool.query('INSERT INTO private_device_identities(id,rider_id,public_key) VALUES($1,$2,$3)',[devices[i],id,Buffer.from(pubs[i],'base64url')]);
  }
  for(const s of [...sessions,same])await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(s.token),s.riderId]);
  await pool.query('INSERT INTO friendships VALUES($1,$2,0),($2,$1,0),($1,$3,0),($3,$1,0)',[a,b,c]);
  await pool.query('INSERT INTO rides(id,created_by,created_at) VALUES($1,$2,$3)',[ride,a,Date.now()]);
  await pool.query('INSERT INTO ride_members(ride_id,rider_id) VALUES($1,$2),($1,$3),($1,$4)',[ride,a,b,c]);
  const request=(operation:Request['operation']='init',i=0,group=groupId,targetId=i===0?b:a,targetDeviceId:string|null=null,baseEpoch='0',kind:Request['kind']='friend'):Request=>
    ({operation,kind,targetId,deviceId:devices[i],groupId:group,baseEpoch,targetDeviceId});
  async function begin(req:Request,i=0,token=sessions[i].token){
    const response=await call(token,'group-ledger/challenge',req);assert.equal(response.status,200);
    return await response.json() as Challenge;
  }
  function proof(req:Request,ch:Challenge,i=0,signer=i){
    return {...req,challengeId:ch.challengeId,signature:sign(null,groupLedgerTranscript(ids[i],req,ch.scopeKey,ch.baseDigest,ch.nextDigest,ch.eligibleDigest,ch.applicationRevision,ch.challengeId,ch.nonce),keys[signer].privateKey).toString('base64url')};
  }
  const complete=(req:Request,ch:Challenge,i=0,token=sessions[i].token)=>call(token,'group-ledger/complete',proof(req,ch,i));
  const stage=async(req:Request,i=0)=>complete(req,await begin(req,i),i);
  const pkgScope=(operation:'publish'|'claim')=>({operation,kind:'friend' as const,contextId:b,groupId,baseEpoch:'0',publisherRiderId:b,publisherDeviceId:devices[1],claimantRiderId:a,claimantDeviceId:devices[0],digest});
  async function pkgBegin(operation:'publish'|'claim'){
    const i=operation==='publish'?1:0;
    const r=await call(sessions[i].token,'key-packages/challenge',pkgScope(operation));assert.equal(r.status,200);return await r.json() as {challengeId:string;nonce:string;planId:string;applicationRevision:string};
  }
  function pkgProof(operation:'publish'|'claim',ch:{challengeId:string;nonce:string;planId:string;applicationRevision:string}){
    const i=operation==='publish'?1:0,s=pkgScope(operation);
    return {...s,challengeId:ch.challengeId,planId:ch.planId,applicationRevision:ch.applicationRevision,signature:sign(null,keyPackageTranscript(s,ids[i],ch.challengeId,ch.nonce,ch.planId,ch.applicationRevision),keys[i].privateKey).toString('base64url'),
      ...(operation==='publish'?{keyPackage:tls.toString('base64url')}:{})};
  }
  const groupBytes=Buffer.from(groupId,'base64url'),rideBytes=Buffer.from(rideGroup,'base64url');
  const expirePlan=(group=groupBytes)=>pool.query("UPDATE private_mls_epoch_plans SET expires_at=now()-interval '1 second' WHERE group_id=$1",[group]);
  try{
    const token=sessions[0].token,init=request();
    assert.equal((await call(token,'key-packages/challenge',pkgScope('claim'))).status,403);
    for(const req of [{...init,baseEpoch:'1'},{...init,groupId:'invalid'}, {...init,targetId:a},{...init,targetDeviceId:devices[1]},
      {...init,members:[desc(0),desc(1)]},{...init,deviceId:devices[2]}])assert.equal((await call(token,'group-ledger/challenge',req)).status,403);
    let ch=await begin(init);
    assert.equal(ch.scopeKey,'friend:'+ids.slice(0,2).sort().join(':'));
    assert.equal(ch.baseDigest,groupRosterDigest([]).toString('base64url'));
    assert.equal(ch.nextDigest,groupRosterDigest([desc(0)]).toString('base64url'));
    assert.equal((await complete(init,ch,0,same.token)).status,403);
    assert.equal((await call(token,'group-ledger/complete',proof(init,ch,0,1))).status,403);
    assert.equal((await complete(init,ch)).status,403);
    ch=await begin(init);
    await pool.query("UPDATE private_mls_group_challenges SET expires_at=now()-interval '1 second' WHERE rider_id=$1",[a]);
    assert.equal((await complete(init,ch)).status,403);
    assert.equal((await new RetentionStore().sweep()).privateMlsGroupChallenges,1);
    ch=await begin(init);
    // Current directory changes after challenge; no initialization on stale proof.
    await pool.query('UPDATE private_device_identities SET public_key=$1 WHERE id=$2',[randomBytes(32),devices[1]]);
    assert.equal((await complete(init,ch)).status,403);
    await pool.query('UPDATE private_device_identities SET public_key=$1 WHERE id=$2',[Buffer.from(pubs[1],'base64url'),devices[1]]);
    ch=await begin(init);
    const results=await Promise.all([complete(init,ch),complete(init,ch)]);
    assert.equal(results.filter(r=>r.status===200).length,1);
    assert.deepEqual(await results.find(r=>r.status===200)!.json(),{initialized:true,groupId,liveEpoch:'0',applicationRevision:'0',members:[desc(0)],transportAvailable:false});
    assert.equal((await call(token,'group-ledger/challenge',init)).status,403);
    assert.equal((await call(sessions[1].token,'group-ledger/challenge',request('init',1,otherGroup))).status,403);
    assert.equal((await call(token,'key-packages/challenge',pkgScope('claim'))).status,403);
    const add=request('add',0,groupId,b,devices[1]);
    assert.equal((await call(sessions[1].token,'group-ledger/challenge',request('rekey',1,groupId,a))).status,403);
    assert.equal((await call(token,'group-ledger/challenge',{...add,baseEpoch:'1'})).status,403);
    assert.equal((await call(token,'group-ledger/challenge',{...add,targetDeviceId:devices[2]})).status,403);
    const staged=await stage(add);assert.equal(staged.status,200);
    const plan=await staged.json() as {staged:boolean;liveEpoch:string;nextEpoch:string;members:unknown[];transportAvailable:boolean;planId:string};
    assert.equal(plan.staged,true);assert.equal(plan.liveEpoch,'0');assert.equal(plan.nextEpoch,'1');assert.equal(plan.transportAvailable,false);
    assert.deepEqual([...plan.members].sort((x,y)=>JSON.stringify(x).localeCompare(JSON.stringify(y))),[desc(0),desc(1)].sort((x,y)=>JSON.stringify(x).localeCompare(JSON.stringify(y))));
    assert.equal((await pool.query('SELECT epoch::text FROM private_mls_groups WHERE group_id=$1',[groupBytes])).rows[0].epoch,'0');
    assert.equal((await call(token,'group-ledger/challenge',request('rekey'))).status,403);
    assert.equal((await call(sessions[1].token,'key-packages/complete',pkgProof('publish',await pkgBegin('publish')))).status,200);
    const claimed=await call(token,'key-packages/complete',pkgProof('claim',await pkgBegin('claim')));assert.equal(claimed.status,200);
    const {receiptId}=await claimed.json() as {receiptId:string};
    const pendingClaim=await pkgBegin('claim');
    // Plan expired and is replaced by a fresh proof at same base. Old package
    // and challenge must not inherit the new plan, despite identical roster.
    await expirePlan();
    assert.equal((await call(token,'key-packages/complete',pkgProof('claim',pendingClaim))).status,403);
    assert.equal((await stage(add)).status,200);
    assert.equal((await pool.query('SELECT 1 FROM private_key_package_reservations WHERE group_id=$1',[groupBytes])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM private_mls_claim_receipts WHERE id=$1',[receiptId])).rowCount,0);
    assert.equal((await pool.query("SELECT 1 FROM private_key_package_challenges WHERE scope->>'groupId'=$1",[groupId])).rowCount,0);
    assert.equal((await call(sessions[1].token,'key-packages/complete',pkgProof('publish',await pkgBegin('publish')))).status,403); // digest stays burned
    await pool.query("UPDATE account_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[sessionTokenHash(token)]);
    assert.equal((await call(sessions[1].token,'key-packages/challenge',pkgScope('publish'))).status,403);
    await pool.query("UPDATE account_sessions SET expires_at=now()+interval '10 minutes' WHERE token_hash=$1",[sessionTokenHash(token)]);
    await expirePlan();
    assert.equal((await new RetentionStore().sweep()).privateMlsEpochPlans,1);
    const rekey=request('rekey');
    assert.equal((await stage(rekey)).status,200);
    assert.equal((await call(sessions[1].token,'key-packages/challenge',pkgScope('publish'))).status,403); // rekey cannot authorize Add

    const rideInit=request('init',0,rideGroup,ride,null,'0','ride');
    assert.equal((await stage(rideInit)).status,200);
    const rideAdd=request('add',0,rideGroup,ride,devices[1],'0','ride');
    ch=await begin(rideAdd);
    // Added current application member changes signed eligible-directory digest
    // even though the declared next MLS roster would not change.
    await pool.query('INSERT INTO ride_members(ride_id,rider_id) VALUES($1,$2)',[ride,d]);
    await pool.query('DELETE FROM ride_members WHERE ride_id=$1 AND rider_id=$2',[ride,d]);
    assert.equal((await complete(rideAdd,ch)).status,403); // ABA: identical roster restored, revision differs
    // Real rollback after failed plan-member insert. Test-only trigger is
    // isolated to generated fixture group and disposable database.
    await pool.query(`CREATE FUNCTION test_mls_plan_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.device_id='${devices[1]}'::uuid THEN RAISE EXCEPTION 'fixture rollback'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER test_mls_plan_rollback BEFORE INSERT ON private_mls_plan_members FOR EACH ROW EXECUTE FUNCTION test_mls_plan_rollback()`);
    ch=await begin(rideAdd);
    try{assert.equal((await complete(rideAdd,ch)).status,503);
      assert.equal((await pool.query('SELECT 1 FROM private_mls_epoch_plans WHERE group_id=$1',[rideBytes])).rowCount,0);}
    finally{await pool.query('DROP TRIGGER test_mls_plan_rollback ON private_mls_plan_members; DROP FUNCTION test_mls_plan_rollback()');}
    assert.equal((await complete(rideAdd,ch)).status,200);
    // Simulate a previously committed base roster ONLY in fixture SQL.
    // There is intentionally no production Commit acceptance or advancement.
    await pool.query('DELETE FROM private_mls_epoch_plans WHERE group_id=$1',[rideBytes]);
    await pool.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',[rideBytes,devices[1],Buffer.from(pubs[1],'base64url')]);
    await pool.query('UPDATE private_mls_groups SET epoch=1,roster_count=2,roster_digest=$2 WHERE group_id=$1',[rideBytes,groupRosterDigest([desc(0),desc(1)])]);
    const removal=request('remove',0,rideGroup,ride,devices[1],'1','ride');
    assert.equal((await call(token,'group-ledger/challenge',removal)).status,403); // cannot remove eligible rider arbitrarily
    await pool.query('DELETE FROM ride_members WHERE ride_id=$1 AND rider_id=$2',[ride,b]);
    await pool.query('INSERT INTO ride_removed_members(ride_id,rider_id,removed_at) VALUES($1,$2,$3)',[ride,b,Date.now()]);
    const removed=await stage(removal);assert.equal(removed.status,200);
    assert.deepEqual((await removed.json() as {members:unknown[]}).members,[desc(0)]);
    assert.equal((await pool.query('SELECT epoch::text FROM private_mls_groups WHERE group_id=$1',[rideBytes])).rows[0].epoch,'1');
    await pool.query('INSERT INTO rider_blocks VALUES($1,$2,0)',[a,b]);
    await pool.query('DELETE FROM rider_blocks WHERE rider_id=$1 AND blocked_rider_id=$2',[a,b]);
    assert.equal((await call(token,'group-ledger/challenge',init)).status,403);
    assert.equal((await pool.query('SELECT 1 FROM private_mls_groups WHERE group_id=$1',[groupBytes])).rowCount,0);
    assert.equal((await stage(request('init',0,otherGroup))).status,200);
    await new AccountDeletionStore().deleteRider(b);
    assert.equal((await pool.query('SELECT 1 FROM private_mls_groups WHERE group_id=$1',[Buffer.from(otherGroup,'base64url')])).rowCount,0);
    assert.equal((await pool.query('SELECT 1 FROM private_mls_group_ids WHERE digest=$1',[createHash('sha256').update(groupBytes).digest()])).rowCount,1);
    const usedGroupDigest=createHash('sha256').update(groupBytes).digest();
    await assert.rejects(pool.query('DELETE FROM private_mls_group_ids WHERE digest=$1',[usedGroupDigest]),{code:'23514'});
    await assert.rejects(pool.query('UPDATE private_mls_group_ids SET digest=$2 WHERE digest=$1',[usedGroupDigest,randomBytes(32)]),{code:'23514'});
    await assert.rejects(pool.query('TRUNCATE private_mls_group_ids'),{code:'23514'});
    // Deleted member changes stored base row population: no rollback to actor
    // only; count/digest mismatch permanently blocks the old group.
    await pool.query('DELETE FROM private_mls_epoch_plans WHERE group_id=$1',[rideBytes]);
    assert.equal((await call(token,'group-ledger/challenge',request('rekey',0,rideGroup,ride,null,'1','ride'))).status,403);
    assert.equal(await registry.revoke(c,sessions[2].token,devices[2]),true);
  }finally{
    await close(app);
    await pool.query('DELETE FROM rides WHERE id=$1',[ride]);
    await pool.query('DELETE FROM rider_blocks WHERE rider_id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM friendships WHERE rider_id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
    // Synthetic non-reuse digests intentionally survive until this disposable DB is destroyed.
    await pool.query('DELETE FROM private_key_package_digests WHERE digest=$1',[Buffer.from(digest,'base64url')]);
    await resetDbForTests();
  }
});
