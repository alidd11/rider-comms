import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { test } from 'node:test';
import { AuthStore, sessionTokenHash, TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { createPrivateDeviceRegistry, registrationTranscript } from '../src/privateDeviceRegistry.ts';
import { createPrivateDeviceSponsorshipForTests, sponsorshipComparison, sponsorshipTranscript, type SponsorEnvelope } from '../src/privateDeviceSponsorship.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';

function fixtureKey() {
  const pair=generateKeyPairSync('ed25519');
  return {key:pair.publicKey.export({format:'jwk'}).x!, sign:(msg:Buffer)=>sign(null,msg,pair.privateKey).toString('base64url')};
}
test('staged sponsorship shares no authority: real PG duel proofs, replay, races, sessions, cap, expiry and deletion', {skip:!process.env.DATABASE_URL}, async(t)=>{
  await ensureMigrated(); const db=getPool();
  const rider=randomUUID(), other=randomUUID(), auth=new AuthStore();
  t.after(async()=>{try {await db.query('DELETE FROM users WHERE id=ANY($1::text[])',[[rider,other]]);} finally {await resetDbForTests();}});
  const target=auth.createTestSession(rider), sponsor=auth.createTestSession(rider), third=auth.createTestSession(rider), outsider=auth.createTestSession(other);
  await db.query(`INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,'!',now(),$3,now()),($2,$2,'!',now(),$3,now())`,[rider,other,TERMS_VERSION]);
  for(const sess of [target,sponsor,third,outsider]) await db.query(`INSERT INTO account_sessions(id,user_id,token_hash,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '1 hour',now())`,[randomUUID(),sess.riderId,sessionTokenHash(sess.token)]);
  const registry=createPrivateDeviceRegistry([rider,other]);
  const service=createPrivateDeviceSponsorshipForTests({testOnly:true,pilotRiderIds:[rider,other]});
  const sponsorKey=fixtureKey();
  {
    const begin=await registry.begin(rider,sponsor.token); assert.ok(begin);
    const registered=await registry.complete(rider,sponsor.token,{publicKey:sponsorKey.key,signature:sponsorKey.sign(registrationTranscript(rider,begin.challenge,sponsorKey.key))}); assert.ok(registered);
    const sponsorId=registered.id;
    const request=(targetKey:string,audience='rider-comms')=>({audience,sponsorDeviceId:sponsorId,targetPublicKey:targetKey});
    const full=async(key=fixtureKey())=>{
      const start=await service.begin(rider,target.token,request(key.key)); assert.ok(start);
      assert.equal(await service.bindSponsor(rider,target.token,start.requestId),null);
      assert.equal(await service.bindSponsor(other,outsider.token,start.requestId),null);
      const e=await service.bindSponsor(rider,sponsor.token,start.requestId); assert.ok(e);
      assert.equal(await service.bindSponsor(rider,third.token,start.requestId),null);
      assert.deepEqual(await service.targetChallenge(rider,target.token,start.requestId),e);
      assert.equal(await service.targetChallenge(rider,third.token,start.requestId),null);
      const proof={requestId:e.requestId,targetSignature:key.sign(sponsorshipTranscript(e,'target')),sponsorSignature:sponsorKey.sign(sponsorshipTranscript(e,'sponsor')),independentComparison:sponsorshipComparison(e)};
      return {e,key,proof};
    };
    assert.equal(await service.begin(rider,target.token,request(fixtureKey().key,'social')),null);
    assert.equal(await service.begin(rider,target.token,request(sponsorKey.key)),null);
    assert.equal(await service.begin(other,outsider.token,request(fixtureKey().key)),null);
    const invalid=await full();
    assert.equal(await service.complete(rider,third.token,invalid.proof),null);
    assert.equal(await service.complete(rider,target.token,{...invalid.proof,independentComparison:'0'.repeat(64)}),null);
    assert.equal(await service.complete(rider,target.token,invalid.proof),null,'wrong digest consumed exact target challenge');
    for(const [field,value] of [['audience','social'],['nonce','0'.repeat(43)],['targetDeviceId',randomUUID()],['targetPublicKey',fixtureKey().key],['sponsorSessionId',randomUUID()],['expiry',new Date(0).toISOString()]] as const){
      const f=await full(); const changed={...f.e,[field]:value} as SponsorEnvelope;
      const bad={...f.proof,targetSignature:f.key.sign(sponsorshipTranscript(changed,'target'))};
      assert.equal(await service.complete(rider,target.token,bad),null);
    }
    let f=await full();
    await db.query(`UPDATE account_sessions SET reauthenticated_at=now()-interval '10 minutes' WHERE token_hash=$1`,[sessionTokenHash(sponsor.token)]);
    assert.equal(await service.complete(rider,target.token,f.proof),null);
    await db.query('UPDATE account_sessions SET reauthenticated_at=now() WHERE token_hash=$1',[sessionTokenHash(sponsor.token)]);
    f=await full();
    assert.equal(await service.complete(rider,target.token,{...f.proof,sponsorSignature:f.key.sign(sponsorshipTranscript(f.e,'sponsor'))}),null,'target key cannot impersonate sponsor');
    const pending=await service.begin(rider,target.token,request(fixtureKey().key)); assert.ok(pending);
    assert.ok(await service.bindSponsor(rider,third.token,pending.requestId));
    await db.query('DELETE FROM account_sessions WHERE token_hash=$1',[sessionTokenHash(third.token)]);
    assert.equal(await service.targetChallenge(rider,target.token,pending.requestId),null,'revoked sponsor session removes challenge');
    await db.query(`INSERT INTO account_sessions(id,user_id,token_hash,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '1 hour',now())`,[randomUUID(),rider,sessionTokenHash(third.token)]);
    f=await full();
    await db.query("UPDATE private_device_sponsor_ceremonies SET expires_at=now()-interval '1 second' WHERE id=$1",[f.e.requestId]);
    assert.equal(await service.complete(rider,target.token,f.proof),null);
    const starts=await Promise.all([service.begin(rider,target.token,request(fixtureKey().key)),service.begin(rider,third.token,request(fixtureKey().key))]);
    assert.equal(starts.filter(Boolean).length,1);
    await db.query('DELETE FROM private_device_sponsor_ceremonies WHERE rider_id=$1 AND proven_at IS NULL',[rider]);
    f=await full();
    const results=await Promise.all([service.complete(rider,target.token,f.proof),service.complete(rider,target.token,f.proof)]);
    assert.equal(results.filter(Boolean).length,1);
    assert.deepEqual(results.find(Boolean),{candidateDeviceId:f.e.targetDeviceId,verifiedProof:true,transportAvailable:false,registered:false});
    assert.equal((await registry.list(rider,sponsor.token))?.length,1,'candidate never enters active directory');
    assert.equal(await registry.begin(rider,target.token),null,'bootstrap stays first-ever');
    for(let n=0;n<2;n++){f=await full(); assert.ok(await service.complete(rider,target.token,f.proof));}
    assert.equal(await service.begin(rider,target.token,request(fixtureKey().key)),null,'device cap includes staged proof candidates');
    await db.query("UPDATE private_device_sponsor_ceremonies SET expires_at=now()-interval '1 second' WHERE id=(SELECT id FROM private_device_sponsor_ceremonies WHERE rider_id=$1 LIMIT 1)",[rider]);
    f=await full();
    assert.equal(await registry.revoke(rider,sponsor.token,sponsorId),true);
    assert.equal(await service.complete(rider,target.token,f.proof),null,'revoked sponsor denied');
    assert.equal(await service.begin(rider,target.token,request(fixtureKey().key)),null,'all devices lost never bypassed');
    assert.equal((await db.query('SELECT 1 FROM private_device_sponsor_ceremonies WHERE rider_id=$1',[rider])).rowCount,0,'revocation clears all sponsored candidates');
    const otherKey=fixtureKey(), otherBootstrap=await registry.begin(other,outsider.token); assert.ok(otherBootstrap);
    const otherDevice=await registry.complete(other,outsider.token,{publicKey:otherKey.key,signature:otherKey.sign(registrationTranscript(other,otherBootstrap.challenge,otherKey.key))}); assert.ok(otherDevice);
    const otherRequest=await service.begin(other,outsider.token,{audience:'rider-comms',sponsorDeviceId:otherDevice.id,targetPublicKey:fixtureKey().key}); assert.ok(otherRequest);
    await new AccountDeletionStore().deleteRider(other);
    assert.equal((await db.query('SELECT 1 FROM private_device_sponsor_ceremonies WHERE rider_id=$1',[other])).rowCount,0,'account deletion cascades pending ceremony');
    await new AccountDeletionStore().deleteRider(rider);
    assert.equal((await db.query('SELECT 1 FROM private_device_sponsor_ceremonies WHERE rider_id=$1',[rider])).rowCount,0);
    assert.equal(await service.complete(rider,target.token,f.proof),null);
  }
});
