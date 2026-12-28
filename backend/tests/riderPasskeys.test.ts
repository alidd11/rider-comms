import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { sessionTokenHash } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { createRiderPasskeys } from '../src/riderPasskeys.ts';

const rpId = 'riders.example.test';
const origin = `https://${rpId}`;
it('requires explicitly confirmed configuration and refuses staff RP and origin', () => {
  assert.equal(createRiderPasskeys({ rpId, origin }), undefined);
  assert.equal(createRiderPasskeys({ enabled: true, access: 'public', rpId, origin: 'http://' + rpId }), undefined);
  assert.equal(createRiderPasskeys({ enabled: true, access: 'public', rpId, origin: origin + '/' }), undefined);
  assert.equal(createRiderPasskeys({ enabled: true, access: 'public', rpId: 'staff.btslabs.co.uk', origin: 'https://staff.btslabs.co.uk' }), undefined);
  assert.equal(createRiderPasskeys({ enabled: true, rpId, origin }), undefined);
  assert.ok(createRiderPasskeys({ enabled: true, access: 'public', rpId, origin }));
});

it('pilot requires exact nonempty account IDs and public access cannot overlap a pilot setting', () => {
  const base = { enabled: true, rpId, origin };
  for (const pilotRiderIds of [undefined, '', ' ', 'rider_a,', '*', 'rider_a, *', 'a@example.test']) {
    assert.equal(createRiderPasskeys({ ...base, access: 'pilot', pilotRiderIds }), undefined);
  }
  for (const access of [undefined, '', 'all', 'PUBLIC']) {
    assert.equal(createRiderPasskeys({ ...base, access }), undefined);
  }
  assert.equal(createRiderPasskeys({ ...base, access: 'public', pilotRiderIds: 'rider_a' }), undefined);
  assert.equal(createRiderPasskeys({ ...base, access: 'public', pilotRiderIds: '' }), undefined);
  assert.ok(createRiderPasskeys({ ...base, access: 'pilot', pilotRiderIds: 'rider_a, rider_b' }));
  assert.ok(createRiderPasskeys({ ...base, access: 'public' }));
});

describe('consumer passkey data lifecycle with a disposable database and a synthetic authenticator', {
  skip: !process.env.DATABASE_URL && 'DATABASE_URL not set',
}, () => {
  const rider = randomUUID();
  const staff = randomUUID();
  const other = randomUUID();
  const first = randomUUID();
  const second = randomUUID();
  const another = randomUUID();
  const service = createRiderPasskeys({ enabled: true, access: 'public', rpId, origin })!;
  const pilot = createRiderPasskeys({ enabled: true, access: 'pilot', pilotRiderIds: rider, rpId, origin })!;
  const otherPilot = createRiderPasskeys({ enabled: true, access: 'pilot', pilotRiderIds: other, rpId, origin })!;

  after(async () => {
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[rider, staff, other]]);
    await resetDbForTests();
  });

  it('requires fresh same-account password confirmation, verifies genuine assertions once and revokes removed credentials', async () => {
    await ensureMigrated();
    const db = getPool();
    await db.query(`INSERT INTO users (id, username, password_hash, email_verified_at, is_admin)
      VALUES ($1, $1, 'test', now(), false), ($2, $2, 'test', now(), true), ($3, $3, 'test', now(), false)`, [rider, staff, other]);
    for (const [token, owner, fresh] of [[first, rider, false], [second, rider, true], [another, other, true]] as const) {
      await db.query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at, reauthenticated_at)
        VALUES ($1, $2, $3, now()+interval '5 minutes', CASE WHEN $4 THEN now() ELSE NULL END)`,
      [randomUUID(), sessionTokenHash(token), owner, fresh]);
    }
    assert.equal(await service.canManage(rider, first, false), true);
    assert.equal(await service.canManage(rider, first, true), false);
    assert.equal(await service.canManage(rider, second, true), true);
    assert.equal(await service.canManage(rider, another, false), false);
    assert.equal(await service.canManage(staff, second, false), false);
    assert.equal(await service.beginRegistration(rider, first), null);
    assert.equal(await service.beginRegistration(rider, another), null);
    assert.equal(await service.beginRegistration(staff, second), null);
    // An ordinary verified rider with a fresh password cannot use a pilot
    // intended for another account, even by calling the service directly.
    assert.equal(await pilot.canManage(other, another, true), false);
    assert.equal(await pilot.beginRegistration(other, another), null);
    assert.equal(await pilot.completeRegistration(other, another, {}), false);
    assert.deepEqual(await pilot.list(other, another), []);
    assert.equal(await pilot.remove(other, another, 'not-owned'), false);
    assert.equal(await pilot.canManage(rider, second, true), true);
    assert.equal(await pilot.canManage(rider, another, true), false);
    assert.equal(await pilot.canManage(staff, second, false), false);
    const setup = await pilot.beginRegistration(rider, second);
    assert.ok(setup);
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const credentialId = randomBytes(32);
    const id = credentialId.toString('base64url');
    const envelope = { id, rawId: id, type: 'public-key', clientExtensionResults: {} };
    const rpHash = createHash('sha256').update(rpId).digest();
    const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x!, 'base64url'),
      Buffer.from('225820', 'hex'), Buffer.from(jwk.y!, 'base64url')]);
    const authData = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.alloc(20), Buffer.from([0, credentialId.length]), credentialId, cose]);
    const attestation = Buffer.concat([Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'),
      Buffer.from([authData.length]), authData]);
    const registration = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: setup.challenge, origin, crossOrigin: false }));
    const credential = { ...envelope, response: { clientDataJSON: registration.toString('base64url'), attestationObject: attestation.toString('base64url') } };
    assert.equal(await pilot.completeRegistration(rider, another, credential), false);
    assert.equal(await otherPilot.completeRegistration(rider, second, credential), false);
    assert.equal(await pilot.completeRegistration(rider, second, credential), true);
    assert.equal(await service.completeRegistration(rider, second, credential), false);
    assert.deepEqual((await service.list(rider, first)).map(key => key.id), [id]);
    assert.deepEqual(await service.list(rider, another), []);
    const proofFor = (challenge: string, count = 2) => {
      const data = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const flags = Buffer.concat([rpHash, Buffer.from([5, 0, 0, 0, count])]);
      return { ...envelope, response: { userHandle: setup.user.id, authenticatorData: flags.toString('base64url'),
        clientDataJSON: data.toString('base64url'),
        signature: sign('sha256', Buffer.concat([flags, createHash('sha256').update(data).digest()]), privateKey).toString('base64url') } };
    };
    assert.deepEqual((await pilot.list(rider, first)).map(key => key.id), [id]);
    assert.deepEqual(await otherPilot.list(rider, first), []);
    assert.equal(await otherPilot.remove(rider, second, id), false);
    const notInvited = await otherPilot.beginSignIn();
    const sessionCountBefore = await db.query('SELECT count(*)::int AS count FROM account_sessions WHERE user_id = $1', [rider]);
    assert.equal(await otherPilot.completeSignIn(notInvited.challenge, proofFor(notInvited.challenge)), null);
    assert.equal(await service.completeSignIn(notInvited.challenge, proofFor(notInvited.challenge)), null);
    const sessionCountAfter = await db.query('SELECT count(*)::int AS count FROM account_sessions WHERE user_id = $1', [rider]);
    assert.deepEqual(sessionCountAfter.rows, sessionCountBefore.rows);
    const discoverable = await pilot.beginSignIn();
    assert.deepEqual(discoverable.allowCredentials, undefined);
    const rejected = await service.beginSignIn();
    const correct = proofFor(rejected.challenge);
    assert.equal(await service.completeSignIn(rejected.challenge, { ...correct, response: { ...correct.response, userHandle: 'different-user' } }), null);
    assert.equal(await service.completeSignIn(rejected.challenge, correct), null);
    const mismatched = await service.beginSignIn();
    assert.equal(await service.completeSignIn(mismatched.challenge, proofFor(discoverable.challenge)), null);
    const concurrentSignIn = await Promise.all([0, 1].map(() => pilot.completeSignIn(discoverable.challenge, proofFor(discoverable.challenge))));
    const sessions = concurrentSignIn.filter(session => session !== null);
    assert.equal(sessions.length, 1);
    const session = sessions[0]!;
    assert.equal(session.riderId, rider);
    assert.equal(session.emailVerified, true);
    assert.equal(session.termsAccepted, false);
    assert.equal((await db.query('SELECT sign_in_method FROM account_sessions WHERE token_hash = $1', [sessionTokenHash(session.token)])).rows[0]?.sign_in_method, 'passkey');
    assert.equal(await service.canManage(rider, session.token, true), false);
    await db.query('UPDATE users SET is_admin = true WHERE id = $1', [rider]);
    const becameStaff = await service.beginSignIn();
    assert.equal(await service.completeSignIn(becameStaff.challenge, proofFor(becameStaff.challenge, 3)), null);
    await db.query('UPDATE users SET is_admin = false WHERE id = $1', [rider]);
    assert.equal(await service.remove(rider, first, id), false);
    assert.equal(await service.remove(other, another, id), false);
    assert.equal(await pilot.remove(rider, second, id), true);
    const revoked = await service.beginSignIn();
    assert.equal(await service.completeSignIn(revoked.challenge, proofFor(revoked.challenge, 3)), null);
  });
});
