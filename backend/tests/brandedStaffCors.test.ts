import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAllowedOrigins } from '../src/server.ts';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { TOTP_STEP_SECONDS, totpAt } from '../src/staffMfa.ts';
import { startTestServer } from './httpTestUtils.ts';

const legacy = 'https://alidd11.github.io';
const branded = 'https://staff.btslabs.co.uk';

test('Staff Hub preflights use only explicitly configured browser origins', async () => {
  for (const staged of [false, true]) {
    const server = startTestServer({
      allowedOrigins: parseAllowedOrigins(staged ? [legacy, branded].join(',') : legacy),
    });
    try {
      await server.ready;
      for (const [path, method, header] of [
        ['/auth/staff-login', 'POST', 'content-type'],
        ['/v1/admin/me', 'GET', 'authorization'],
        ['/auth/logout', 'POST', 'authorization'],
      ]) {
        for (const origin of [legacy, branded, 'https://btslabs.co.uk', 'https://preview.btslabs.co.uk']) {
          const allowed = origin === legacy || (staged && origin === branded);
          const response = await fetch(server.baseUrl() + path, {
            method: 'OPTIONS',
            headers: { Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': header },
          });
          assert.equal(response.status, allowed ? 204 : 403, `${path} from ${origin}`);
          assert.equal(response.headers.get('access-control-allow-origin'), allowed ? origin : null);
          assert.equal(response.headers.get('access-control-allow-credentials'), null);
          assert.match(response.headers.get('vary') ?? '', /Origin/);
        }
      }
      if (staged) {
        const unauthenticated = await fetch(server.baseUrl() + '/admin/me', { headers: { Origin: branded } });
        assert.equal(unauthenticated.status, 401, 'configured browser origin does not grant staff identity');
        assert.equal(unauthenticated.headers.get('access-control-allow-origin'), branded);
      }
    } finally {
      await server.close();
    }
  }
});

test('rehearses branded and legacy Staff Hub sign-in with real role, MFA and recovery state', {
  skip: !process.env.DATABASE_URL && 'requires isolated PostgreSQL',
}, async (t) => {
  const oldKey = process.env.STAFF_MFA_ENCRYPTION_KEY;
  process.env.STAFF_MFA_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  t.after(() => {
    if (oldKey === undefined) delete process.env.STAFF_MFA_ENCRYPTION_KEY;
    else process.env.STAFF_MFA_ENCRYPTION_KEY = oldKey;
  });
  await ensureMigrated();
  const server = startTestServer({ allowedOrigins: parseAllowedOrigins([legacy, branded].join(',')) });
  const ids: string[] = [];
  const password = 'Local-Staff-Fixture-Only-2026';
  const suffix = Date.now().toString(36);
  const staffName = 'cut_staff_' + suffix;
  const riderName = 'cut_rider_' + suffix;
  try {
    await server.ready;
    for (const username of [staffName, riderName]) {
      const signed = await server.authStore.signUp(username, username + '@example.com', password);
      assert.ok('riderId' in signed);
      ids.push(signed.riderId);
    }
    await getPool().query(
      "INSERT INTO staff_roles (rider_id, role, granted_by, granted_at) VALUES ($1, 'moderator', $1, 0)",
      [ids[0]],
    );

    const call = async (origin: string, path: string, method: 'POST' | 'GET', body?: unknown, token?: string) => {
      const headers = { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}) };
      // Replay the CORS contract a browser must satisfy before this cross-origin request.
      const requested = Object.keys(headers).filter((key) => key !== 'Origin').map((key) => key.toLowerCase());
      if (requested.length) {
        const preflight = await fetch(server.baseUrl() + path, { method: 'OPTIONS', headers: {
          Origin: origin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': requested.join(','),
        } });
        assert.equal(preflight.status, 204, `${method} ${path} from ${origin}`);
        assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
      }
      const response = await fetch(server.baseUrl() + path, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
      });
      assert.equal(response.headers.get('access-control-allow-origin'), origin);
      return response;
    };
    const login = (origin: string, username: string, code?: string) =>
      call(origin, '/auth/staff-login', 'POST', { username, password, deviceName: 'Local staff rehearsal', ...(code ? { code } : {}) });

    const ordinary = await login(branded, riderName);
    assert.equal(ordinary.status, 403);
    assert.deepEqual(await ordinary.json(), { error: 'staff_only' });

    const first = await login(legacy, staffName);
    assert.equal(first.status, 200);
    const { token: legacyToken } = await first.json() as { token: string };
    assert.equal((await call(legacy, '/auth/reauthenticate', 'POST', { password }, legacyToken)).status, 200);
    const setup = await call(legacy, '/admin/mfa/setup', 'POST', {}, legacyToken);
    assert.equal(setup.status, 200);
    const { secret } = await setup.json() as { secret: string };
    const step = Math.floor(Date.now() / 1000 / TOTP_STEP_SECONDS);
    const confirm = await call(legacy, '/admin/mfa/confirm', 'POST', { code: totpAt(secret, step) }, legacyToken);
    assert.equal(confirm.status, 200);
    const { recoveryCodes } = await confirm.json() as { recoveryCodes: string[] };

    const needsMfa = await login(branded, staffName);
    assert.equal(needsMfa.status, 401);
    assert.deepEqual(await needsMfa.json(), { error: 'mfa_required' });
    const recovery = await login(branded, staffName, recoveryCodes[0]);
    assert.equal(recovery.status, 200);
    const { token: brandedToken } = await recovery.json() as { token: string };
    const me = await call(branded, '/admin/me', 'GET', undefined, brandedToken);
    assert.equal(me.status, 200);
    assert.equal(((await me.json()) as { role: string }).role, 'moderator');
    assert.equal((await call(branded, '/admin/staff', 'GET', undefined, brandedToken)).status, 403);
    assert.equal((await login(legacy, staffName, recoveryCodes[0])).status, 401, 'recovery code is single-use across both origins');
    const authenticator = await login(legacy, staffName, totpAt(secret, step + 1));
    assert.equal(authenticator.status, 200, 'legacy sign-in still works with the existing authenticator');
    assert.equal((await call(branded, '/auth/logout', 'POST', undefined, brandedToken)).status, 204);
    assert.equal((await call(branded, '/admin/me', 'GET', undefined, brandedToken)).status, 401);
    const { token: fallbackToken } = await authenticator.json() as { token: string };
    assert.equal((await call(legacy, '/admin/me', 'GET', undefined, fallbackToken)).status, 200, 'signing out on branded leaves the separate legacy session valid');
    assert.equal((await call(legacy, '/auth/logout', 'POST', undefined, fallbackToken)).status, 204);
    assert.equal((await call(legacy, '/auth/logout', 'POST', undefined, legacyToken)).status, 204);
  } finally {
    await server.close();
    if (ids.length) await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [ids]);
    await resetDbForTests();
  }
});

test('branded site can submit the public partner form without gaining staff API access', async () => {
  const server = startTestServer({ allowedOrigins: [branded] });
  const site = 'https://btslabs.co.uk';
  try {
    await server.ready;
    for (const [origin, path, method, status] of [
      [site, '/partners/apply', 'POST', 204],
      [site, '/partners/apply', 'GET', 403],
      [site, '/admin/partners/summary', 'GET', 403],
      ['https://preview.btslabs.co.uk', '/partners/apply', 'POST', 403],
    ] as const) {
      const res = await fetch(server.baseUrl() + path, { method: 'OPTIONS', headers: {
        Origin: origin, 'Access-Control-Request-Method': method,
        'Access-Control-Request-Headers': 'content-type',
      } });
      assert.equal(res.status, status, path);
      assert.equal(res.headers.get('access-control-allow-origin'), status === 204 ? site : null);
    }
    const rejected = await fetch(server.baseUrl() + '/partners/apply', {
      method: 'POST', headers: { Origin: site, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(rejected.status, 400);
    assert.equal((await rejected.json()).error, 'terms_not_accepted');
  } finally {
    await server.close();
  }
});
