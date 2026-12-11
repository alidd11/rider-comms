import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { sessionTokenHash } from '../src/authStore.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { parseStaffCredential, staffPasskeys, staffPasskeysAvailable } from '../src/staffPasskeys.ts';

const origin = 'https://staff.btslabs.co.uk';
const shape = { id: 'example_id', rawId: 'example_id', type: 'public-key', response: {} };

it('staff passkeys require the enabled flag and the exact branded HTTPS origin', () => {
  assert.equal(staffPasskeysAvailable(origin, true), true);
  for (const other of [undefined, 'null', origin + '/', origin + '.example.com', 'https://btslabs.co.uk',
    'https://alidd11.github.io', 'http://staff.btslabs.co.uk', 'https://staff.btslabs.co.uk:8443']) {
    assert.equal(staffPasskeysAvailable(other, true), false);
  }
  assert.equal(staffPasskeysAvailable(origin, false), false);
});

it('accepts only the bounded WebAuthn public-key envelope', () => {
  assert.deepEqual(parseStaffCredential(shape), shape);
  for (const invalid of [null, 'invalid', [shape], { ...shape, type: 'password' }, { ...shape, rawId: 'other' },
    { ...shape, id: '' }, { ...shape, id: 'x'.repeat(1401), rawId: 'x'.repeat(1401) },
    { ...shape, response: null }, { ...shape, response: [] }, { ...shape, response: false }]) {
    assert.equal(parseStaffCredential(invalid), null);
  }
});

describe('staff passkey challenges against disposable PostgreSQL', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const rider = randomUUID();
  const other = randomUUID();
  const keyId = 'dGVzdC1rZXktaWQ';
  before(async () => {
    await ensureMigrated();
    await getPool().query("INSERT INTO users (id, username, password_hash) VALUES ($1, $1, 'test'), ($2, $2, 'test')", [rider, other]);
    await getPool().query("INSERT INTO staff_mfa (rider_id, secret, enabled_at, recovery_hashes, created_at) VALUES ($1, 'test fixture', 100, '{}', 50)", [rider]);
  });
  after(async () => {
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[rider, other]]);
    await resetDbForTests();
  });
  it('requires existing MFA and binds registration to the same session', async () => {
    assert.equal(await staffPasskeys.beginEnrolment(other, 'first-session'), null);
    const options = await staffPasskeys.beginEnrolment(rider, 'first-session');
    assert.ok(options);
    assert.equal(options.rp.id, 'staff.btslabs.co.uk');
    assert.equal(options.authenticatorSelection?.userVerification, 'required');
    assert.equal(await staffPasskeys.completeEnrolment(rider, 'different-session', shape), false);
    assert.equal((await getPool().query('SELECT 1 FROM staff_passkey_challenges WHERE rider_id = $1', [rider])).rowCount, 1);
    assert.equal(await staffPasskeys.completeEnrolment(rider, 'first-session', shape), false);
    assert.equal((await getPool().query('SELECT 1 FROM staff_passkey_challenges WHERE rider_id = $1', [rider])).rowCount, 0);
    assert.equal(await staffPasskeys.completeEnrolment(rider, 'first-session', shape), false);
  });
  it('persists a newly registered key and verifies a signed test-device assertion once', async () => {
    const rpHash = createHash('sha256').update('staff.btslabs.co.uk').digest();
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = publicKey.export({ format: 'jwk' });
    const credentialId = randomBytes(32);
    const id = credentialId.toString('base64url');
    const envelope = { id, rawId: id, type: 'public-key', clientExtensionResults: {} };
    // Fixed test authenticator encodings: ES256 P-256 public key and 'none'
    // attestation. The ephemeral private key never leaves this test.
    const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x!, 'base64url'),
      Buffer.from('225820', 'hex'), Buffer.from(jwk.y!, 'base64url')]);
    const authData = Buffer.concat([rpHash, Buffer.from([0x45]), Buffer.alloc(20), Buffer.from([0, credentialId.length]), credentialId, cose]);
    const attestation = Buffer.concat([
      Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'),
      Buffer.from([authData.length]), authData,
    ]);
    const setup = await staffPasskeys.beginEnrolment(rider, 'enrol-session');
    assert.ok(setup);
    const registration = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: setup.challenge, origin, crossOrigin: false }));
    assert.equal(await staffPasskeys.completeEnrolment(rider, 'enrol-session', {
      ...envelope, response: { clientDataJSON: registration.toString('base64url'), attestationObject: attestation.toString('base64url') },
    }), true);
    const opts = await staffPasskeys.beginSignIn(rider);
    assert.ok(opts);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: opts.challenge, origin, crossOrigin: false }));
    const assertions = Buffer.concat([rpHash, Buffer.from([5, 0, 0, 0, 1])]);
    const signature = sign('sha256', Buffer.concat([assertions, createHash('sha256').update(clientDataJSON).digest()]), privateKey);
    const response = { ...envelope, response: { authenticatorData: assertions.toString('base64url'),
      clientDataJSON: clientDataJSON.toString('base64url'), signature: signature.toString('base64url') } };
    const token = randomUUID();
    const hash = sessionTokenHash(token);
    await getPool().query(
      `INSERT INTO account_sessions (id, token_hash, user_id, expires_at, device_name) VALUES ($1,$2,$3,now()+interval '5 minutes',$4)`,
      [randomUUID(), hash, rider, 'Test authenticator'],
    );
    assert.equal(await staffPasskeys.completeSignIn(rider, token, response), true);
    assert.equal(await staffPasskeys.completeSignIn(rider, token, response), false);
    const result = await getPool().query('SELECT mfa_verified_at FROM account_sessions WHERE token_hash = $1', [hash]);
    assert.ok(result.rows[0]?.mfa_verified_at);
    assert.equal(await staffPasskeys.remove(rider, id), true);
  });
  it('limits authentication credentials to the eligible MFA generation and owner', async () => {
    await getPool().query('INSERT INTO staff_passkeys (credential_id, rider_id, mfa_generation, public_key, signature_counter) VALUES ($1,$2,100,$3,0)',
      [keyId, rider, Buffer.from('not a cryptographic key')]);
    const options = await staffPasskeys.beginSignIn(rider);
    assert.deepEqual(options?.allowCredentials?.map(key => key.id), [keyId]);
    assert.equal(await staffPasskeys.beginSignIn(other), null);
    assert.equal(await staffPasskeys.completeSignIn(other, 'test-session', shape), false);
    assert.equal(await staffPasskeys.completeSignIn(rider, 'test-session', { ...shape, id: keyId, rawId: keyId }), false);
    assert.equal(await staffPasskeys.remove(other, keyId), false);
    await getPool().query('UPDATE staff_mfa SET enabled_at = 200 WHERE rider_id = $1', [rider]);
    assert.equal(await staffPasskeys.beginSignIn(rider), null);
    assert.deepEqual(await staffPasskeys.list(rider), []);
    assert.equal(await staffPasskeys.remove(rider, keyId), true);
  });
});
