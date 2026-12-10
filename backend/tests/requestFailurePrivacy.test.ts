import assert from 'node:assert/strict';
import { it } from 'node:test';
import { configureErrorAlerts, ErrorAlerter } from '../src/errorAlerts.ts';
import { authenticatedFetch, startTestServer } from './httpTestUtils.ts';

it('correlates an unexpected 500 without exposing private request or exception details', async (t) => {
  const sent: string[] = [];
  const finished: unknown[] = [];
  const alert = new ErrorAlerter({
    recipients: async () => ['fixture@example.test'],
    send: async (_to, _subject, text) => { sent.push(text); return true; },
    environment: 'test',
  });
  configureErrorAlerts(alert);
  const errors = t.mock.method(console, 'error', () => undefined);
  const ctx = startTestServer({
    billingStore: {
      status: async () => { throw new Error('synthetic-private-provider-note'); },
      verifyPurchase: async () => { throw new Error('not called'); },
      refresh: async () => { throw new Error('not called'); },
    },
    rateLimitStore: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    socialActivityStore: { touch: async () => undefined, getFriendActivity: async () => [] },
    logger: (entry) => { finished.push(entry); },
  });
  t.after(async () => { configureErrorAlerts(undefined); await ctx.close(); });
  await ctx.ready;

  const res = await authenticatedFetch(ctx, 'synthetic-private-rider', '/billing?fixture=synthetic-private-query', {
    headers: { 'X-Request-ID': 'synthetic-private-client-id' },
  });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'internal_error' });
  const id = res.headers.get('X-Request-ID');
  assert.match(id ?? '', /^[0-9a-f-]{36}$/);
  await alert.flush();
  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.includes(`HTTP 500 (request ${id})`));
  assert.equal(errors.mock.callCount(), 1);
  const logged = JSON.parse(String(errors.mock.calls[0]?.arguments[0]));
  assert.equal(logged.event, 'request_failed');
  assert.equal(logged.requestId, id);
  assert.equal(logged.status, 500);
  for (const key of ['message', 'stack', 'path', 'method', 'riderId', 'clientAddress']) {
    assert.ok(!(key in logged), `unexpected log field ${key}`);
  }
  assert.doesNotMatch(JSON.stringify({ logged, sent, finished }), /synthetic-private|\/billing/);
  assert.deepEqual(finished, []);
});
