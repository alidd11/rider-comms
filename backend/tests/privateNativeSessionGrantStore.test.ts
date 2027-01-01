import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID,sign,verify} from 'node:crypto';
import {test} from 'node:test';
import {AuthStore,sessionTokenHash,TERMS_VERSION} from '../src/authStore.ts';
import {ensureMigrated,getPool,resetDbForTests} from '../src/db.ts';
import {createPrivateNativeSessionGrantStore,nativeOpenCoreProof,type NativeOpenGrantAuthority} from '../src/privateNativeSessionGrantStore.ts';
import {createPrivateDeviceRegistry} from '../src/privateDeviceRegistry.ts';
import {RetentionStore} from '../src/retentionStore.ts';

const raw=(k:ReturnType<typeof generateKeyPairSync<'ed25519'>>['publicKey'])=>Buffer.from(k.export({format:'jwk'}).x!,'base64url');

test('staged native authority refuses disabled, absent, malformed and cross-product authorities',()=>{
  const keys=generateKeyPairSync('ed25519');
  const valid:NativeOpenGrantAuthority={audience:'com.ridercomms.app',publicKey:raw(keys.publicKey),
    async signOpenCoreGrant(wire){return sign(null,wire,keys.privateKey);}};
  assert.equal(createPrivateNativeSessionGrantStore(false,['a'],valid),undefined);
  assert.equal(createPrivateNativeSessionGrantStore(true,['a']),undefined);
  assert.equal(createPrivateNativeSessionGrantStore(true,['a'],{...valid,publicKey:Buffer.alloc(32)}),undefined);
  assert.equal(createPrivateNativeSessionGrantStore(true,['a'],{...valid,publicKey:Buffer.alloc(31)}),undefined);
  assert.equal(createPrivateNativeSessionGrantStore(true,['a'],{...valid,audience:'com.ridercomms.social.dev'} as unknown as NativeOpenGrantAuthority),undefined);
});

test('native open grant uses actual current session and exact independently verified one-use device proof; no transport authority',{skip:!process.env.DATABASE_URL},async t=>{
  await ensureMigrated();
  const pool=getPool(),auth=new AuthStore();
  const owner=randomUUID(),other=randomUUID(),device=randomUUID(),otherDevice=randomUUID(),ownerSession=auth.createTestSession(owner),alt=auth.createTestSession(owner),outsider=auth.createTestSession(other);
  const kp=generateKeyPairSync('ed25519'),otherKp=generateKeyPairSync('ed25519'),issuer=generateKeyPairSync('ed25519');
  const sessionId=randomUUID(),altSessionId=randomUUID();
  let mode:'ok'|'wrong'|'throw'|'aba'|'logout'='ok',calls=0;
  const store=createPrivateNativeSessionGrantStore(true,[owner],{audience:'com.ridercomms.app',publicKey:raw(issuer.publicKey),
    async signOpenCoreGrant(wire){
      ++calls;
      if(mode==='throw')throw Error('test unavailable');
      if(mode==='aba'){
        await pool.query('UPDATE users SET is_admin=true WHERE id=$1',[owner]);
        await pool.query('UPDATE users SET is_admin=false WHERE id=$1',[owner]);
      }
      if(mode==='logout')await pool.query('DELETE FROM account_sessions WHERE id=$1',[sessionId]);
      return sign(null,wire,mode==='wrong'?otherKp.privateKey:issuer.privateKey);
    }})!;
  t.after(async()=>{try{await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[[owner,other]]);}
    finally{await resetDbForTests();}});
  for(const [id,d,k] of [[owner,device,kp],[other,otherDevice,otherKp]] as const){
    await pool.query('INSERT INTO users(id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES($1,$1,$2,now(),$3,now())',[id,'fixture',TERMS_VERSION]);
    await pool.query('INSERT INTO private_device_identities(id,rider_id,public_key) VALUES($1,$2,$3)',[d,id,raw(k.publicKey)]);
  }
  for(const [s,id] of [[ownerSession,sessionId],[alt,altSessionId],[outsider,randomUUID()]] as const)
    await pool.query("INSERT INTO account_sessions(id,token_hash,user_id,expires_at,reauthenticated_at) VALUES($1,$2,$3,now()+interval '10 minutes',now())",[id,sessionTokenHash(s.token),s.riderId]);
  let req={deviceId:device,nonce:randomBytes(32).toString('base64url'),generation:'1',permission:'private_mls_open' as const};
  const token=ownerSession.token;
  const issue=async()=>{const ch=await store.begin(owner,token,req);assert.ok(ch);assert.equal(ch.session,sessionId);
    const c={...req,riderId:owner,session:ch.session,publicKey:ch.publicKey};
    return {ch,proof:sign(null,nativeOpenCoreProof(c,ch),kp.privateKey).toString('base64url')};};
  assert.equal(await store.begin(owner,token,{...req,permission:'private_voice_install'}),null);
  assert.equal(await store.begin(owner,token,{...req,permission:'private_mls_preview'}),null);
  assert.equal(await store.begin(owner,token,{...req,generation:'01'}),null);
  assert.equal(await store.begin(owner,token,{...req,generation:'9223372036854775808'}),null);
  assert.equal(await store.begin(owner,token,{...req,nonce:'bad'}),null);
  assert.equal(await store.begin(owner,token,{...req,deviceId:otherDevice}),null);
  assert.equal(await store.begin(other,outsider.token,{...req,deviceId:otherDevice}),null);
  assert.equal(await store.begin(owner,outsider.token,req),null);
  const first=await issue();
  assert.equal(await store.complete(owner,alt.token,req,first.ch.challengeId,first.proof),null);
  assert.equal(await store.complete(owner,token,{...req,generation:'2'},first.ch.challengeId,first.proof),null);
  const results=await Promise.all([store.complete(owner,token,req,first.ch.challengeId,first.proof),store.complete(owner,token,req,first.ch.challengeId,first.proof)]);
  const good=results.find(Boolean);assert.ok(good);assert.equal(results.filter(Boolean).length,1);assert.equal(calls,1);
  assert.equal(good.transportAvailable,false);
  const wire=Buffer.from(good.envelope,'base64url'),fields=JSON.parse(wire.toString('utf8')) as string[];
  assert.deepEqual(fields.slice(0,9),['btslabs:private-native-session-grant:v1','com.ridercomms.app',owner,device,raw(kp.publicKey).toString('base64url'),req.nonce,sessionId,'1','private_mls_open']);
  assert.ok(+fields[10]>+fields[9]&&+fields[10]-+fields[9]<=60);
  assert.ok(verify(null,wire,issuer.publicKey,Buffer.from(good.signature,'base64url')));
  req={...req,nonce:randomBytes(32).toString('base64url'),generation:'2'};
  const bad=await issue();assert.equal(await store.complete(owner,token,req,bad.ch.challengeId,randomBytes(64).toString('base64url')),null);
  assert.equal(await store.complete(owner,token,req,bad.ch.challengeId,bad.proof),null);
  for(const nextMode of ['wrong','throw','aba'] as const){
    mode=nextMode;const attempt=await issue();assert.equal(await store.complete(owner,token,req,attempt.ch.challengeId,attempt.proof),null);
  }
  mode='ok';const expired=await issue();await pool.query("UPDATE private_native_open_challenges SET expires_at=now()-interval '1 second' WHERE device_id=$1",[device]);
  assert.equal(await store.complete(owner,token,req,expired.ch.challengeId,expired.proof),null);
  const sweep=await new RetentionStore().sweep();assert.ok(sweep.privateNativeOpenChallenges>=1);
  const replaced=await issue(),replacement=await issue();assert.equal(await store.complete(owner,token,req,replaced.ch.challengeId,replaced.proof),null);
  mode='logout';assert.equal(await store.complete(owner,token,req,replacement.ch.challengeId,replacement.proof),null);
  assert.equal(await store.begin(owner,token,req),null);
  const ch=await store.begin(owner,alt.token,req);assert.ok(ch);
  assert.equal(await createPrivateDeviceRegistry([owner]).revoke(owner,alt.token,device),true);
  assert.equal((await pool.query('SELECT 1 FROM private_native_open_challenges WHERE device_id=$1',[device])).rowCount,0);
  assert.equal(await store.begin(owner,alt.token,req),null);
});
