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
import { metadataReceiptTranscript,promotionProof,receiptDeliveryProof } from '../src/privateMlsPromotionStore.ts';
import { committedMetadataScopeDigest,committedMetadataScopeProof,type CommittedMetadataScope } from '../src/privateMlsCommittedScope.ts';
import { privateMlsEligibilityDigest } from '../src/privateMlsEligibility.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';
import { RetentionStore } from '../src/retentionStore.ts';

const hash=(b:Buffer)=>createHash('sha256').update(b).digest('base64url');
test('promotion signer absent means staged store cannot be constructed',()=>{
  assert.equal(createPrivateDeviceRegistry(['a'],undefined,true,true).promotion,undefined);
  assert.equal(createPrivateDeviceRegistry(['a'],undefined,false,true,{keyId:'test',publicKey:Buffer.alloc(32),async signMetadata(){throw Error('not available');}}).promotion,undefined);
});
test('atomic accepted ordering metadata and separately signed role-bound receipts; no transport or MLS claim',{skip:!process.env.DATABASE_URL},async t=>{
  await ensureMigrated();const pool=getPool(),authStore=new AuthStore();
  const ids=Array.from({length:4},()=>randomUUID()),devices=ids.map(()=>randomUUID()),sessions=ids.map(id=>authStore.createTestSession(id));
  const [actor,peer,target,outsider]=ids,keys=ids.map(()=>generateKeyPairSync('ed25519')),pubs=keys.map(k=>k.publicKey.export({format:'jwk'}).x!);
  const alt=authStore.createTestSession(target),ride=randomUUID(),groupId=randomBytes(32).toString('base64url'),group=Buffer.from(groupId,'base64url');
  const members=ids.slice(0,3).map((riderId,i)=>({riderId,deviceId:devices[i],publicKey:pubs[i]})),base=members.slice(0,2);
  const packages=new Set<string>(),metaKey=generateKeyPairSync('ed25519');let signerMode:'ok'|'throw'|'invalid'|'mutate'='ok';
  const now=Math.floor(Date.now()/1000);
  t.after(async()=>{try{
    await pool.query('DELETE FROM rides WHERE id=$1',[ride]);await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM private_key_package_digests WHERE digest=ANY($1::bytea[])',[[...packages].map(p=>Buffer.from(p,'base64url'))]);
  }finally{await resetDbForTests();}});
  for(let i=0;i<ids.length;i++){
    await pool.query('INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,$2,now(),$3,now())',[ids[i],'fixture',TERMS_VERSION]);
    await pool.query('INSERT INTO private_device_identities(id,rider_id,public_key) VALUES($1,$2,$3)',[devices[i],ids[i],Buffer.from(pubs[i],'base64url')]);
  }
  for(const s of [...sessions,alt])await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(s.token),s.riderId]);
  await pool.query('INSERT INTO rides(id,created_by,created_at) VALUES($1,$2,$3)',[ride,actor,Date.now()]);
  for(const id of ids.slice(0,3))await pool.query('INSERT INTO ride_members(ride_id,rider_id) VALUES($1,$2)',[ride,id]);
  const registry=createPrivateDeviceRegistry(ids,{bindEpoch:bindStoredGroupEpoch,async validatePackage(raw,owner){
    return packages.has(hash(raw))&&owner.deviceId===devices[2]?{notBefore:now-1,notAfter:now+400}:null;
  }},true,true,{keyId:'synthetic-metadata-key',publicKey:Buffer.from(metaKey.publicKey.export({format:'jwk'}).x!,'base64url'),async signMetadata(wire){
    if(signerMode==='throw')throw Error('fixture signer unavailable');
    if(signerMode==='invalid')return randomBytes(64);
    if(signerMode==='mutate'){await pool.query('UPDATE users SET is_admin=true WHERE id=$1',[peer]);await pool.query('UPDATE users SET is_admin=false WHERE id=$1',[peer]);}
    return sign(null,wire,metaKey.privateKey);
  }});
  const ledger=registry.groupLedger!,pkg=registry.keyPackages!,store=registry.candidates!,promotion=registry.promotion!,token=sessions[0].token;
  const signed=(i:number,wire:Buffer)=>sign(null,wire,keys[i].privateKey).toString('base64url');
  async function ledgerStage(operation:'init'|'add'|'rekey',baseEpoch=operation==='init'?'0':'1'){
    const request={operation,kind:'ride' as const,targetId:ride,deviceId:devices[0],groupId,baseEpoch,
      targetDeviceId:operation==='add'?devices[2]:null},ch=await ledger.begin(actor,token,request);assert.ok(ch);
    const result=await ledger.complete(actor,token,{...request,challengeId:ch.challengeId,signature:signed(0,
      groupLedgerTranscript(actor,request,ch.scopeKey,ch.baseDigest,ch.nextDigest,ch.eligibleDigest,ch.applicationRevision,ch.challengeId,ch.nonce))});
    assert.ok(result);return result;
  }
  await ledgerStage('init');
  // Synthetic already-existing parent epoch to cover retained Commit verifier.
  await pool.query('INSERT INTO private_mls_group_members(group_id,device_id,public_key) VALUES($1,$2,$3)',[group,devices[1],Buffer.from(pubs[1],'base64url')]);
  await pool.query('UPDATE private_mls_groups SET epoch=1,roster_count=2,roster_digest=$2 WHERE group_id=$1',[group,groupRosterDigest(base)]);
  async function prepare(){
    const stage=await ledgerStage('add');assert.ok('planId' in stage);
    const packageWire=randomBytes(40),packageDigest=hash(packageWire);packages.add(packageDigest);
    async function packageStep(operation:'publish'|'claim'){
      const i=operation==='publish'?2:0,s={operation,kind:'ride' as const,contextId:ride,groupId,baseEpoch:'1',
        publisherRiderId:target,publisherDeviceId:devices[2],claimantRiderId:actor,claimantDeviceId:devices[0],digest:packageDigest};
      const ch=await pkg.begin(ids[i],sessions[i].token,s);assert.ok(ch);
      const result=await pkg.complete(ids[i],sessions[i].token,{...s,planId:ch.planId,applicationRevision:ch.applicationRevision,challengeId:ch.challengeId,
        signature:signed(i,keyPackageTranscript(s,ids[i],ch.challengeId,ch.nonce,ch.planId,ch.applicationRevision)),
        ...(operation==='publish'?{keyPackage:packageWire.toString('base64url')}:{})});assert.ok(result);return result;
    }
    await packageStep('publish');const claim=await packageStep('claim');assert.ok('receiptId' in claim);
    const commit=randomBytes(80),welcome=randomBytes(88),candidate:MlsCandidate={candidateId:randomUUID(),planId:stage.planId!,scopeKey:'ride:'+ride,groupId,
      baseEpoch:'1',nextEpoch:'2',applicationRevision:stage.applicationRevision,actorRiderId:actor,actorDeviceId:devices[0],operation:'add',targetDeviceId:devices[2],
      baseRosterDigest:groupRosterDigest(base).toString('base64url'),nextRosterDigest:groupRosterDigest(members).toString('base64url'),
      eligibleDigest:groupRosterDigest(members).toString('base64url'),contextDigest:hash(randomBytes(32)),commitDigest:hash(commit),commitBytes:commit.length,
      welcomeDigest:hash(welcome),welcomeBytes:welcome.length,claimReceiptId:claim.receiptId!,keyPackageDigest:packageDigest};
    const ch=await store.beginSubmit(actor,token,candidate);assert.ok(ch);
    assert.ok(await store.completeSubmit(actor,token,candidate,commit,welcome,ch.challengeId,signed(0,candidateProof(candidate,ch.challengeId,ch.nonce))));
    assert.equal(await promotion.beginPromotion(actor,token,candidate.candidateId),null);
    for(const i of [1,2]){
      const d=await store.beginDelivery(ids[i],sessions[i].token,candidate.candidateId,devices[i]);assert.ok(d?.role);
      assert.ok(await store.completeDelivery(ids[i],sessions[i].token,candidate.candidateId,devices[i],d.challengeId,signed(i,
        candidateDeliveryProof(d.candidateDigest,ids[i],devices[i],d.role,d.challengeId,d.nonce))));
      const a=await store.beginAck(ids[i],sessions[i].token,candidate.candidateId,devices[i]);assert.ok(a?.role&&a.payloadDigest);
      const ack:MlsAck={riderId:ids[i],deviceId:devices[i],role:a.role,candidateDigest:a.candidateDigest,payloadDigest:a.payloadDigest,contextDigest:a.contextDigest,challengeId:a.challengeId,nonce:a.nonce};
      const transcript=ackTranscript(candidate,ack,{deviceId:devices[i],role:a.role});assert.ok(transcript);
      const result=await store.completeAck(ids[i],sessions[i].token,candidate.candidateId,ack,signed(i,transcript));assert.ok(result);
      assert.equal(result.allRequiredProofsRecorded,i===2);
      if(i===1)assert.equal(await promotion.beginPromotion(actor,token,candidate.candidateId),null);
    }
    return {candidate,commit,welcome};
  }
  let fixture=await prepare();
  const claimExpiry=(await pool.query('SELECT expires_at FROM private_mls_claim_receipts WHERE id=$1',[fixture.candidate.claimReceiptId])).rows[0].expires_at;
  await pool.query("UPDATE private_mls_claim_receipts SET expires_at=now()-interval '1 second' WHERE id=$1",[fixture.candidate.claimReceiptId]);
  assert.equal(await promotion.beginPromotion(actor,token,fixture.candidate.candidateId),null);
  await pool.query('UPDATE private_mls_claim_receipts SET expires_at=$1 WHERE id=$2',[claimExpiry,fixture.candidate.claimReceiptId]); // synthetic fixture only
  let ch=await promotion.beginPromotion(actor,token,fixture.candidate.candidateId);assert.ok(ch);
  // Current account eligibility returns to identical roster; old proofs
  // cannot be promoted after monotonic access-generation ABA.
  await pool.query('UPDATE users SET terms_accepted_at=NULL WHERE id=$1',[target]);
  await pool.query('UPDATE users SET terms_accepted_at=now() WHERE id=$1',[target]);
  assert.equal(await promotion.completePromotion(actor,token,fixture.candidate.candidateId,ch.challengeId,
    signed(0,promotionProof(fixture.candidate,ch.ackDigest,ch.challengeId,ch.nonce))),null);
  fixture=await prepare();ch=await promotion.beginPromotion(actor,token,fixture.candidate.candidateId);assert.ok(ch);
  await pool.query("UPDATE private_mls_candidates SET expires_at=now()-interval '1 second' WHERE id=$1",[fixture.candidate.candidateId]);
  assert.equal(await promotion.completePromotion(actor,token,fixture.candidate.candidateId,ch.challengeId,signed(0,promotionProof(fixture.candidate,ch.ackDigest,ch.challengeId,ch.nonce))),null);
  await pool.query("UPDATE private_mls_epoch_plans SET expires_at=now()-interval '1 second' WHERE id=$1",[fixture.candidate.planId]);
  fixture=await prepare();const {candidate,commit,welcome}=fixture,id=candidate.candidateId;
  assert.equal(await promotion.beginPromotion(peer,sessions[1].token,id),null);
  const original=(await pool.query('SELECT signature FROM private_mls_candidate_acks WHERE candidate_id=$1 AND device_id=$2',[id,devices[1]])).rows[0].signature;
  await pool.query('UPDATE private_mls_candidate_acks SET signature=$1 WHERE candidate_id=$2 AND device_id=$3',[randomBytes(64),id,devices[1]]);
  assert.equal(await promotion.beginPromotion(actor,token,id),null); // do not trust a stored proof count
  await pool.query('UPDATE private_mls_candidate_acks SET signature=$1 WHERE candidate_id=$2 AND device_id=$3',[original,id,devices[1]]);
  await pool.query('UPDATE private_mls_candidates SET commit_payload=$1 WHERE id=$2',[randomBytes(commit.length),id]);
  assert.equal(await promotion.beginPromotion(actor,token,id),null);
  await pool.query('UPDATE private_mls_candidates SET commit_payload=$1 WHERE id=$2',[commit,id]);
  ch=await promotion.beginPromotion(actor,token,id);assert.ok(ch);
  assert.equal(await promotion.completePromotion(actor,token,id,ch.challengeId,signed(1,promotionProof(candidate,ch.ackDigest,ch.challengeId,ch.nonce))),null);
  ch=await promotion.beginPromotion(actor,token,id);assert.ok(ch);
  const signature=signed(0,promotionProof(candidate,ch.ackDigest,ch.challengeId,ch.nonce));
  // Forced post-archive roster mutation failure rolls back the whole metadata
  // transition (including proof consumption), then exact proof can retry.
  await pool.query(`CREATE FUNCTION test_mls_promotion_rollback() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.group_id='\\x${group.toString('hex')}'::bytea AND NEW.epoch=2 THEN RAISE EXCEPTION 'fixture rollback'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER test_mls_promotion_rollback BEFORE UPDATE ON private_mls_groups FOR EACH ROW EXECUTE FUNCTION test_mls_promotion_rollback()`);
  try{
    await assert.rejects(promotion.completePromotion(actor,token,id,ch.challengeId,signature));
    assert.equal((await pool.query('SELECT 1 FROM private_mls_accepted_transitions WHERE id=$1',[id])).rowCount,0);
    assert.equal((await pool.query('SELECT epoch::text FROM private_mls_groups WHERE group_id=$1',[group])).rows[0].epoch,'1');
  }finally{await pool.query('DROP TRIGGER test_mls_promotion_rollback ON private_mls_groups; DROP FUNCTION test_mls_promotion_rollback()');}
  const attempts=await Promise.allSettled([promotion.completePromotion(actor,token,id,ch.challengeId,signature),promotion.completePromotion(actor,token,id,ch.challengeId,signature)]);
  const accepted=attempts.filter(x=>x.status==='fulfilled'&&x.value!==null);
  assert.equal(accepted.length,1);
  const result=accepted[0];assert.ok(result.status==='fulfilled'&&result.value);
  assert.equal(result.value.liveEpoch,'2');assert.equal(result.value.receiptSigned,false);assert.equal(result.value.transportAvailable,false);
  assert.equal(await promotion.completePromotion(actor,token,id,ch.challengeId,signature),null);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_candidates WHERE id=$1',[id])).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_claim_receipts WHERE id=$1',[candidate.claimReceiptId])).rowCount,0);
  const current=(await pool.query('SELECT epoch::text,roster_count,roster_digest,epoch_eligibility_generation_digest FROM private_mls_groups WHERE group_id=$1',[group])).rows[0];
  assert.equal(current.epoch,'2');assert.equal(current.roster_count,3);assert.deepEqual(current.roster_digest,groupRosterDigest(members));
  assert.deepEqual(current.epoch_eligibility_generation_digest,await privateMlsEligibilityDigest(pool,members));
  await assert.rejects(pool.query('UPDATE private_mls_accepted_transitions SET expires_at=now() WHERE id=$1',[id]),/immutable/);
  assert.equal(await promotion.beginReceipt(outsider,sessions[3].token,id,devices[3]),null);
  const receiptChallenge=(i:number)=>promotion.beginReceipt(ids[i],sessions[i].token,id,devices[i]);
  async function completeReceipt(i:number,c:NonNullable<Awaited<ReturnType<typeof receiptChallenge>>>,bearer=sessions[i].token){
    return promotion.completeReceipt(ids[i],bearer,id,devices[i],c.challengeId,signed(i,receiptDeliveryProof(id,c.candidateDigest,ids[i],devices[i],c.role,c.challengeId,c.nonce)));
  }
  let rch=await receiptChallenge(0);assert.ok(rch);signerMode='throw';
  assert.equal(await completeReceipt(0,rch),null);assert.equal(await completeReceipt(0,rch),null);
  rch=await receiptChallenge(0);assert.ok(rch);signerMode='invalid';assert.equal(await completeReceipt(0,rch),null);
  signerMode='ok';
  let staleScopeAttempt:(()=>Promise<unknown>)|undefined;
  for(const i of [0,1,2]){
    const challenge=await receiptChallenge(i);assert.ok(challenge);
    if(i===2)assert.equal(await completeReceipt(i,challenge,alt.token),null);
    const delivered=await completeReceipt(i,challenge);assert.ok(delivered);
    assert.equal(delivered.transportAvailable,false);
    assert.equal(delivered.receipt.role,i===0?'sponsor':i===1?'commit':'welcome');
    assert.equal(delivered.payload,(i===2?welcome:commit).toString('base64url'));
    assert.equal(delivered.receipt.deviceId,devices[i]);
    assert.equal(verify(null,metadataReceiptTranscript(delivered.receipt),metaKey.publicKey,Buffer.from(delivered.signature,'base64url')),true);
    assert.equal(verify(null,metadataReceiptTranscript({...delivered.receipt,deviceId:devices[(i+1)%3]}),metaKey.publicKey,Buffer.from(delivered.signature,'base64url')),false);
    assert.equal(delivered.baseRoster.length,2);assert.equal(delivered.nextRoster.length,3);assert.equal(delivered.independentProofs.length,2);
    // Distinct current-committed-metadata proof, reconstructed from the
    // independently signed recipient receipt and its exact verified roster.
    const request={audience:'com.ridercomms.app',purpose:'private_mls_committed_metadata',
      nativeNonce:randomBytes(32).toString('base64url'),nativeGeneration:'1'} as const;
    const sessionId=(await pool.query('SELECT id FROM account_sessions WHERE token_hash=$1',[sessionTokenHash(sessions[i].token)])).rows[0].id;
    const receipt=delivered.receipt;
    const scope:CommittedMetadataScope={audience:request.audience,purpose:request.purpose,riderId:ids[i],deviceId:devices[i],publicKey:pubs[i],sessionId,
      transitionId:id,candidateDigest:receipt.candidateDigest,scopeKey:receipt.scopeKey,groupId:receipt.groupId,epoch:receipt.nextEpoch,
      applicationRevision:receipt.applicationRevision,eligibilityGenerationDigest:receipt.eligibilityGenerationDigest,rosterDigest:receipt.nextRosterDigest,
      eligibleDigest:receipt.eligibleDigest,contextDigest:receipt.contextDigest,roster:[...delivered.nextRoster].sort((a,b)=>a.deviceId<b.deviceId?-1:1),
      recipientRole:receipt.role,receiptDigest:createHash('sha256').update(metadataReceiptTranscript(receipt)).update(Buffer.from(delivered.signature,'base64url')).digest('base64url'),
      nativeNonce:request.nativeNonce,nativeGeneration:request.nativeGeneration,metadataExpiresAt:receipt.expiresAt};
    const scopeBegin=(r:unknown=request)=>promotion.beginCommittedMetadataScope(ids[i],sessions[i].token,id,devices[i],r,receipt,delivered.signature);
    const scopeComplete=(c:NonNullable<Awaited<ReturnType<typeof scopeBegin>>>,proof=scope,session=sessions[i].token,r:unknown=request)=>
      promotion.completeCommittedMetadataScope(ids[i],session,id,devices[i],r,receipt,delivered.signature,c.challengeId,
        signed(i,committedMetadataScopeProof(proof,c.challengeId,c.challenge,c.expiresAt)));
    assert.equal(await scopeBegin({...request,purpose:'private_voice_install'}),null);
    assert.equal(await scopeBegin({...request,purpose:'private_mls_preview'}),null);
    assert.equal(await scopeBegin({...request,audience:'com.ridercomms.social.dev'}),null);
    assert.equal(await scopeBegin({...request,nativeGeneration:'01'}),null);
    assert.equal(await scopeBegin({...request,nativeGeneration:'9223372036854775808'}),null);
    assert.equal(await scopeBegin({...request,nativeNonce:'malformed'}),null);
    assert.equal(await scopeBegin(null),null);assert.equal(await scopeBegin({}),null);
    assert.equal(await scopeBegin({...request,unknown:'extra'}),null);
    assert.equal(await promotion.beginCommittedMetadataScope(ids[i],sessions[i].token,id,devices[i],request,{...receipt,contextDigest:hash(randomBytes(32))},delivered.signature),null);
    assert.equal(await promotion.beginCommittedMetadataScope(ids[i],sessions[i].token,id,devices[i],request,receipt,randomBytes(64).toString('base64url')),null);
    assert.equal(await promotion.beginCommittedMetadataScope(ids[i],sessions[i].token,randomUUID(),devices[i],request,receipt,delivered.signature),null);
    assert.equal(await promotion.beginCommittedMetadataScope(ids[i],sessions[i].token,id,devices[i],request,{...receipt,extra:'x'} as typeof receipt,delivered.signature),null);
    const reusedAuthority=createPrivateDeviceRegistry(ids,undefined,true,true,{keyId:receipt.keyId,publicKey:Buffer.from(pubs[i],'base64url'),async signMetadata(wire){return sign(null,wire,keys[i].privateKey);}}).promotion!;
    assert.equal(await reusedAuthority.beginCommittedMetadataScope(ids[i],sessions[i].token,id,devices[i],request,receipt,signed(i,metadataReceiptTranscript(receipt))),null);
    let lookup=await scopeBegin();assert.ok(lookup);
    assert.equal(lookup.bindingDigest,committedMetadataScopeDigest(scope).toString('base64url'));
    assert.equal(lookup.transportAvailable,false);assert.equal('scope' in lookup,false);
    if(i===2)assert.equal(await scopeComplete(lookup,scope,alt.token),null);
    // Mismatched native generation must not consume this challenge.
    assert.equal(await scopeComplete(lookup,scope,sessions[i].token,{...request,nativeGeneration:'2'}),null);
    // Tampered scope signature consumes its own challenge but cannot issue a result.
    assert.equal(await scopeComplete(lookup,{...scope,epoch:'999'}),null);
    assert.equal(await scopeComplete(lookup),null);
    lookup=await scopeBegin();assert.ok(lookup);
    const verified=await scopeComplete(lookup);assert.ok(verified);
    assert.deepEqual(verified.scope,scope);
    assert.equal(verified.transportAvailable,false);assert.equal(verified.nativeInstallationVerified,false);
    assert.equal(await scopeComplete(lookup),null);
    lookup=await scopeBegin();assert.ok(lookup);
    const activeLookup=lookup;
    if(i===0)staleScopeAttempt=()=>scopeComplete(activeLookup);
    else {
      await pool.query("UPDATE private_committed_scope_challenges SET expires_at=now()-interval '1 second' WHERE device_id=$1",[devices[i]]);
      assert.equal(await scopeComplete(lookup),null);
    }
  }
  rch=await receiptChallenge(2);assert.ok(rch);
  signerMode='mutate';
  assert.equal(await completeReceipt(2,rch),null);assert.equal(await receiptChallenge(2),null);
  assert.ok(staleScopeAttempt);assert.equal(await staleScopeAttempt(),null);
  assert.equal((await new RetentionStore().sweep()).privateCommittedScopeChallenges,2);
  signerMode='ok';
  // Recover metadata ordering under a fresh rekey plan at epoch 2, with
  // no Welcome or claim receipt. No operational transport is ever granted.
  const rekey=await ledgerStage('rekey','2');assert.ok('planId' in rekey);
  const nextCommit=randomBytes(64),second:MlsCandidate={...candidate,candidateId:randomUUID(),planId:rekey.planId!,baseEpoch:'2',nextEpoch:'3',
    applicationRevision:rekey.applicationRevision,operation:'rekey',targetDeviceId:null,baseRosterDigest:groupRosterDigest(members).toString('base64url'),
    contextDigest:hash(randomBytes(32)),commitDigest:hash(nextCommit),commitBytes:nextCommit.length,welcomeDigest:null,welcomeBytes:null,claimReceiptId:null,keyPackageDigest:null};
  const sc=await store.beginSubmit(actor,token,second);assert.ok(sc);
  assert.ok(await store.completeSubmit(actor,token,second,nextCommit,null,sc.challengeId,signed(0,candidateProof(second,sc.challengeId,sc.nonce))));
  for(const i of [1,2]){
    const d=await store.beginDelivery(ids[i],sessions[i].token,second.candidateId,devices[i]);assert.ok(d?.role==='commit');
    assert.ok(await store.completeDelivery(ids[i],sessions[i].token,second.candidateId,devices[i],d.challengeId,signed(i,candidateDeliveryProof(d.candidateDigest,ids[i],devices[i],d.role,d.challengeId,d.nonce))));
    const a=await store.beginAck(ids[i],sessions[i].token,second.candidateId,devices[i]);assert.ok(a?.role&&a.payloadDigest);
    const ack:MlsAck={riderId:ids[i],deviceId:devices[i],role:a.role,candidateDigest:a.candidateDigest,payloadDigest:a.payloadDigest,contextDigest:a.contextDigest,challengeId:a.challengeId,nonce:a.nonce};
    const aw=ackTranscript(second,ack,{deviceId:devices[i],role:'commit'});assert.ok(aw);
    assert.ok(await store.completeAck(ids[i],sessions[i].token,second.candidateId,ack,signed(i,aw)));
  }
  const pc=await promotion.beginPromotion(actor,token,second.candidateId);assert.ok(pc);
  const secondResult=await promotion.completePromotion(actor,token,second.candidateId,pc.challengeId,signed(0,promotionProof(second,pc.ackDigest,pc.challengeId,pc.nonce)));assert.ok(secondResult);
  assert.equal(secondResult.liveEpoch,'3');assert.equal(secondResult.transportAvailable,false);
  // Older accepted receipt cannot be fetched at a newer epoch; bounded
  // retention deletes first archive while preserving later one.
  assert.equal(await receiptChallenge(0),null);
  assert.ok(staleScopeAttempt);assert.equal(await staleScopeAttempt(),null);
  assert.ok(new Date(secondResult.expiresAt).getTime()>new Date(result.value.expiresAt).getTime()+1);
  assert.equal((await new RetentionStore().sweep(new Date(result.value.expiresAt).getTime()+1)).privateMlsAcceptedTransitions,1);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_accepted_transitions WHERE id=$1',[id])).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_accepted_transitions WHERE id=$1',[second.candidateId])).rowCount,1);
  // Account deletion of any historical device erases the whole opaque archive
  // and associated recipient proof metadata, not just its one roster row.
  await new AccountDeletionStore().deleteRider(peer);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_accepted_transitions WHERE id=$1',[second.candidateId])).rowCount,0);
  assert.equal((await pool.query('SELECT 1 FROM private_mls_accepted_rosters WHERE transition_id=$1',[second.candidateId])).rowCount,0);
  assert.equal((await new RetentionStore().sweep()).privateMlsAcceptedTransitions,0);
});
