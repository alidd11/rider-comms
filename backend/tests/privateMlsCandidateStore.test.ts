import assert from 'node:assert/strict';
import { createHash,generateKeyPairSync,randomBytes,randomUUID,sign,verify } from 'node:crypto';
import { test } from 'node:test';
import { AuthStore,sessionTokenHash,TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated,getPool,resetDbForTests } from '../src/db.ts';
import { createPrivateDeviceRegistry } from '../src/privateDeviceRegistry.ts';
import { bindStoredGroupEpoch,groupLedgerTranscript,groupRosterDigest } from '../src/privateDeviceGroupLedger.ts';
import { keyPackageTranscript } from '../src/privateDeviceKeyPackages.ts';
import { ackTranscript,candidateProof,type MlsAck,type MlsCandidate } from '../src/privateMlsCandidateContract.ts';
import { candidateDeliveryProof } from '../src/privateMlsCandidateStore.ts';
import { RetentionStore } from '../src/retentionStore.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';

const hash=(b:Buffer)=>createHash('sha256').update(b).digest('base64url');
test('candidate store has no implicit enablement or HTTP route construction',()=>{
  assert.equal(createPrivateDeviceRegistry(['a']).candidates,undefined);
  assert.equal(createPrivateDeviceRegistry(['a'],undefined,false,true).candidates,undefined);
  assert.equal(createPrivateDeviceRegistry(['a'],undefined,true,false).candidates,undefined);
});
test('staged exact opaque candidate and independent device proofs on real Postgres; no epoch promotion',{skip:!process.env.DATABASE_URL},async t=>{
  await ensureMigrated();const pool=getPool(),authStore=new AuthStore();
  const ids=Array.from({length:4},()=>randomUUID()),devices=ids.map(()=>randomUUID());
  const [actor,peer,target,outsider]=ids,keys=ids.map(()=>generateKeyPairSync('ed25519')),
    pubs=keys.map(k=>k.publicKey.export({format:'jwk'}).x!),sessions=ids.map(id=>authStore.createTestSession(id));
  const alt=authStore.createTestSession(peer),ride=randomUUID(),secondRide=randomUUID(),groupId=randomBytes(32).toString('base64url'),group=Buffer.from(groupId,'base64url');
  const descriptors=ids.map((riderId,i)=>({riderId,deviceId:devices[i],publicKey:pubs[i]}));
  const base=descriptors.slice(0,2),next=descriptors.slice(0,3);
  const pack=randomBytes(50),packageDigest=hash(pack),now=Math.floor(Date.now()/1000);
  t.after(async()=>{
    try{
      await pool.query('DELETE FROM rides WHERE id=ANY($1::text[])',[[ride,secondRide]]);await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
      await pool.query('DELETE FROM private_key_package_digests WHERE digest=$1',[Buffer.from(packageDigest,'base64url')]);
    }finally{await resetDbForTests();}
  });
  for(let i=0;i<ids.length;i++){
    await pool.query('INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,$2,now(),$3,now())',[ids[i],'fixture',TERMS_VERSION]);
    await pool.query('INSERT INTO private_device_identities(id,rider_id,public_key) VALUES($1,$2,$3)',[devices[i],ids[i],Buffer.from(pubs[i],'base64url')]);
  }
  for(const s of [...sessions,alt])await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(s.token),s.riderId]);
  await pool.query('INSERT INTO rides(id,created_by,created_at) VALUES($1,$2,$3)',[ride,actor,Date.now()]);
  for(const id of ids.slice(0,3))await pool.query('INSERT INTO ride_members(ride_id,rider_id) VALUES($1,$2)',[ride,id]);
  const registry=createPrivateDeviceRegistry(ids,{bindEpoch:bindStoredGroupEpoch,async validatePackage(raw,owner){
    // Explicit test-only public parser fixture. 0126 real OpenMLS host
    // tests verify actual package bytes; candidate server remains opaque.
    return raw.equals(pack)&&owner.deviceId===devices[2]?{notBefore:now-1,notAfter:now+300}:null;
  }},true,true);
  const store=registry.candidates!,ledger=registry.groupLedger!,packageStore=registry.keyPackages!;
  let sponsorToken=sessions[0].token;
  function signWith(i:number,wire:Buffer){return sign(null,wire,keys[i].privateKey).toString('base64url');}
  const scope=(operation:'init'|'add'|'rekey',epoch:string,targetDeviceId:string|null)=>({operation,kind:'ride' as const,targetId:ride,deviceId:devices[0],groupId,baseEpoch:epoch,targetDeviceId});
  async function ledgerStage(request:ReturnType<typeof scope>){
    const c=await ledger.begin(actor,sponsorToken,request);assert.ok(c);
    const sig=signWith(0,groupLedgerTranscript(actor,request,c.scopeKey,c.baseDigest,c.nextDigest,c.eligibleDigest,c.applicationRevision,c.challengeId,c.nonce));
    const r=await ledger.complete(actor,sponsorToken,{...request,challengeId:c.challengeId,signature:sig});assert.ok(r);return r;
  }
  assert.ok(await ledgerStage(scope('init','0',null)));
  // Synthetic previous-epoch metadata ONLY. No candidate store method can
  // promote an epoch. This fixture allows testing a retained peer + Add target.
  await pool.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',[group,devices[1],Buffer.from(pubs[1],'base64url')]);
  await pool.query('UPDATE private_mls_groups SET epoch=1,roster_count=2,roster_digest=$2 WHERE group_id=$1',[group,groupRosterDigest(base)]);
  const plan=await ledgerStage(scope('add','1',devices[2]));assert.ok('planId' in plan);
  const pkgScope=(operation:'publish'|'claim')=>({operation,kind:'ride' as const,contextId:ride,groupId,baseEpoch:'1',
    publisherRiderId:target,publisherDeviceId:devices[2],claimantRiderId:actor,claimantDeviceId:devices[0],digest:packageDigest});
  async function packageStep(operation:'publish'|'claim'){
    const i=operation==='publish'?2:0,s=pkgScope(operation),c=await packageStore.begin(ids[i],sessions[i].token,s);assert.ok(c);
    const proof=signWith(i,keyPackageTranscript(s,ids[i],c.challengeId,c.nonce,c.planId,c.applicationRevision));
    const result=await packageStore.complete(ids[i],sessions[i].token,{...s,challengeId:c.challengeId,planId:c.planId,applicationRevision:c.applicationRevision,
      signature:proof,...(operation==='publish'?{keyPackage:pack.toString('base64url')}:{})});
    assert.ok(result);return result;
  }
  await packageStep('publish');const claim=await packageStep('claim');assert.ok('receiptId' in claim);
  const commit=randomBytes(100),welcome=randomBytes(110);
  const candidate:MlsCandidate={candidateId:randomUUID(),planId:plan.planId!,scopeKey:'ride:'+ride,groupId,baseEpoch:'1',nextEpoch:'2',
    applicationRevision:plan.applicationRevision,actorRiderId:actor,actorDeviceId:devices[0],operation:'add',targetDeviceId:devices[2],
    baseRosterDigest:groupRosterDigest(base).toString('base64url'),nextRosterDigest:groupRosterDigest(next).toString('base64url'),
    eligibleDigest:groupRosterDigest(next).toString('base64url'),contextDigest:hash(randomBytes(32)),commitDigest:hash(commit),commitBytes:commit.length,
    welcomeDigest:hash(welcome),welcomeBytes:welcome.length,claimReceiptId:claim.receiptId!,keyPackageDigest:packageDigest};
  for(const bad of [{...candidate,planId:randomUUID()},{...candidate,applicationRevision:'1'},{...candidate,baseEpoch:'2',nextEpoch:'3'},
    {...candidate,nextRosterDigest:hash(randomBytes(32))},{...candidate,scopeKey:'ride:unknown'}])assert.equal(await store.beginSubmit(actor,sponsorToken,bad),null);
  assert.equal(await store.beginSubmit(peer,sessions[1].token,candidate),null);
  let c=await store.beginSubmit(actor,sponsorToken,candidate);assert.ok(c);
  assert.equal(await store.completeSubmit(actor,sponsorToken,candidate,commit,welcome,c.challengeId,signWith(1,candidateProof(candidate,c.challengeId,c.nonce))),null);
  assert.equal(await store.completeSubmit(actor,sponsorToken,candidate,commit,welcome,c.challengeId,signWith(0,candidateProof(candidate,c.challengeId,c.nonce))),null);
  c=await store.beginSubmit(actor,sponsorToken,candidate);assert.ok(c);
  assert.equal(await store.completeSubmit(actor,sponsorToken,candidate,Buffer.concat([commit,Buffer.from([0])]),welcome,c.challengeId,signWith(0,candidateProof(candidate,c.challengeId,c.nonce))),null);
  const wrongClaim={...candidate,claimReceiptId:randomUUID()};
  c=await store.beginSubmit(actor,sponsorToken,wrongClaim);assert.ok(c);
  assert.equal(await store.completeSubmit(actor,sponsorToken,wrongClaim,commit,welcome,c.challengeId,signWith(0,candidateProof(wrongClaim,c.challengeId,c.nonce))),null);
  // Replacing a proof challenge invalidates its old nonce; concurrent submit
  // can persist at most one opaque candidate and one claim consumption.
  c=await store.beginSubmit(actor,sponsorToken,candidate);assert.ok(c);
  const sig=signWith(0,candidateProof(candidate,c.challengeId,c.nonce));
  // A SQL insertion failure after actual claim CAS rolls back both receipt
  // consumption and one-use proof, not merely the candidate row.
  await pool.query(`CREATE FUNCTION test_candidate_insert_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.id='${candidate.candidateId}'::uuid THEN RAISE EXCEPTION 'fixture rollback'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER test_candidate_insert_rollback BEFORE INSERT ON private_mls_candidates FOR EACH ROW EXECUTE FUNCTION test_candidate_insert_rollback()`);
  try{
    await assert.rejects(store.completeSubmit(actor,sponsorToken,candidate,commit,welcome,c.challengeId,sig));
    assert.equal((await pool.query('SELECT consumed_at FROM private_mls_claim_receipts WHERE id=$1',[claim.receiptId])).rows[0].consumed_at,null);
  }finally{await pool.query('DROP TRIGGER test_candidate_insert_rollback ON private_mls_candidates; DROP FUNCTION test_candidate_insert_rollback()');}
  const contenders=await Promise.allSettled([store.completeSubmit(actor,sponsorToken,candidate,commit,welcome,c.challengeId,sig),
    store.completeSubmit(actor,sponsorToken,candidate,commit,welcome,c.challengeId,sig)]);
  const successes=contenders.filter(r=>r.status==='fulfilled'&&r.value!==null);assert.equal(successes.length,1);
  assert.equal((await pool.query('SELECT consumed_candidate_id FROM private_mls_claim_receipts WHERE id=$1',[claim.receiptId])).rows[0].consumed_candidate_id,candidate.candidateId);
  assert.equal(await store.beginSubmit(actor,sponsorToken,{...candidate,candidateId:randomUUID()}),null);
  assert.equal(await packageStore.begin(target,sessions[2].token,pkgScope('publish')),null); // submitted plan cannot publish again

  async function delivery(i:number,bearer=sessions[i].token){
    const challenge=await store.beginDelivery(ids[i],bearer,candidate.candidateId,devices[i]);assert.ok(challenge?.role);
    const result=await store.completeDelivery(ids[i],bearer,candidate.candidateId,devices[i],challenge.challengeId,
      signWith(i,candidateDeliveryProof(challenge.candidateDigest,ids[i],devices[i],challenge.role,challenge.challengeId,challenge.nonce)));
    assert.ok(result);assert.equal(result.transportAvailable,false);
    assert.equal(verify(null,candidateProof(result.candidate,result.sponsorProof.challengeId,result.sponsorProof.nonce),keys[0].publicKey,Buffer.from(result.sponsorProof.signature,'base64url')),true);
    return result;
  }
  assert.equal(await store.beginDelivery(actor,sponsorToken,candidate.candidateId,devices[0]),null);
  assert.equal(await store.beginDelivery(outsider,sessions[3].token,candidate.candidateId,devices[3]),null);
  assert.equal(await store.beginAck(peer,sessions[1].token,candidate.candidateId,devices[1]),null);
  let deliveryChallenge=await store.beginDelivery(peer,sessions[1].token,candidate.candidateId,devices[1]);assert.equal(deliveryChallenge?.role,'commit');
  assert.equal(await store.completeDelivery(peer,alt.token,candidate.candidateId,devices[1],deliveryChallenge!.challengeId,
    signWith(1,candidateDeliveryProof(deliveryChallenge!.candidateDigest,peer,devices[1],'commit',deliveryChallenge!.challengeId,deliveryChallenge!.nonce))),null);
  assert.equal(await store.completeDelivery(peer,sessions[1].token,candidate.candidateId,devices[1],deliveryChallenge!.challengeId,
    signWith(2,candidateDeliveryProof(deliveryChallenge!.candidateDigest,peer,devices[1],'commit',deliveryChallenge!.challengeId,deliveryChallenge!.nonce))),null);
  deliveryChallenge=await store.beginDelivery(peer,sessions[1].token,candidate.candidateId,devices[1]);assert.ok(deliveryChallenge);
  await pool.query("UPDATE private_mls_candidate_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",[deliveryChallenge.challengeId]);
  assert.equal(await store.completeDelivery(peer,sessions[1].token,candidate.candidateId,devices[1],deliveryChallenge.challengeId,
    signWith(1,candidateDeliveryProof(deliveryChallenge.candidateDigest,peer,devices[1],'commit',deliveryChallenge.challengeId,deliveryChallenge.nonce))),null);
  assert.equal((await new RetentionStore().sweep()).privateMlsCandidateChallenges,1);
  const deliveredCommit=await delivery(1),deliveredWelcome=await delivery(2);
  assert.equal(deliveredCommit.role,'commit');assert.equal(deliveredCommit.payload,commit.toString('base64url'));
  assert.equal(deliveredWelcome.role,'welcome');assert.equal(deliveredWelcome.payload,welcome.toString('base64url'));

  async function ackFor(i:number,bearer=sessions[i].token):Promise<MlsAck>{
    const challenge=await store.beginAck(ids[i],bearer,candidate.candidateId,devices[i]);assert.ok(challenge?.role&&challenge.payloadDigest);
    return {riderId:ids[i],deviceId:devices[i],role:challenge.role,candidateDigest:challenge.candidateDigest,payloadDigest:challenge.payloadDigest,
      contextDigest:challenge.contextDigest,challengeId:challenge.challengeId,nonce:challenge.nonce};
  }
  const ackSign=(i:number,ack:MlsAck)=>{const wire=ackTranscript(candidate,ack,{deviceId:devices[i],role:i===2?'welcome':'commit'});assert.ok(wire);return signWith(i,wire);};
  let ack=await ackFor(1);
  assert.equal(await store.completeAck(peer,sessions[1].token,candidate.candidateId,ack,ackSign(2,{...ack,deviceId:devices[2],role:'welcome',payloadDigest:candidate.welcomeDigest!})),null);
  ack=await ackFor(1);
  assert.equal(await store.completeAck(peer,sessions[1].token,candidate.candidateId,{...ack,contextDigest:hash(randomBytes(10))},ackSign(1,ack)),null);
  ack=await ackFor(2);
  assert.equal(await store.completeAck(target,sessions[2].token,candidate.candidateId,{...ack,role:'commit',payloadDigest:candidate.commitDigest},ackSign(2,ack)),null);
  ack=await ackFor(1);
  const first=await store.completeAck(peer,sessions[1].token,candidate.candidateId,ack,ackSign(1,ack));assert.ok(first);
  assert.equal(first.recordedProofs,1);assert.equal(first.allRequiredProofsRecorded,false);
  assert.equal(await store.completeAck(peer,sessions[1].token,candidate.candidateId,ack,ackSign(1,ack)),null);
  assert.equal(await store.beginAck(peer,sessions[1].token,candidate.candidateId,devices[1]),null);
  // Sign-out invalidates pending quorum. New session must obtain its own
  // delivery proof, then fresh ACK; it cannot reuse the previous proof.
  await pool.query('DELETE FROM account_sessions WHERE token_hash=$1',[sessionTokenHash(sessions[1].token)]);
  assert.equal(await store.beginAck(peer,alt.token,candidate.candidateId,devices[1]),null);
  ack=await ackFor(2);
  const second=await store.completeAck(target,sessions[2].token,candidate.candidateId,ack,ackSign(2,ack));assert.ok(second);
  assert.equal(second.recordedProofs,1);assert.equal(second.allRequiredProofsRecorded,false);
  await delivery(1,alt.token);ack=await ackFor(1,alt.token);
  const full=await store.completeAck(peer,alt.token,candidate.candidateId,ack,ackSign(1,ack));assert.ok(full);
  assert.equal(full.recordedProofs,2);assert.equal(full.allRequiredProofsRecorded,true);assert.equal(full.transportAvailable,false);
  assert.equal((await pool.query('SELECT epoch::text FROM private_mls_groups WHERE group_id=$1',[group])).rows[0].epoch,'1');
  // Membership ABA invalidates old plan, exact candidate, payloads, ACKs,
  // delivery proofs, and claim. No stale accepted flag or epoch remains.
  await pool.query('INSERT INTO ride_members(ride_id,rider_id) VALUES($1,$2)',[ride,outsider]);
  await pool.query('DELETE FROM ride_members WHERE ride_id=$1 AND rider_id=$2',[ride,outsider]);
  assert.equal(await store.beginDelivery(peer,alt.token,candidate.candidateId,devices[1]),null);
  for(const table of ['private_mls_candidates','private_mls_candidate_acks','private_mls_candidate_deliveries','private_mls_candidate_required_acks']){
    const key=table==='private_mls_candidates'?'id':'candidate_id';
    assert.equal((await pool.query('SELECT 1 FROM '+table+' WHERE '+key+'=$1',[candidate.candidateId])).rowCount,0);
  }
  assert.equal((await pool.query('SELECT 1 FROM private_key_package_digests WHERE digest=$1',[Buffer.from(packageDigest,'base64url')])).rowCount,1);
  assert.equal((await pool.query('SELECT epoch::text FROM private_mls_groups WHERE group_id=$1',[group])).rows[0].epoch,'1');
  assert.equal(await store.beginSubmit(actor,sponsorToken,candidate),null);
  // Stage rekey on the unchanged base after ABA. No Welcome or claim receipt.
  async function stagedRekey(){
    const current=await ledgerStage(scope('rekey','1',null));assert.ok('planId' in current);
    const v:MlsCandidate={...candidate,candidateId:randomUUID(),planId:current.planId!,applicationRevision:current.applicationRevision,
      operation:'rekey',targetDeviceId:null,nextRosterDigest:groupRosterDigest(base).toString('base64url'),
      welcomeDigest:null,welcomeBytes:null,claimReceiptId:null,keyPackageDigest:null};
    const challenge=await store.beginSubmit(actor,sponsorToken,v);assert.ok(challenge);
    assert.ok(await store.completeSubmit(actor,sponsorToken,v,commit,null,challenge.challengeId,signWith(0,candidateProof(v,challenge.challengeId,challenge.nonce))));
    return v;
  }
  const rekey=await stagedRekey();
  const staleDelivery=await store.beginDelivery(peer,alt.token,rekey.candidateId,devices[1]);assert.ok(staleDelivery);
  await pool.query('DELETE FROM account_sessions WHERE token_hash=$1',[sessionTokenHash(sponsorToken)]);
  assert.equal(await store.beginDelivery(peer,alt.token,rekey.candidateId,devices[1]),null);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_candidates WHERE id=$1',[rekey.candidateId])).rowCount,0);
  const newSponsor=authStore.createTestSession(actor);sponsorToken=newSponsor.token;
  await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(sponsorToken),actor]);
  const expiring=await stagedRekey();
  await pool.query("UPDATE private_mls_candidates SET expires_at=now()-interval '1 second' WHERE id=$1",[expiring.candidateId]);
  assert.equal(await store.beginDelivery(peer,alt.token,expiring.candidateId,devices[1]),null);
  assert.equal((await new RetentionStore().sweep()).privateMlsCandidates,1);
  assert.equal(await store.beginSubmit(actor,sponsorToken,{...expiring,candidateId:randomUUID()}),null);
  // Plan remains active after candidate expiry; it must not be able to stage
  // another candidate at same plan. Expire plan explicitly in fixture.
  await pool.query("UPDATE private_mls_epoch_plans SET expires_at=now()-interval '1 second' WHERE group_id=$1",[group]);
  const revoked=await stagedRekey();
  assert.equal(await registry.revoke(peer,alt.token,devices[1]),true);
  assert.equal(await store.beginDelivery(peer,alt.token,revoked.candidateId,devices[1]),null);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_candidates WHERE id=$1',[revoked.candidateId])).rowCount,0);
  // Distinct new scope with retained target: account deletion while an opaque
  // candidate and a required delivery challenge still exist cascades both.
  const secondGroupId=randomBytes(32).toString('base64url'),secondGroup=Buffer.from(secondGroupId,'base64url');
  await pool.query('INSERT INTO rides(id,created_by,created_at) VALUES($1,$2,$3)',[secondRide,actor,Date.now()]);
  for(const rider of [actor,target])await pool.query('INSERT INTO ride_members(ride_id,rider_id) VALUES($1,$2)',[secondRide,rider]);
  await ledgerStage({...scope('init','0',null),groupId:secondGroupId,targetId:secondRide});
  const secondRoster=[descriptors[0],descriptors[2]];
  await pool.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',[secondGroup,devices[2],Buffer.from(pubs[2],'base64url')]);
  await pool.query('UPDATE private_mls_groups SET epoch=1,roster_count=2,roster_digest=$2 WHERE group_id=$1',[secondGroup,groupRosterDigest(secondRoster)]);
  const secondPlan=await ledgerStage({...scope('rekey','1',null),groupId:secondGroupId,targetId:secondRide});assert.ok('planId' in secondPlan);
  const secondCandidate:MlsCandidate={...revoked,candidateId:randomUUID(),planId:secondPlan.planId!,scopeKey:'ride:'+secondRide,groupId:secondGroupId,
    applicationRevision:secondPlan.applicationRevision,baseRosterDigest:groupRosterDigest(secondRoster).toString('base64url'),
    nextRosterDigest:groupRosterDigest(secondRoster).toString('base64url'),eligibleDigest:groupRosterDigest(secondRoster).toString('base64url')};
  const sc=await store.beginSubmit(actor,sponsorToken,secondCandidate);assert.ok(sc);
  assert.ok(await store.completeSubmit(actor,sponsorToken,secondCandidate,commit,null,sc.challengeId,signWith(0,candidateProof(secondCandidate,sc.challengeId,sc.nonce))));
  assert.ok(await store.beginDelivery(target,sessions[2].token,secondCandidate.candidateId,devices[2]));
  await new AccountDeletionStore().deleteRider(actor);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_groups WHERE group_id=$1',[group])).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_candidates WHERE id=$1',[secondCandidate.candidateId])).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_candidate_challenges WHERE candidate_id=$1',[secondCandidate.candidateId])).rowCount,0);
  assert.equal((await new RetentionStore().sweep()).privateMlsCandidates,0);
});
