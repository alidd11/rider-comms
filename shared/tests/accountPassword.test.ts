import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCOUNT_PASSWORD_MAX_LENGTH, isNewAccountPassword, NEW_ACCOUNT_PASSWORD_MIN_LENGTH } from '../src/accountPassword.ts';

test('new account passwords must meet the minimum and existing size ceiling', () => {
  assert.equal(isNewAccountPassword(null), false);
  assert.equal(isNewAccountPassword('a'.repeat(NEW_ACCOUNT_PASSWORD_MIN_LENGTH - 1)), false);
  assert.equal(isNewAccountPassword('a'.repeat(NEW_ACCOUNT_PASSWORD_MIN_LENGTH)), true);
  assert.equal(isNewAccountPassword('a'.repeat(ACCOUNT_PASSWORD_MAX_LENGTH)), true);
  assert.equal(isNewAccountPassword('a'.repeat(ACCOUNT_PASSWORD_MAX_LENGTH + 1)), false);
});

test('an astral Unicode character counts as one character toward the minimum', () => {
  assert.equal(isNewAccountPassword('🛵'.repeat(8)), false);
  assert.equal(isNewAccountPassword('🛵'.repeat(15)), true);
});
