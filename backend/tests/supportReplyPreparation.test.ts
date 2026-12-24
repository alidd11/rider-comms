import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { supportReplyPreparationKey, supportReplyReviewToken, validateSupportReplyReview, SUPPORT_REPLY_PREVIEW_TTL_MS } from '../src/supportReplyPreparation.ts';

const key = randomBytes(32);
const review = { caseId: 'case', version: 1, actorId: 'rider_staff', riderId: 'rider_recipient',
  email: 'recipient@example.test', message: 'Plain text.' };
const now = 1_800_000_000_000;

test('support reply preparations fail closed unless a separate valid key is configured', () => {
  assert.equal(supportReplyPreparationKey({}), null);
  assert.equal(supportReplyPreparationKey({ BTS_SUPPORT_REPLY_PREPARE_KEY: key.toString('hex') }), null);
  assert.equal(supportReplyPreparationKey({ BTS_SUPPORT_REPLY_PREPARE_ENABLED: 'true', BTS_SUPPORT_REPLY_PREPARE_KEY: 'abc' }), null);
  assert.deepEqual(supportReplyPreparationKey({
    BTS_SUPPORT_REPLY_PREPARE_ENABLED: 'true', BTS_SUPPORT_REPLY_PREPARE_KEY: key.toString('hex'),
  }), key);
});

test('review tokens expire and bind the exact reviewer, rider, delivery address, content and case version', () => {
  const token = supportReplyReviewToken(key, review, now);
  const fingerprint = validateSupportReplyReview(key, review, token, now);
  assert.match(fingerprint ?? '', /^[a-f0-9]{64}$/);
  assert.equal(validateSupportReplyReview(key, review, supportReplyReviewToken(key, review, now + 1), now + 1), fingerprint);
  assert.equal(validateSupportReplyReview(key, review, token, now + SUPPORT_REPLY_PREVIEW_TTL_MS), null);
  assert.equal(validateSupportReplyReview(key, review, token, now - 1), null);
  assert.equal(validateSupportReplyReview(key, review, null, now), null);
  for (const changes of [
    { actorId: 'rider_other' }, { riderId: 'rider_new' }, { email: 'new@example.test' },
    { message: 'Changed' }, { version: 2 }, { caseId: 'elsewhere' },
  ]) assert.equal(validateSupportReplyReview(key, { ...review, ...changes }, token, now), null);
});
