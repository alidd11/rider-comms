import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT_PASSWORD_MAX_LENGTH, isNewAccountPassword, NEW_ACCOUNT_PASSWORD_MIN_LENGTH } from '../src/accountPassword.ts';

test('new passwords need eight characters and a punctuation mark or symbol', () => {
  assert.equal(isNewAccountPassword(null), false);
  assert.equal(isNewAccountPassword('a'.repeat(NEW_ACCOUNT_PASSWORD_MIN_LENGTH - 2) + '!'), false);
  assert.equal(isNewAccountPassword('a'.repeat(NEW_ACCOUNT_PASSWORD_MIN_LENGTH)), false);
  assert.equal(isNewAccountPassword('abcd 1234'), false);
  assert.equal(isNewAccountPassword('a'.repeat(NEW_ACCOUNT_PASSWORD_MIN_LENGTH - 1) + '!'), true);
  assert.equal(isNewAccountPassword('abcd123£'), true);
  assert.equal(isNewAccountPassword('a'.repeat(ACCOUNT_PASSWORD_MAX_LENGTH - 1) + '!'), true);
  assert.equal(isNewAccountPassword('a'.repeat(ACCOUNT_PASSWORD_MAX_LENGTH) + '!'), false);
});

test('uses code points for the minimum and keeps the existing UTF-16 input limit', () => {
  assert.equal(isNewAccountPassword('🛵'.repeat(7)), false);
  assert.equal(isNewAccountPassword('🛵'.repeat(8)), true);
  assert.equal(isNewAccountPassword('🛵'.repeat(64)), true);
  assert.equal(isNewAccountPassword('🛵'.repeat(65)), false);
});
