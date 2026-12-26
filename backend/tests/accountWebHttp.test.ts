import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startTestServer } from './httpTestUtils.ts';

test('the real HTTP boundary supports only the two opted-in account preflights', async () => {
  const previous = process.env.ACCOUNT_WEB_ACTIONS_ENABLED;
  const origin = 'https://btslabs.co.uk';
  const server = startTestServer({ allowedOrigins: ['https://trusted-origin.example.test'] });
  try {
    await server.ready;
    const preflight = (path: string, from = origin) => fetch(server.baseUrl() + path, {
      method: 'OPTIONS',
      headers: { Origin: from, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    });
    process.env.ACCOUNT_WEB_ACTIONS_ENABLED = 'false';
    assert.equal((await preflight('/auth/verify-email')).status, 403);
    process.env.ACCOUNT_WEB_ACTIONS_ENABLED = 'true';
    for (const path of ['/auth/verify-email','/auth/password-reset/confirm']) {
      const result = await preflight(path);
      assert.equal(result.status, 204);
      assert.equal(result.headers.get('access-control-allow-origin'), origin);
      assert.equal(result.headers.get('access-control-allow-credentials'), null);
      assert.equal(result.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await preflight('/admin/me')).status, 403);
    assert.equal((await preflight('/auth/password-reset/request')).status, 403);
    assert.equal((await preflight('/auth/verify-email', 'https://other.example.test')).status, 403);
    assert.equal((await preflight('/messages', 'https://trusted-origin.example.test')).status, 204);
    const retired = await preflight('/messages', 'https://alidd11.github.io');
    assert.equal(retired.status, 403);
    assert.equal(retired.headers.get('access-control-allow-origin'), null);
  } finally {
    if (previous === undefined) delete process.env.ACCOUNT_WEB_ACTIONS_ENABLED;
    else process.env.ACCOUNT_WEB_ACTIONS_ENABLED = previous;
    await server.close();
  }
});
