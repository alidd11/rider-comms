import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTestServer } from './httpTestUtils.ts';

test('retired and branded browser origins cannot mint voice credentials, without changing staff access', async () => {
  const allowedOrigins = ['https://alidd11.github.io', 'https://staff.btslabs.co.uk'];
  const server = startTestServer({ allowedOrigins });
  try {
    await server.ready;
    for (const path of ['/voice/token', '/v1/voice/token']) {
      for (const origin of [...allowedOrigins, 'https://btslabs.co.uk', 'null']) {
        const preflight = await fetch(server.baseUrl() + path, {
          method: 'OPTIONS',
          headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
        });
        assert.equal(preflight.status, 403, origin + path);
        assert.equal(preflight.headers.get('access-control-allow-origin'), null);
        assert.match(preflight.headers.get('vary') ?? '', /Origin/);
        const actual = await fetch(server.baseUrl() + path, {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json', Authorization: 'Bearer disposable-invalid-token' },
          body: JSON.stringify({ target: 'channel' }),
        });
        assert.equal(actual.status, 403);
        assert.deepEqual(await actual.json(), { error: 'origin_not_allowed' });
      }
      const unauthenticatedNative = await fetch(server.baseUrl() + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'channel' }),
      });
      assert.equal(unauthenticatedNative.status, 401, 'Native request still requires authentication');
    }
    const staff = await fetch(server.baseUrl() + '/admin/revenue', {
      method: 'OPTIONS',
      headers: { Origin: allowedOrigins[1]!, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    assert.equal(staff.status, 204);
    assert.equal(staff.headers.get('access-control-allow-origin'), allowedOrigins[1]);
  } finally { await server.close(); }
});
