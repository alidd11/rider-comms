import assert from 'node:assert/strict';
import { createHash,generateKeyPairSync,randomBytes,randomUUID,sign } from 'node:crypto';
import { test } from 'node:test';
import { AuthStore,sessionTokenHash,TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated,getPool,resetDbForTests } from '../src/db.ts';
import { createPrivateDeviceRegistry } from '../src/privateDeviceRegistry.ts';
import { bindStoredGroupEpoch,groupLedgerTranscript,groupRosterDigest } from '../src/privateDeviceGroupLedger.ts';
import { keyPackageTranscript } from '../src/privateDeviceKeyPackages.ts';
import { ackTranscript,candidateProof,type MlsAck,type MlsCandidate } from '../src/privateMlsCandidateContract.ts';
import { candidateDeliveryProof } from '../src/privateMlsCandidateStore.ts';
import { privateMlsEligibilityDigest } from '../src/privateMlsEligibility.ts';

const hash=(wire:Buffer)=>createHash('sha256').update(wire).digest('base64url');
test('private access-generation fences suspend/resume, staff, terms, device-policy ABA in real PG without group auth-trigger locks',{skip:!process.env.DATABASE_URL},async t=>{
  await ensureMigrated();const pool=getPool(),authStore=new AuthStore();
  const ids=Array.from({length:3},()=>randomUUID()),[actor,target,ordinary]=ids;
  const devices=[randomUUID(),randomUUID()],keys=devices.map(()=>generateKeyPairSync('ed25519'));
  const pubs=keys.map(k=>k.publicKey.export({format:'jwk'}).x!),sessions=ids.map(id=>authStore.createTestSession(id));
  const members=devices.map((deviceId,i)=>({riderId:ids[i],deviceId,publicKey:pubs[i]}));
  const groupId=randomBytes(32).toString('base64url'),group=Buffer.from(groupId,'base64url'),scopeKey='friend:'+ids.slice(0,2).sort().join(':');
  const packages=new Set<string>(),now=Math.floor(Date.now()/1000);
  t.after(async()=>{try{
    await pool.query('DELETE FROM friendships WHERE rider_id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM private_key_package_digests WHERE digest=ANY($1::bytea[])',[[...packages].map(d=>Buffer.from(d,'base64url'))]);
  }finally{await resetDbForTests();}});
  for(const id of ids)await pool.query('INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,$2,now(),$3,now())',[id,'fixture',TERMS_VERSION]);
  for(let i=0;i<2;i++)await pool.query('INSERT INTO private_device_identities(id,rider_id,public_key) VALUES($1,$2,$3)',[devices[i],ids[i],Buffer.from(pubs[i],'base64url')]);
  for(const s of sessions)await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(s.token),s.riderId]);
  await pool.query('INSERT INTO friendships VALUES($1,$2,0),($2,$1,0)',[actor,target]);
  const registry=createPrivateDeviceRegistry(ids,{bindEpoch:bindStoredGroupEpoch,async validatePackage(raw,owner){
    return packages.has(hash(raw))&&owner.deviceId===devices[1]?{notBefore:now-1,notAfter:now+300}:null;
  }},true,true);
  const ledger=registry.groupLedger!,pkg=registry.keyPackages!,store=registry.candidates!;
  const token=sessions[0].token;
  const signed=(i:number,wire:Buffer)=>sign(null,wire,keys[i].privateKey).toString('base64url');
  const req=(operation:'init'|'add')=>({operation,kind:'friend' as const,targetId:target,deviceId:devices[0],groupId,baseEpoch:'0',targetDeviceId:operation==='init'?null:devices[1]});
  type Ch=NonNullable<Awaited<ReturnType<typeof ledger.begin>>>;
  async function complete(request:ReturnType<typeof req>,ch:Ch){
    return ledger.complete(actor,token,{...request,challengeId:ch.challengeId,signature:signed(0,groupLedgerTranscript(actor,request,ch.scopeKey,ch.baseDigest,ch.nextDigest,ch.eligibleDigest,ch.applicationRevision,ch.challengeId,ch.nonce))});
  }
  async function stage(){
    const request=req('add'),ch=await ledger.begin(actor,token,request);assert.ok(ch);const result=await complete(request,ch);assert.ok(result&&'planId' in result);return result;
  }
  const getGen=async(id:string)=>(await pool.query<{generation:string}>('SELECT generation::text FROM private_mls_access_generations WHERE rider_id=$1',[id])).rows[0]?.generation;
  const termsABA=async(id:string)=>{await pool.query('UPDATE users SET terms_accepted_at=NULL WHERE id=$1',[id]);await pool.query('UPDATE users SET terms_accepted_at=now() WHERE id=$1',[id]);};
  const suspendABA=async(id:string)=>{await pool.query('UPDATE users SET suspended_at=$2,suspended_until=$3 WHERE id=$1',[id,Date.now(),Date.now()+60000]);await pool.query('UPDATE users SET suspended_at=NULL,suspended_until=NULL WHERE id=$1',[id]);};
  const staffABA=async(id:string)=>{await pool.query("INSERT INTO staff_roles(rider_id,role,granted_by,granted_at) VALUES($1,'support',$2,$3)",[id,actor,Date.now()]);await pool.query('DELETE FROM staff_roles WHERE rider_id=$1',[id]);};
  const adminABA=async(id:string)=>{await pool.query('UPDATE users SET is_admin=true WHERE id=$1',[id]);await pool.query('UPDATE users SET is_admin=false WHERE id=$1',[id]);};
  assert.equal(await getGen(actor),'0');assert.equal(await getGen(ordinary),undefined);
  await termsABA(ordinary);await suspendABA(ordinary);await staffABA(ordinary);await adminABA(ordinary);
  assert.equal(await getGen(ordinary),undefined); // ordinary auth does not enroll into private generations
  assert.equal(await privateMlsEligibilityDigest(pool,[{riderId:ordinary}]),null);
  // A terms policy loss/restoration before initial group completion cannot
  // revive a signed challenge, even though no group row exists yet.
  const init=req('init');let ch=await ledger.begin(actor,token,init);assert.ok(ch);
  const vector=await privateMlsEligibilityDigest(pool,members);assert.ok(vector);
  await termsABA(target);assert.equal(await getGen(target),'2');
  assert.notDeepEqual(await privateMlsEligibilityDigest(pool,members),vector);
  assert.equal(await complete(init,ch),null);
  ch=await ledger.begin(actor,token,init);assert.ok(ch);assert.ok(await complete(init,ch));
  const initialGroup=await pool.query('SELECT epoch_eligibility_generation_digest,application_revision::text,epoch::text FROM private_mls_groups WHERE group_id=$1',[group]);
  assert.deepEqual(initialGroup.rows[0].epoch_eligibility_generation_digest,await privateMlsEligibilityDigest(pool,members));
  const add=req('add');ch=await ledger.begin(actor,token,add);assert.ok(ch);
  await suspendABA(target);assert.equal(await getGen(target),'4');
  assert.equal(await complete(add,ch),null);
  let plan=await stage();
  const makePackage=()=>{const wire=randomBytes(40);packages.add(hash(wire));return wire;};
  function packageScope(operation:'publish'|'claim',wire:Buffer){return {operation,kind:'friend' as const,contextId:target,groupId,baseEpoch:'0',
    publisherRiderId:target,publisherDeviceId:devices[1],claimantRiderId:actor,claimantDeviceId:devices[0],digest:hash(wire)};}
  async function perform(operation:'publish'|'claim',wire:Buffer){
    const i=operation==='publish'?1:0,s=packageScope(operation,wire),c=await pkg.begin(ids[i],sessions[i].token,s);assert.ok(c);
    const result=await pkg.complete(ids[i],sessions[i].token,{...s,challengeId:c.challengeId,planId:c.planId,applicationRevision:c.applicationRevision,
      signature:signed(i,keyPackageTranscript(s,ids[i],c.challengeId,c.nonce,c.planId,c.applicationRevision)),...(operation==='publish'?{keyPackage:wire.toString('base64url')}:{})});
    assert.ok(result);return result;
  }
  const staleWire=makePackage(),staleScope=packageScope('publish',staleWire),staleChallenge=await pkg.begin(target,sessions[1].token,staleScope);assert.ok(staleChallenge);
  await staffABA(target);assert.equal(await getGen(target),'6');
  const staleProof={...staleScope,challengeId:staleChallenge.challengeId,planId:staleChallenge.planId,applicationRevision:staleChallenge.applicationRevision,
    signature:signed(1,keyPackageTranscript(staleScope,target,staleChallenge.challengeId,staleChallenge.nonce,staleChallenge.planId,staleChallenge.applicationRevision)),keyPackage:staleWire.toString('base64url')};
  assert.equal(await pkg.complete(target,sessions[1].token,staleProof),null);
  assert.equal(await pkg.begin(target,sessions[1].token,staleScope),null);
  const oldPlan=plan.planId;plan=await stage();assert.notEqual(plan.planId,oldPlan);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_epoch_plans WHERE id=$1',[oldPlan])).rowCount,0);
  let wire=makePackage();await perform('publish',wire);let claim=await perform('claim',wire);assert.ok('receiptId' in claim);
  const commit=randomBytes(100),welcome=randomBytes(110);
  function candidateFor(planId:string,receiptId:string,packageDigest:string):MlsCandidate{return {candidateId:randomUUID(),planId,scopeKey,groupId,baseEpoch:'0',nextEpoch:'1',
    applicationRevision:'0',actorRiderId:actor,actorDeviceId:devices[0],operation:'add',targetDeviceId:devices[1],baseRosterDigest:groupRosterDigest([members[0]]).toString('base64url'),
    nextRosterDigest:groupRosterDigest(members).toString('base64url'),eligibleDigest:groupRosterDigest(members).toString('base64url'),contextDigest:hash(randomBytes(32)),
    commitDigest:hash(commit),commitBytes:commit.length,welcomeDigest:hash(welcome),welcomeBytes:welcome.length,claimReceiptId:receiptId,keyPackageDigest:packageDigest};}
  let candidate=candidateFor(plan.planId!,claim.receiptId!,hash(wire)),proof=await store.beginSubmit(actor,token,candidate);assert.ok(proof);
  await adminABA(target);assert.equal(await getGen(target),'8');
  assert.equal(await store.completeSubmit(actor,token,candidate,commit,welcome,proof.challengeId,signed(0,candidateProof(candidate,proof.challengeId,proof.nonce))),null);
  const staleReceipt=claim.receiptId!;
  plan=await stage();assert.equal((await pool.query('SELECT 1 FROM private_mls_claim_receipts WHERE id=$1',[staleReceipt])).rowCount,0);
  wire=makePackage();await perform('publish',wire);claim=await perform('claim',wire);assert.ok('receiptId' in claim);
  candidate=candidateFor(plan.planId!,claim.receiptId!,hash(wire));proof=await store.beginSubmit(actor,token,candidate);assert.ok(proof);
  assert.ok(await store.completeSubmit(actor,token,candidate,commit,welcome,proof.challengeId,signed(0,candidateProof(candidate,proof.challengeId,proof.nonce))));
  const delivery=await store.beginDelivery(target,sessions[1].token,candidate.candidateId,devices[1]);assert.ok(delivery?.role);
  assert.ok(await store.completeDelivery(target,sessions[1].token,candidate.candidateId,devices[1],delivery.challengeId,
    signed(1,candidateDeliveryProof(delivery.candidateDigest,target,devices[1],delivery.role,delivery.challengeId,delivery.nonce))));
  const ackChallenge=await store.beginAck(target,sessions[1].token,candidate.candidateId,devices[1]);assert.ok(ackChallenge?.role&&ackChallenge.payloadDigest);
  const ack:MlsAck={riderId:target,deviceId:devices[1],role:ackChallenge.role,candidateDigest:ackChallenge.candidateDigest,
    payloadDigest:ackChallenge.payloadDigest,contextDigest:ackChallenge.contextDigest,challengeId:ackChallenge.challengeId,nonce:ackChallenge.nonce};
  const ackWire=ackTranscript(candidate,ack,{deviceId:devices[1],role:'welcome'});assert.ok(ackWire);
  await termsABA(actor);assert.equal(await getGen(actor),'2');
  assert.equal(await store.completeAck(target,sessions[1].token,candidate.candidateId,ack,signed(1,ackWire)),null);
  assert.equal(await store.beginDelivery(target,sessions[1].token,candidate.candidateId,devices[1]),null);
  plan=await stage();
  assert.equal((await pool.query('SELECT 1 FROM private_mls_candidates WHERE id=$1',[candidate.candidateId])).rowCount,0);
  const keyWire=makePackage(),keyScope=packageScope('publish',keyWire),keyChallenge=await pkg.begin(target,sessions[1].token,keyScope);assert.ok(keyChallenge);
  // Device key mutation restored to same exact registered public bytes still
  // invalidates old package proof (no current roster change).
  await pool.query('UPDATE private_device_identities SET public_key=$1 WHERE id=$2',[randomBytes(32),devices[1]]);
  await pool.query('UPDATE private_device_identities SET public_key=$1 WHERE id=$2',[Buffer.from(pubs[1],'base64url'),devices[1]]);
  assert.equal(await getGen(target),'10');
  const keyProof={...keyScope,challengeId:keyChallenge.challengeId,planId:keyChallenge.planId,applicationRevision:keyChallenge.applicationRevision,
    signature:signed(1,keyPackageTranscript(keyScope,target,keyChallenge.challengeId,keyChallenge.nonce,keyChallenge.planId,keyChallenge.applicationRevision)),keyPackage:keyWire.toString('base64url')};
  assert.equal(await pkg.complete(target,sessions[1].token,keyProof),null);
  assert.equal(await pkg.begin(target,sessions[1].token,keyScope),null);
  await stage();
  await assert.rejects(pool.query('UPDATE private_mls_access_generations SET generation=0 WHERE rider_id=$1',[target]),/cannot roll back/);
  await assert.rejects(pool.query('DELETE FROM private_mls_access_generations WHERE rider_id=$1',[target]),/belongs to active account/);
  await assert.rejects(pool.query('TRUNCATE private_mls_access_generations'),/cannot be truncated/);
  // Generation changes did not touch group application revision or advance
  // epoch; a future transport gate must compare epoch generation separately.
  const current=(await pool.query('SELECT application_revision::text,epoch::text,epoch_eligibility_generation_digest FROM private_mls_groups WHERE group_id=$1',[group])).rows[0];
  assert.equal(current.epoch,'0');assert.equal(current.application_revision,'0');
  assert.notDeepEqual(current.epoch_eligibility_generation_digest,await privateMlsEligibilityDigest(pool,members));
  assert.equal(await registry.revoke(target,sessions[1].token,devices[1]),true);
  await assert.rejects(pool.query('UPDATE private_device_identities SET revoked_at=NULL WHERE id=$1',[devices[1]]),/cannot be reactivated/);
  assert.equal(await store.beginDelivery(target,sessions[1].token,candidate.candidateId,devices[1]),null);
});
