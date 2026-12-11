import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { emailDeliveryStatus, sendSupportReplyEmail } from '../src/email.ts';
import { issueSupportReplyDispatchGrant, type SupportReplyDispatchGrant } from '../src/supportReplyDispatchGrant.ts';

const keys = ['RESEND_API_KEY', 'RESEND_FROM_EMAIL', 'BTS_SUPPORT_REPLY_TO', 'BTS_SUPPORT_REPLY_DELIVERY_ENABLED'] as const;
const old = keys.map((key) => process.env[key]);
const payload = {
  attemptId: '3ce6914b-7302-4b89-b40d-d7c3c45cb85f',
  caseReference: 'd61fe154-f153-4b19-9f64-a77399c9485c',
  message: 'Thanks for writing to us. A & B.',
  recipient: 'rider@example-rider-mail.co.uk',
};
const providerId = '405341ea-ab5c-402c-80be-53c9a3c769da';
const grant = (remaining = 5000) => issueSupportReplyDispatchGrant({ ...payload, expiresAt: Date.now() + remaining });
beforeEach(() => {
  process.env.RESEND_API_KEY = 'fake';
  process.env.RESEND_FROM_EMAIL = 'BTS Labs <no-reply@btslabs.co.uk>';
  process.env.BTS_SUPPORT_REPLY_TO = 'support@btslabs.co.uk';
  process.env.BTS_SUPPORT_REPLY_DELIVERY_ENABLED = 'true';
});
afterEach(() => keys.forEach((key, i) => {
  if (old[i] === undefined) delete process.env[key];
  else process.env[key] = old[i];
}));

test('transmits the exact approved content, stable attempt key and monitored reply address with no second call', async () => {
  const approved = grant();
  const baselineStatus = emailDeliveryStatus();
  const bodies: unknown[] = [];
  const send: typeof fetch = async (_resource, init) => {
    assert.equal(init?.redirect, 'error');
    assert.equal(new Headers(init?.headers).get('Idempotency-Key'), `support-reply/${payload.attemptId}`);
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ id: providerId, ignored: 'unrelated provider content' });
  };
  const results = await Promise.all([sendSupportReplyEmail(approved, { fetchImpl: send }), sendSupportReplyEmail(approved, { fetchImpl: send })]);
  assert.deepEqual(results, [{ state: 'provider_accepted', providerId }, { state: 'not_attempted', reason: 'review_grant_missing' }]);
  assert.deepEqual(bodies, [{
    from: 'BTS Labs <no-reply@btslabs.co.uk>',
    to: payload.recipient,
    subject: `BTS Labs support · ${payload.caseReference}`,
    text: payload.message,
    html: '<p style="white-space:pre-wrap">Thanks for writing to us. A &amp; B.</p>',
    reply_to: 'support@btslabs.co.uk',
  }]);
  assert.equal(JSON.stringify(approved), '{}');
  assert.deepEqual(emailDeliveryStatus(), baselineStatus);
});

test('fails closed on absent, fabricated, expired, or unconfigured approval without touching the provider', async () => {
  let calls = 0;
  const fetchImpl: typeof fetch = async () => { calls++; return Response.json({ id: providerId }); };
  for (const review of [{} as SupportReplyDispatchGrant, grant(-1)]) {
    assert.deepEqual(await sendSupportReplyEmail(review, { fetchImpl }), { state: 'not_attempted', reason: 'review_grant_missing' });
  }
  delete process.env.BTS_SUPPORT_REPLY_DELIVERY_ENABLED;
  assert.deepEqual(await sendSupportReplyEmail(grant(), { fetchImpl }), { state: 'not_attempted', reason: 'disabled' });
  process.env.BTS_SUPPORT_REPLY_DELIVERY_ENABLED = 'true';
  for (const value of ['', 'no-reply@btslabs.co.uk', 'support@other.co.uk']) {
    process.env.BTS_SUPPORT_REPLY_TO = value;
    assert.deepEqual(await sendSupportReplyEmail(grant(), { fetchImpl }), { state: 'not_attempted', reason: 'not_configured' });
  }
  process.env.BTS_SUPPORT_REPLY_TO = 'support@btslabs.co.uk';
  delete process.env.RESEND_API_KEY;
  assert.deepEqual(await sendSupportReplyEmail(grant(), { fetchImpl }), { state: 'not_attempted', reason: 'not_configured' });
  assert.equal(calls, 0);
});

test('known refusals are distinct from conflicts, timeouts, malformed success and other uncertain outcomes', async () => {
  for (const status of [400, 401, 403, 422, 409, 429, 500, 503]) {
    const result = await sendSupportReplyEmail(grant(), { fetchImpl: async () => new Response(null, { status }) });
    assert.deepEqual(result, { state: status === 400 || status === 401 || status === 403 || status === 422 ? 'provider_refused' : 'unknown' }, String(status));
  }
  for (const response of [new Response('not JSON'), new Response(null, { status: 204 }),
    Response.json({ id: 'invalid provider id' }), Response.json({}), Response.json(null)]) {
    assert.deepEqual(await sendSupportReplyEmail(grant(), { fetchImpl: async () => response }), { state: 'unknown' });
  }
  assert.deepEqual(await sendSupportReplyEmail(grant(), { fetchImpl: async () => { throw new Error('offline'); } }), { state: 'unknown' });
  let calls = 0;
  const approved = grant();
  const fakeTimeout: typeof fetch = async (_resource, init) => {
    calls++;
    // Keep Node's test worker alive: AbortSignal.timeout uses an unref timer.
    return new Promise<Response>((_resolve, reject) => {
      const deadline = setTimeout(() => reject(Error('AbortSignal was not used')), 100);
      assert.ok(init?.signal);
      init.signal.addEventListener('abort', () => { clearTimeout(deadline); reject(init.signal?.reason); }, { once: true });
    });
  };
  assert.deepEqual(await sendSupportReplyEmail(approved, { fetchImpl: fakeTimeout, timeoutMs: 5 }), { state: 'unknown' });
  assert.deepEqual(await sendSupportReplyEmail(approved, { fetchImpl: fakeTimeout }), { state: 'not_attempted', reason: 'review_grant_missing' });
  assert.equal(calls, 1);
});
