import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';
import { exportRiderData } from '../src/accountExport.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { RETENTION_GRACE_MS, retentionReport } from '../src/retentionPolicy.ts';
import { RetentionStore } from '../src/retentionStore.ts';

test('private device lifecycle exports only own metadata, sweeps expired challenges but retains revocation, and uses account deletion cascade', { skip: !process.env.DATABASE_URL }, async () => {
  await ensureMigrated();
  const pool = getPool(), now = Date.now();
  const a = randomUUID(), b = randomUUID(), c = randomUUID();
  const ids = [a,b,c];
  const keys = ids.map(() => randomBytes(32));
  const devices = ids.map(() => randomUUID());
  const tokens = ids.map(() => randomBytes(32).toString('hex'));
  const challenges = ids.map(() => randomBytes(32).toString('base64url'));
  const created = new Date(now-10_000), revoked = new Date(now-5_000);
  try {
    for (const [i,id] of ids.entries()) {
      await pool.query('INSERT INTO users (id,username,password_hash) VALUES ($1,$1,$2)',[id,'fixture-only']);
      await pool.query('INSERT INTO account_sessions (id,token_hash,user_id,expires_at) VALUES ($1,$2,$3,$4)',[randomUUID(),tokens[i],id,new Date(now+600_000)]);
      await pool.query('INSERT INTO private_device_identities (id,rider_id,public_key,created_at,revoked_at) VALUES ($1,$2,$3,$4,$5)',[devices[i],id,keys[i],created,i===0?revoked:null]);
      await pool.query('INSERT INTO private_device_challenges (rider_id,session_hash,challenge,expires_at) VALUES ($1,$2,$3,$4)',[id,tokens[i],challenges[i],new Date(i===0 ? now-RETENTION_GRACE_MS-1_000 : i===1 ? now : now+60_000)]);
    }
    const exported = await exportRiderData(a, now);
    assert.deepEqual(exported?.privateDeviceIdentities,[{id:devices[0],created_at:created.getTime(),revoked_at:revoked.getTime()}]);
    assert.deepEqual((await exportRiderData(b, now))?.privateDeviceIdentities,[{id:devices[1],created_at:created.getTime(),revoked_at:null}]);
    const serialized = JSON.stringify(exported);
    for (const secret of [devices[1],devices[2],...tokens,...challenges,...keys.map(k=>k.toString('base64url'))]) assert(!serialized.includes(secret));
    const before = await retentionReport(pool,now);
    assert.equal(before.find(r=>r.key==='privateDeviceChallenges')?.overdue,true);
    const counts = await new RetentionStore().sweep(now);
    assert.equal(counts.privateDeviceChallenges,2);
    assert.deepEqual((await pool.query('SELECT rider_id FROM private_device_challenges WHERE rider_id=ANY($1::text[])',[ids])).rows,[{rider_id:c}]);
    assert.deepEqual((await exportRiderData(a,now))?.privateDeviceIdentities,[{id:devices[0],created_at:created.getTime(),revoked_at:revoked.getTime()}]);
    assert.equal((await retentionReport(pool,now)).find(r=>r.key==='privateDeviceChallenges')?.overdue,false);
    await new AccountDeletionStore().deleteRider(c);
    assert.equal((await pool.query('SELECT id FROM private_device_identities WHERE rider_id=$1',[c])).rowCount,0);
    assert.equal((await pool.query('SELECT rider_id FROM private_device_challenges WHERE rider_id=$1',[c])).rowCount,0);
    assert.equal(await exportRiderData(c),null);
    // A revoked identity is deleted only when its owner is deleted.
    await new AccountDeletionStore().deleteRider(a);
    assert.equal((await pool.query('SELECT id FROM private_device_identities WHERE rider_id=$1',[a])).rowCount,0);
    assert.equal((await pool.query('SELECT id FROM private_device_identities WHERE rider_id=$1',[b])).rowCount,1);
  } finally {
    await pool.query('DELETE FROM users WHERE id=ANY($1::text[])',[ids]);
    await resetDbForTests();
  }
});
