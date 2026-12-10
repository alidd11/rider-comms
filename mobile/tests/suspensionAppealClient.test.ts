import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, RiderCommsClient } from '../src/api/client.ts';
import { SuspendedSignIn } from '../src/api/suspensionAppeal.ts';

const TOKEN = 'a'.repeat(43);
const ID = '00000000-0000-4000-8000-000000000001';
const BASE = 'https://example.invalid';
const notice = {
  id: ID, kind: 'account_suspended', scope: 'account', message: 'Explain only what the rider needs to know.',
  until: null, appealBy: 2_000_000_000_000, appealSubmittedAt: null, source: 'report', automatedDetection: false,
  internalStaffNote: 'Staff-only fixture', guideline: { heading: 'Ride safely' },
};
const signedOut = { error: 'account_suspended', notice, appealToken: TOKEN };
const json = (value: unknown, status: number) => Response.json(value, { status });

test('proved suspension submits to its own endpoint using only the scoped header', async () => {
  const requests: { url: string; options?: RequestInit }[] = [];
  const client = new RiderCommsClient(BASE, async (url, options) => {
    requests.push({ url: String(url), options });
    return requests.length === 1 ? json(signedOut, 403) : json({ ok: true }, 201);
  });
  let handoff: SuspendedSignIn | undefined;
  await assert.rejects(client.logIn('fixture', 'not-a-password'), (error) => {
    assert.ok(error instanceof SuspendedSignIn);
    assert.doesNotMatch(String(error) + JSON.stringify(error) + JSON.stringify(error.notice), RegExp(TOKEN));
    assert.doesNotMatch(JSON.stringify(error.notice), /Staff-only|internalStaffNote/);
    handoff = error;
    return true;
  });
  const controller = new AbortController();
  assert.ok(handoff);
  assert.equal(await handoff.submit('  ', controller.signal), 'invalid_statement');
  assert.equal(await handoff.submit('x'.repeat(2001), controller.signal), 'invalid_statement');
  assert.equal(requests.length, 1);
  assert.equal(await handoff.submit(' Please review this decision. ', controller.signal), 'submitted');
  assert.equal(requests[1]?.url, BASE + '/auth/appeals/' + ID + '/submit');
  assert.equal(requests[1]?.options?.method, 'POST');
  assert.deepEqual(requests[1]?.options?.headers, {
    Authorization: 'Appeal ' + TOKEN, 'Content-Type': 'application/json',
  });
  assert.deepEqual(JSON.parse(String(requests[1]?.options?.body)), { statement: 'Please review this decision.' });
  assert.equal(requests[1]?.options?.credentials, 'omit');
  assert.equal(requests[1]?.options?.redirect, 'error');
  assert.equal(requests[1]?.options?.cache, 'no-store');
});

test('older and malformed suspension responses retain only the public code', async () => {
  for (const payload of [{ error: 'account_suspended' }, { ...signedOut, notice: { ...notice, id: '../outside' } }]) {
    const client = new RiderCommsClient(BASE, async () => json(payload, 403));
    await assert.rejects(client.logIn('fixture', 'not-a-password'), (error) => {
      assert.ok(error instanceof ApiError);
      assert.deepEqual(error.body, { error: 'account_suspended' });
      assert.doesNotMatch(String(error), RegExp(TOKEN));
      return true;
    });
  }
});

test('the same scoped handoff applies to Apple redemption, with safe failure messages', async () => {
  const controller = new AbortController();
  let next = 404;
  const client = new RiderCommsClient(BASE, async (url) => String(url).endsWith('/auth/apple/complete')
    ? json(signedOut, 403) : json({ error: TOKEN }, next));
  let handoff: SuspendedSignIn | undefined;
  await assert.rejects(client.completeAppleSignIn({
    purpose: 'login', challengeId: 'fixture', identityToken: ' fixture', authorizationCode: 'fixture',
  }, null, controller.signal), (error) => {
    assert.ok(error instanceof SuspendedSignIn);
    handoff = error;
    return true;
  });
  assert.ok(handoff);
  assert.equal(await handoff.submit('Check this', controller.signal), 'expired');
  next = 409;
  assert.equal(await handoff.submit('Check this', controller.signal), 'already_submitted');
  next = 429;
  assert.equal(await handoff.submit('Check this', controller.signal), 'rate_limited');
  next = 400;
  assert.equal(await handoff.submit('Check this', controller.signal), 'invalid_statement');
  next = 500;
  assert.equal(await handoff.submit('Check this', controller.signal), 'unavailable');
  next = 200;
  assert.equal(await handoff.submit('Check this', controller.signal), 'unavailable');
});
