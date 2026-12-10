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
