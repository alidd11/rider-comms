import assert from 'node:assert/strict';
import { createSecretKey } from 'node:crypto';
import { test } from 'node:test';
import { openAppleRefreshToken, sealAppleRefreshToken } from '../src/appleRefreshToken.ts';

const key = createSecretKey(Buffer.alloc(32, 1));
const binding = { clientId: 'com.ridercomms.app', subject: 'fixture.apple.subject' };
const token = 'fixture-server-refresh-token';

test('encrypts each revocation credential with a fresh nonce and binds it to the Apple account', () => {
  const sealed = sealAppleRefreshToken(key, binding, token);
  assert.notEqual(sealed, sealAppleRefreshToken(key, binding, token));
  assert.equal(sealed.includes(token), false);
  assert.equal(openAppleRefreshToken(key, binding, sealed), token);
  for (const changed of [{ ...binding, subject: 'other.subject' }, { ...binding, clientId: 'com.example.app' }]) {
    assert.throws(() => openAppleRefreshToken(key, changed, sealed), /Unable to open Apple credential/);
  }
});

test('refuses altered ciphertext, invalid envelopes and different keys', () => {
  const sealed = sealAppleRefreshToken(key, binding, token);
  const parts = sealed.split('.');
  const encrypted = Buffer.from(parts[2]!, 'base64url');
  encrypted[0]! ^= 1;
  parts[2] = encrypted.toString('base64url');
  assert.throws(() => openAppleRefreshToken(key, binding, parts.join('.')), /Unable to open Apple credential/);
  for (const value of ['v0.a.b.c', 'v1.a.b', 'v1.a.b.c', 'v1.$.b.c']) {
    assert.throws(() => openAppleRefreshToken(key, binding, value), /Unable to open Apple credential/);
  }
  assert.throws(() => openAppleRefreshToken(createSecretKey(Buffer.alloc(32, 2)), binding, sealed), /Unable to open Apple credential/);
});
