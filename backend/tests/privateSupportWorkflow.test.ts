import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { createPrivateSupportWorkflow, privateSupportProductionOptions } from '../src/privateSupportWorkflow.ts';

const origin = 'https://approved-case.example.test';
const base = {
  BTS_PRIVATE_SUPPORT_ENABLED: 'true',
  BTS_PRIVATE_SUPPORT_NOTICE_ENABLED: 'true',
  BTS_PRIVATE_SUPPORT_DESTINATION_VERIFIED: 'true',
  BTS_PRIVATE_SUPPORT_CASE_ORIGIN: origin,
  BTS_PRIVATE_SUPPORT_NOTICE_FROM: 'support@example.test',
  BTS_PRIVATE_SUPPORT_THREAD_KEY: randomBytes(32).toString('hex'),
  BTS_PRIVATE_SUPPORT_REVIEW_KEY: randomBytes(32).toString('hex'),
  RESEND_API_KEY: 'fake-provider-token',
};

it('keeps private case services off unless the exact origin, approval flags, dedicated sender and distinct keys are provided', () => {
  assert.equal(privateSupportProductionOptions({}), undefined);
  for (const key of Object.keys(base)) {
    const disabled = { ...base, [key]: undefined };
    assert.equal(privateSupportProductionOptions(disabled), undefined, key);
  }
  assert.equal(privateSupportProductionOptions({ ...base, BTS_PRIVATE_SUPPORT_CASE_ORIGIN: origin + '/' }), undefined);
  assert.equal(privateSupportProductionOptions({ ...base, BTS_PRIVATE_SUPPORT_CASE_ORIGIN: 'http://approved-case.example.test' }), undefined);
  assert.equal(privateSupportProductionOptions({ ...base, BTS_PRIVATE_SUPPORT_REVIEW_KEY: base.BTS_PRIVATE_SUPPORT_THREAD_KEY }), undefined);
  assert.equal(privateSupportProductionOptions({ ...base, BTS_PRIVATE_SUPPORT_REVIEW_KEY: '0'.repeat(64) }), undefined);
  assert.equal(privateSupportProductionOptions({ ...base, BTS_PRIVATE_SUPPORT_NOTICE_FROM: 'bad name <support@example.test>' }), undefined);
  assert.ok(createPrivateSupportWorkflow(privateSupportProductionOptions(base)));
});

it('posts only the neutral case notice, omits Reply-To and never interprets ambiguous provider outcomes as delivered', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  let outcome = new Response(JSON.stringify({ id: randomUUID() }), { status: 200 });
  const fake = (async (url, init) => {
    calls.push({ url: String(url), init });
    return outcome;
  }) as typeof fetch;
  const opts = privateSupportProductionOptions(base, fake);
  assert.ok(opts);
  const notice = { to: 'verified@example.test', subject: 'An update from Rider Comms support',
    text: 'Sign in to Rider Comms to view your support case update:\n' + origin + '/account/support/',
    idempotencyKey: 'private-support-notice:' + randomUUID() };
  assert.equal(await opts.dispatchNotice(notice), 'accepted');
  const attempt = calls[0]!;
  assert.equal(attempt.url, 'https://api.resend.com/emails');
  assert.equal(new Headers(attempt.init?.headers).get('Idempotency-Key'), notice.idempotencyKey);
  assert.deepEqual(JSON.parse(String(attempt.init?.body)), { from: base.BTS_PRIVATE_SUPPORT_NOTICE_FROM,
    to: notice.to, subject: notice.subject, text: notice.text });
  assert.equal(await opts.dispatchNotice({ ...notice, text: notice.text.replace(origin, 'https://other.example.test') }), 'refused');
  assert.equal(await opts.dispatchNotice({ ...notice, text: notice.text + '\nprivate contents' }), 'refused');
  assert.equal(await opts.dispatchNotice({ ...notice, text: notice.text + '?token=' + randomUUID() }), 'refused');
  assert.equal(await opts.dispatchNotice({ ...notice, subject: 'A private reply' }), 'refused');
  assert.equal(calls.length, 1);
  outcome = new Response(JSON.stringify({ id: 'malformed' }), { status: 200 });
  assert.equal(await opts.dispatchNotice(notice), 'unknown');
  outcome = new Response('{}', { status: 429 });
  assert.equal(await opts.dispatchNotice(notice), 'unknown');
  outcome = new Response('{}', { status: 422 });
  assert.equal(await opts.dispatchNotice(notice), 'refused');
  assert.equal(calls.length, 4);
});
