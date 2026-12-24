import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RiderCommsClient } from '../src/api/client.ts';

test('uses signed-in read, preference and eligible item endpoints', async () => {
  const calls: Array<{ path: string; method: string | undefined; body: unknown }> = [];
  const results: unknown[] = [{ items: [], offersEnabled: false }, { offersEnabled: true }, { readAt: 123 }];
  const transport: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer synthetic-session');
    calls.push({ path: new URL(String(input)).pathname, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(results.shift()), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const client = new RiderCommsClient('https://inbox.example.test', transport, 'synthetic-session');
  assert.deepEqual(await client.getMemberInbox(), { items: [], offersEnabled: false });
  assert.deepEqual(await client.setMemberInboxOffers(true), { offersEnabled: true });
  assert.deepEqual(await client.markMemberInboxRead('6a995d03-9cb0-43b9-8b10-f962e4357651'), { readAt: 123 });
  assert.deepEqual(calls, [
    { path: '/inbox', method: 'GET', body: undefined },
    { path: '/inbox/preferences', method: 'PATCH', body: { offersEnabled: true } },
    { path: '/inbox/6a995d03-9cb0-43b9-8b10-f962e4357651/read', method: 'POST', body: undefined },
  ]);
});

test('private support uses the current signed-in client, rejects invalid keys, and distinguishes unavailable from failed', async () => {
  const reference = '10000000-0000-4000-8000-000000000001';
  const submissionId = '10000000-0000-4000-8000-000000000002';
  const valid = { reference, updatedAt: 12 };
  const calls: { path: string; method: string | undefined; body?: unknown }[] = [];
  const responses = [
    [200, { items: [valid, { reference: 'wrong', updatedAt: 12 }, { reference, updatedAt: 1.2 }] }],
    [404, { error: 'not_found' }],
    [503, { error: 'temporarily_unavailable' }],
    [200, { case: { reference }, messages: [] }],
    [201, { state: 'submitted' }],
  ] as const;
  let next = 0;
  const transport: typeof fetch = async (input, init) => {
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-rider');
    calls.push({ path: new URL(String(input)).pathname, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const [status, payload] = responses[next++]!;
    return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
  };
  const client = new RiderCommsClient('https://inbox.example.test', transport, 'synthetic-rider');
  const signal = new AbortController().signal;
  assert.deepEqual(await client.getPrivateSupportCases(signal), [valid]);
  assert.deepEqual(await client.getPrivateSupportCases(signal), []);
  await assert.rejects(client.getPrivateSupportCases(signal), { status: 503 });
  assert.throws(() => client.getPrivateSupportCase('not-a-reference', signal));
  assert.throws(() => client.submitPrivateSupportFollowUp(reference, submissionId, ' ', signal));
  assert.throws(() => client.submitPrivateSupportFollowUp(reference, 'not-a-reference', 'Message', signal));
  assert.deepEqual(await client.getPrivateSupportCase(reference, signal), { case: { reference }, messages: [] });
  assert.deepEqual(await client.submitPrivateSupportFollowUp(reference, submissionId, 'Message', signal), { state: 'submitted' });
  assert.deepEqual(calls, [
    { path: '/account/support/cases', method: 'GET', body: undefined },
    { path: '/account/support/cases', method: 'GET', body: undefined },
    { path: '/account/support/cases', method: 'GET', body: undefined },
    { path: '/account/support/cases/' + reference, method: 'GET', body: undefined },
    { path: '/account/support/cases/' + reference + '/follow-up', method: 'POST', body: { submissionId, message: 'Message' } },
  ]);
});
