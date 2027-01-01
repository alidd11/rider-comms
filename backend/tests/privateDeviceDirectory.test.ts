import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { AuthStore, sessionTokenHash, TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { createPrivateDeviceRegistry, directoryTranscript, registrationTranscript } from '../src/privateDeviceRegistry.ts';
import { createApp } from '../src/server.ts';
import { RetentionStore } from '../src/retentionStore.ts';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';

const common = {rateLimitStore:{async consume(){return {allowed:true,retryAfterSeconds:1};}},
  socialActivityStore:{async touch(){},async getFriendActivity(){return [];}}};
const root='/auth/private-devices/directory';
async function start(app:ReturnType<typeof createApp>) {
  app.listen(0,'127.0.0.1'); await once(app,'listening');
  const address=app.address(); assert(address && typeof address!=='string');
  return (token:string, path:string, body:unknown) => fetch('http://127.0.0.1:'+address.port+root+path,{
    method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),
  });
}
const close=(app:ReturnType<typeof createApp>)=>new Promise<void>((resolve,reject)=>app.close(e=>e?reject(e):resolve()));
type Challenge={protocol:string;riderId:string;deviceId:string;kind:'friend'|'ride';targetId:string;challengeId:string;nonce:string};

test('directory is disabled absent pilot dependency and transcript has exact domain',async()=>{
  const authStore=new AuthStore(), session=authStore.createTestSession('directory-default-off');
  const app=createApp({...common,authStore}); const call=await start(app);
  try {
    assert.equal((await call(session.token,'/challenge',{})).status,404);
    assert.equal((await call(session.token,'/complete',{})).headers.get('cache-control'),'no-store');
    assert.equal(directoryTranscript('a','device','friend','b','challenge','nonce').toString(),
      '["rider-comms:private-device-directory:v1","a","device","friend","b","challenge","nonce"]');
  } finally { await close(app); }
});

test('directory actual HTTP and SQL returns only current authorized public keys on one-use scoped proof', {skip:!process.env.DATABASE_URL},async()=>{
  await ensureMigrated(); const pool=getPool(), authStore=new AuthStore();
  const ids=Array.from({length:4},()=>randomUUID()),[a,b,c,outside]=ids;
  const devices=ids.map(()=>randomUUID()),sessions=ids.map(id=>authStore.createTestSession(id));
  const sameAccount=authStore.createTestSession(a);
  const keys=ids.map(()=>generateKeyPairSync('ed25519'));
  const pubs=keys.map(k=>k.publicKey.export({format:'jwk'}).x!);
  const ride=randomUUID();
  for(const [i,id] of ids.entries()){
    await pool.query('INSERT INTO users (id,username,password_hash,email_verified_at,terms_version,terms_accepted_at) VALUES ($1,$1,$2,now(),$3,now())',[id,'test',TERMS_VERSION]);
    await pool.query('INSERT INTO private_device_identities (id,rider_id,public_key) VALUES ($1,$2,$3)',[devices[i],id,Buffer.from(pubs[i],'base64url')]);
  }
  for(const s of [...sessions,sameAccount]){
    await pool.query("INSERT INTO account_sessions (id,token_hash,user_id,expires_at,reauthenticated_at) VALUES ($1,$2,$3,now()+interval '10 minutes',now())",[randomUUID(),sessionTokenHash(s.token),s.riderId]);
  }
  await pool.query('INSERT INTO friendships VALUES ($1,$2,0),($2,$1,0),($1,$3,0),($3,$1,0)',[a,b,c]);
  await pool.query('INSERT INTO rides (id,created_by,created_at) VALUES ($1,$2,$3)',[ride,a,Date.now()]);
  await pool.query('INSERT INTO ride_members (ride_id,rider_id) VALUES ($1,$2),($1,$3),($1,$4)',[ride,a,b,c]);
  const registry=createPrivateDeviceRegistry([a,b,c]); const app=createApp({...common,authStore,privateDeviceRegistry:registry});const call=await start(app);
  const token=sessions[0].token;
  const beginBody=(kind:'friend'|'ride'='friend',targetId=b)=>({deviceId:devices[0],kind,targetId});
  const begin=async(kind:'friend'|'ride'='friend',target=b):Promise<Challenge>=>{
    const r=await call(token,'/challenge',beginBody(kind,target));assert.equal(r.status,200);
    assert.equal(r.headers.get('cache-control'),'no-store');const ch=await r.json() as Challenge;
    assert.deepEqual(Object.keys(ch).sort(),['challengeId','deviceId','kind','nonce','protocol','riderId','targetId']);
    return ch;
  };
  const proof=(ch:Challenge,k=keys[0].privateKey)=>({
    deviceId:ch.deviceId,kind:ch.kind,targetId:ch.targetId,challengeId:ch.challengeId,
    signature:sign(null,directoryTranscript(ch.riderId,ch.deviceId,ch.kind,ch.targetId,ch.challengeId,ch.nonce),k).toString('base64url'),
  });
  const members=(indices:number[])=>indices.map(i=>({riderId:ids[i],deviceId:devices[i],publicKey:pubs[i]})).sort((x,y)=>x.riderId.localeCompare(y.riderId));
  try{
    assert.equal((await call('', '/challenge',beginBody())).status,401);
    assert.equal((await call(sessions[3].token,'/challenge',{...beginBody(),deviceId:devices[3]})).status,403);
    assert.equal((await call(token,'/challenge',{...beginBody(),deviceId:devices[1]})).status,403);
    assert.equal((await call(token,'/challenge',{...beginBody(),targetId:'invalid target'})).status,403);
    assert.equal((await call(token,'/challenge',{...beginBody(),ciphertext:'not-a-relay'})).status,403);
    let ch=await begin();
    // Wrong session, account, target or nonce ID never consumes another proof.
    const p=proof(ch);
    for(const [bearer,fields] of [[sameAccount.token,p],[sessions[1].token,p],[token,{...p,targetId:c}],[token,{...p,challengeId:randomUUID()}]] as const){
      assert.equal((await call(bearer,'/complete',fields)).status,403);
    }
    const replies=await Promise.all([1,2].map(()=>call(token,'/complete',p)));
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,403]);
    const good=replies.find(r=>r.status===200)!;
    assert.equal(good.headers.get('cache-control'),'no-store');
    assert.deepEqual(await good.json(),{members:members([0,1]),transportAvailable:false});
    ch=await begin();assert.equal((await call(token,'/complete',proof(ch,keys[1].privateKey))).status,403);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    ch=await begin(); assert.equal((await call(token,'/complete',{...proof(ch),signature:'bad'})).status,403);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    ch=await begin(); assert.equal((await call(token,'/complete',{...proof(ch),ciphertext:'not-a-relay'})).status,403);
    assert.equal((await call(token,'/complete',proof(ch))).status,200);
    ch=await begin(); await pool.query("UPDATE private_device_directory_challenges SET expires_at=now()-interval '1 second' WHERE rider_id=$1",[a]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    assert.equal((await new RetentionStore().sweep()).privateDeviceDirectoryChallenges,1);
    ch=await begin(); const replacement=await begin('friend',c);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    assert.deepEqual(await (await call(token,'/complete',proof(replacement))).json(),{members:members([0,2]),transportAvailable:false});

    ch=await begin();
    const bootstrapSignature=sign(null,registrationTranscript(ch.riderId,ch.nonce,pubs[0]),keys[0].privateKey).toString('base64url');
    assert.equal((await call(token,'/complete',{...proof(ch),signature:bootstrapSignature})).status,403);
    ch=await begin();
    const unrelatedKey=generateKeyPairSync('ed25519').publicKey.export({format:'jwk'}).x!;
    await pool.query('UPDATE private_device_identities SET public_key=$1 WHERE rider_id=$2',[Buffer.from(unrelatedKey,'base64url'),a]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    await pool.query('UPDATE private_device_identities SET public_key=$1 WHERE rider_id=$2',[Buffer.from(pubs[0],'base64url'),a]);
    ch=await begin();await pool.query('UPDATE users SET terms_accepted_at=NULL WHERE id=$1',[b]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    await pool.query('UPDATE users SET terms_accepted_at=now() WHERE id=$1',[b]);
    ch=await begin(); await pool.query('DELETE FROM friendships WHERE rider_id=$1 AND friend_id=$2',[b,a]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    await pool.query('INSERT INTO friendships VALUES ($1,$2,0)',[b,a]);
    ch=await begin('ride',ride);await pool.query('INSERT INTO rider_blocks VALUES ($1,$2,0)',[b,c]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    await pool.query('DELETE FROM rider_blocks WHERE rider_id=$1 AND blocked_rider_id=$2',[b,c]);
    ch=await begin('ride',ride);await pool.query('INSERT INTO ride_members (ride_id,rider_id) VALUES ($1,$2)',[ride,outside]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    await pool.query('DELETE FROM ride_members WHERE ride_id=$1 AND rider_id=$2',[ride,outside]);
    ch=await begin('ride',ride);
    assert.deepEqual(await (await call(token,'/complete',proof(ch))).json(),{members:members([0,1,2]),transportAvailable:false});
    ch=await begin('ride',ride); await pool.query('UPDATE private_device_identities SET revoked_at=now() WHERE rider_id=$1',[c]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    ch=await begin();await pool.query("UPDATE account_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[sessionTokenHash(token)]);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    await pool.query("UPDATE account_sessions SET expires_at=now()+interval '10 minutes' WHERE token_hash=$1",[sessionTokenHash(token)]);
    ch=await begin();assert.equal(await registry.revoke(a,token,devices[0]),true);
    assert.equal((await call(token,'/complete',proof(ch))).status,403);
    assert.equal((await pool.query('SELECT id FROM private_device_directory_challenges WHERE rider_id=$1',[a])).rowCount,0);
    // A live challenge owned by another, authorized rider cascades on deletion.
    const otherChallenge=await call(sessions[1].token,'/challenge',{deviceId:devices[1],kind:'friend',targetId:a});
    assert.equal(otherChallenge.status,403); // revoked actor is ineligible
    await pool.query('INSERT INTO private_device_directory_challenges (rider_id,session_hash,device_id,kind,target_id,id,nonce,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now()+interval \'2 minutes\')',[b,sessionTokenHash(sessions[1].token),devices[1],'friend',a,randomUUID(),ch.nonce]);
    await new AccountDeletionStore().deleteRider(b);
    assert.equal((await pool.query('SELECT rider_id FROM private_device_directory_challenges WHERE rider_id=$1',[b])).rowCount,0);
  }finally{
    await close(app);
    await pool.query('DELETE FROM rides WHERE id=$1',[ride]);
    await pool.query('DELETE FROM rider_blocks WHERE rider_id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM friendships WHERE rider_id=ANY($1::text[])',[ids]);
    await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
    await resetDbForTests();
  }
});
