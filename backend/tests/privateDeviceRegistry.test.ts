import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { AuthStore, sessionTokenHash, TERMS_VERSION } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { createPrivateDeviceRegistry, registrationTranscript } from '../src/privateDeviceRegistry.ts';
import { createApp } from '../src/server.ts';

const root = '/auth/private-devices';
const common = {
  rateLimitStore: { async consume() { return { allowed: true, retryAfterSeconds: 1 }; } },
  socialActivityStore: { async touch() {}, async getFriendActivity() { return []; } },
};
const fixtureKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key = publicKey.export({ format: 'jwk' }).x!;
  return { key, proof: (rider: string, challenge: string) => ({
    publicKey: key, signature: sign(null, registrationTranscript(rider, challenge, key), privateKey).toString('base64url'),
  }) };
};
async function start(app: ReturnType<typeof createApp>) {
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const address = app.address();
  assert(address && typeof address !== 'string');
  return (token: string, path = '', body?: string) => fetch(`http://127.0.0.1:${address.port}${root}${path}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body,
  });
}
const close = (app: ReturnType<typeof createApp>) => new Promise<void>((resolve, reject) => app.close(error => error ? reject(error) : resolve()));

test('private-device namespace is default off and no-store', async () => {
  const authStore = new AuthStore();
  const session = authStore.createTestSession('device-default-off');
  const app = createApp({ ...common, authStore });
  const call = await start(app);
  try {
    const response = await call(session.token);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  } finally { await close(app); }
});

test('actual HTTP/SQL device registry binds proof to account, session and fresh password; revocation is terminal', { skip: !process.env.DATABASE_URL }, async () => {
  await ensureMigrated();
  const db = getPool();
  const id = randomUUID(), other = randomUUID(), staff = randomUUID();
  const authStore = new AuthStore();
  const self = authStore.createTestSession(id), second = authStore.createTestSession(id), stale = authStore.createTestSession(id),
    outsider = authStore.createTestSession(other), administrator = authStore.createTestSession(staff);
  await db.query(`INSERT INTO users (id, username, password_hash, email_verified_at, is_admin)
    VALUES ($1,$1,'test',now(),false),($2,$2,'test',now(),false),($3,$3,'test',now(),true)`, [id, other, staff]);
  for (const [session, fresh] of [[self,true],[second,true],[stale,false],[outsider,true],[administrator,true]] as const) {
    await db.query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at, reauthenticated_at)
      VALUES ($1,$2,$3,now()+interval '10 minutes',CASE WHEN $4 THEN now() ELSE NULL END)`,
    [randomUUID(), sessionTokenHash(session.token), session.riderId, fresh]);
  }
  let limited = false;
  const app = createApp({ ...common, authStore, privateDeviceRegistry: createPrivateDeviceRegistry([id,staff]),
    rateLimitStore: { async consume(_s, action) { return { allowed: !(limited && action === 'auth'), retryAfterSeconds: 1 }; } } });
  const call = await start(app);
  const challenge = async () => {
    const response = await call(self.token, '/enrol/challenge', '{}');
    assert.equal(response.status, 200);
    return (await response.json() as { challenge: string }).challenge;
  };
  const key = fixtureKey();
  try {
    assert.equal((await call('')).status, 401);
    assert.equal((await call(outsider.token)).status, 403);
    assert.equal((await call(administrator.token)).status, 403);
    assert.equal((await call(stale.token,'/enrol/challenge','{}')).status, 409);
    assert.equal((await call(self.token,'/anything','{}')).status, 404);
    assert.equal((await call(self.token,'/enrol/challenge','not-json')).status, 400);
    assert.deepEqual(await (await call(stale.token)).json(), {devices:[]});
    limited = true;
    assert.equal((await call(self.token,'/enrol/challenge','{}')).status, 429);
    limited = false;
    let nonce = await challenge();
    assert.equal((await call(second.token,'/enrol/complete',JSON.stringify(key.proof(id,nonce)))).status, 400);
    assert.equal((await call(self.token,'/enrol/complete',JSON.stringify(key.proof(other,nonce)))).status, 400);
    assert.equal((await call(self.token,'/enrol/complete',JSON.stringify(key.proof(id,nonce)))).status, 400);
    nonce = await challenge();
    assert.equal((await call(self.token,'/enrol/complete',JSON.stringify({...key.proof(id,nonce),publicKey:'!'}))).status, 400);
    nonce = await challenge();
    await db.query("UPDATE private_device_challenges SET expires_at = now()-interval '1 second' WHERE rider_id=$1",[id]);
    assert.equal((await call(self.token,'/enrol/complete',JSON.stringify(key.proof(id,nonce)))).status, 400);
    nonce = await challenge();
    const responses = await Promise.all([1,2].map(() => call(self.token,'/enrol/complete',JSON.stringify(key.proof(id,nonce)))));
    assert.deepEqual(responses.map(x=>x.status).sort(),[201,400]);
    const {id:deviceId} = await responses.find(x=>x.status===201)!.json() as {id:string};
    const list = await (await call(self.token)).json() as {devices:{id:string;revokedAt:string|null}[]};
    assert.equal(list.devices[0]?.id,deviceId);
    assert.equal(list.devices[0]?.revokedAt,null);
    assert.equal((await call(self.token,'/enrol/challenge','{}')).status,409);
    assert.equal((await call(outsider.token,'/revoke',JSON.stringify({id:deviceId}))).status,404);
    assert.equal((await call(stale.token,'/revoke',JSON.stringify({id:deviceId}))).status,404);
    assert.equal((await call(self.token,'/revoke','{"id":"invalid"}')).status,404);
    assert.equal((await call(self.token,'/revoke',JSON.stringify({id:deviceId}))).status,200);
    assert.equal((await call(self.token,'/revoke',JSON.stringify({id:deviceId}))).status,200);
    assert.ok((await (await call(self.token)).json() as typeof list).devices[0]?.revokedAt);
    assert.equal((await call(self.token,'/enrol/challenge','{}')).status,409);
    await db.query('DELETE FROM users WHERE id=$1',[id]);
    assert.equal((await db.query('SELECT id FROM private_device_identities WHERE rider_id=$1',[id])).rowCount,0);
  } finally {
    await close(app);
    await db.query('DELETE FROM users WHERE id=ANY($1::text[])',[[id,other,staff]]);
    await resetDbForTests();
  }
});

test('pilot admission is a current eligibility check only, never a transport grant', { skip: !process.env.DATABASE_URL }, async () => {
  await ensureMigrated();
  const db = getPool();
  const authStore = new AuthStore();
  const ids = Array.from({length: 4}, () => randomUUID());
  const [a,b,c,outside] = ids;
  const sessions = ids.map(id => authStore.createTestSession(id));
  const devices = ids.map(() => randomUUID());
  const ride = randomUUID();
  for (const [i,id] of ids.entries()) {
    await db.query(`INSERT INTO users (id,username,password_hash,email_verified_at,terms_version,terms_accepted_at)
      VALUES ($1,$1,'test',now(),$2,now())`, [id,TERMS_VERSION]);
    await db.query(`INSERT INTO account_sessions (id,token_hash,user_id,expires_at)
      VALUES ($1,$2,$3,now()+interval '10 minutes')`, [randomUUID(),sessionTokenHash(sessions[i].token),id]);
    await db.query('INSERT INTO private_device_identities (id,rider_id,public_key) VALUES ($1,$2,$3)',
      [devices[i],id,Buffer.from(fixtureKey().key,'base64url')]);
  }
  const app = createApp({...common, authStore, privateDeviceRegistry:createPrivateDeviceRegistry([a,b,c])});
  const call = await start(app);
  const admit = (kind: unknown, targetId: unknown, deviceId: unknown = devices[0], token = sessions[0].token) =>
    call(token,'/admission-check',JSON.stringify({kind,targetId,deviceId}));
  const expectEligible = async (kind:string,targetId:string) => {
    const reply=await admit(kind,targetId);
    assert.equal(reply.status,200);
    assert.equal(reply.headers.get('cache-control'),'no-store');
    assert.deepEqual(await reply.json(),{eligible:true,transportAvailable:false});
  };
  try {
    assert.equal((await admit('friend',b)).status,403);
    await db.query('INSERT INTO friendships VALUES ($1,$2,0)',[a,b]);
    assert.equal((await admit('friend',b)).status,403);
    await db.query('INSERT INTO friendships VALUES ($1,$2,0)',[b,a]);
    await expectEligible('friend',b);
    for (const [kind,target,device] of [['unknown',b,devices[0]],['friend',b,'invalid'],['friend','',devices[0]],['friend',b,devices[1]],['friend',a,devices[0]]]) {
      assert.equal((await admit(kind,target,device)).status,403);
    }
    assert.equal((await admit('friend',a,devices[3],sessions[3].token)).status,403);
    await db.query('INSERT INTO rider_blocks VALUES ($1,$2,0)',[b,a]);
    assert.equal((await admit('friend',b)).status,403);
    await db.query('DELETE FROM rider_blocks WHERE rider_id=$1 AND blocked_rider_id=$2',[b,a]);
    await db.query('INSERT INTO rides (id,created_by,created_at) VALUES ($1,$2,0)',[ride,a]);
    await db.query('INSERT INTO ride_members (ride_id,rider_id) VALUES ($1,$2),($1,$3)',[ride,a,b]);
    await expectEligible('ride',ride);
    assert.equal((await admit('ride',ride,devices[2],sessions[2].token)).status,403);
    await db.query('INSERT INTO ride_members (ride_id,rider_id) VALUES ($1,$2)',[ride,outside]);
    assert.equal((await admit('ride',ride)).status,403);
    await db.query('DELETE FROM ride_members WHERE ride_id=$1 AND rider_id=$2',[ride,outside]);
    await db.query('INSERT INTO ride_members (ride_id,rider_id) VALUES ($1,$2)',[ride,c]);
    await expectEligible('ride',ride);
    await db.query('UPDATE users SET terms_accepted_at=NULL WHERE id=$1',[c]);
    assert.equal((await admit('ride',ride)).status,403);
    await db.query('UPDATE users SET terms_accepted_at=now() WHERE id=$1',[c]);
    await db.query('INSERT INTO ride_removed_members (ride_id,rider_id,removed_at) VALUES ($1,$2,0)',[ride,c]);
    assert.equal((await admit('ride',ride)).status,403);
    await db.query('DELETE FROM ride_removed_members WHERE ride_id=$1 AND rider_id=$2',[ride,c]);
    await db.query('INSERT INTO rider_blocks VALUES ($1,$2,0)',[b,c]);
    assert.equal((await admit('ride',ride)).status,403);
    await db.query('DELETE FROM rider_blocks WHERE rider_id=$1 AND blocked_rider_id=$2',[b,c]);
    await db.query('UPDATE private_device_identities SET revoked_at=now() WHERE rider_id=$1',[c]);
    assert.equal((await admit('ride',ride)).status,403);
    await db.query('DELETE FROM ride_members WHERE ride_id=$1 AND rider_id=$2',[ride,c]);
    await expectEligible('ride',ride);
    await db.query('UPDATE account_sessions SET expires_at=now()-interval \'1 second\' WHERE user_id=$1',[a]);
    assert.equal((await admit('ride',ride)).status,403);
  } finally {
    await close(app);
    await db.query('DELETE FROM rides WHERE id=$1',[ride]);
    await db.query('DELETE FROM rider_blocks WHERE rider_id=ANY($1::text[])',[ids]);
    await db.query('DELETE FROM friendships WHERE rider_id=ANY($1::text[])',[ids]);
    await db.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
    await resetDbForTests();
  }
});
