import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { AccountApiError, AccountConnectionError, RiderAccountClient, accountErrorMessage, RESET_SENT_TEXT, isSocialPilotBootstrap } from '../src/authClient.ts';
import type { TokenStorage } from '../src/authClient.ts';

function response(code: number, body: unknown) {
  if (code === 204) return new Response(null, { status: 204 });
  return new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } });
}
function environment(initial: string | null = null) {
  let stored = initial;
  let clears = 0;
  const calls: { pathname: string; body: unknown; method: string; authenticated: boolean }[] = [];
  const queue: Response[] = [];
  const storage: TokenStorage = {
    read: async () => stored,
    write: async value => { stored = value; },
    clear: async () => { stored = null; clears += 1; },
  };
  const transport = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({
      pathname: new URL(url).pathname,
      method: String(init.method),
      body: init.body ? JSON.parse(String(init.body)) as unknown : undefined,
      authenticated: Boolean((init.headers as Record<string, string>).Authorization),
    });
    const next = queue.shift();
    if (!next) throw Error('Mock request was not configured');
    return next;
  };
  const client = new RiderAccountClient(storage, transport);
  return { client, calls, queue, get stored() { return stored; }, get clears() { return clears; } };
}
function identity(overrides: Record<string, unknown> = {}) {
  return { riderId: randomUUID(), username: 'test-rider', emailVerified: false,
    termsAccepted: true, termsVersion: 'terms-test-version', ...overrides };
}
test('shared account login validates /auth/me and persists token only after full-account identity', async () => {
  const env = environment();
  const user = identity();
  const issued = randomUUID();
  const secret = randomUUID();
  env.queue.push(response(200, { riderId: user.riderId, token: issued, emailVerified: false, termsAccepted: true }),
    response(200, user));
  const result = await env.client.login('test-rider', secret, 'Rider Social on web');
  assert.equal(result.riderId, user.riderId);
  assert.equal(env.stored, issued);
  assert.deepEqual(env.calls.map(x => x.pathname), ['/auth/login', '/auth/me']);
  assert.equal(env.calls[0].authenticated, false);
  assert.equal(env.calls[1].authenticated, true);
  assert.equal((env.calls[0].body as Record<string, unknown>).deviceName, 'Rider Social on web');
  assert.equal((env.calls[0].body as Record<string, unknown>).password, secret);
});
test('failed browser connection is distinct from invalid credentials and never persists a token', async () => {
  let stored: string | null = null;
  const storage: TokenStorage = {
    read: async () => stored,
    write: async value => { stored = value; },
    clear: async () => { stored = null; },
  };
  let requests = 0;
  const client = new RiderAccountClient(storage, async () => {
    requests += 1;
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(client.login('sample-rider', randomUUID(), 'Test device'), error =>
    error instanceof AccountConnectionError && !(error instanceof AccountApiError));
  assert.equal(stored, null);
  assert.equal(requests, 1);
  assert.match(accountErrorMessage(new AccountConnectionError()), /can’t connect/i);
});
test('login errors map backend response codes, including rate limits and suspended accounts', async () => {
  const codes: Array<[number, string]> = [
    [401, 'invalid_credentials'], [403, 'account_suspended'], [429, 'rate_limited'],
    [409, 'username_taken'], [409, 'email_taken'], [400, 'invalid_username'],
    [400, 'invalid_email'], [400, 'weak_password'],
    [400, 'objectionable_username'], [400, 'terms_not_accepted'],
  ];
  for (const [status, code] of codes) {
    const env = environment();
    env.queue.push(response(status, { error: code }));
    await assert.rejects(env.client.login('rider', randomUUID(), 'Test device'),
      (error: unknown) => error instanceof AccountApiError && error.status === status && error.code === code);
    assert.equal(env.stored, null);
  }
  assert.equal(accountErrorMessage(new AccountApiError(429, 'rate_limited')),
    'Too many attempts. Try again in a few minutes.');
  assert.equal(accountErrorMessage(new AccountApiError(403, 'account_suspended')).includes('suspended'), true);
});
test('signup never submits acceptTerms without explicit consent', async () => {
  const env = environment();
  await assert.rejects(env.client.signup('rider', 'rider@example.invalid', randomUUID(), 'Test device', false),
    (error: unknown) => error instanceof AccountApiError && error.code === 'terms_not_accepted');
  assert.equal(env.calls.length, 0);
  const user = identity();
  env.queue.push(response(201, { riderId: user.riderId, token: randomUUID(), emailVerified: false, termsAccepted: true }),
    response(200, user));
  await env.client.signup('rider', 'rider@example.invalid', randomUUID(), 'Test device', true);
  assert.equal((env.calls[0].body as Record<string, unknown>).acceptTerms, true);
  assert.equal(env.calls[0].pathname, '/auth/signup');
});
test('cold launch rejects null-username guest and clears its token', async () => {
  const env = environment(randomUUID());
  env.queue.push(response(200, identity({ username: null })));
  assert.equal(await env.client.restore(), null);
  assert.equal(env.stored, null);
  assert.equal(env.client.identity, null);
  assert.equal(env.clears, 1);
});
test('a protected 401 clears the session, notifies the UI, and is not retried', async () => {
  const env = environment(randomUUID());
  const user = identity();
  let expired = 0;
  env.client.setSessionExpiredHandler(() => { expired += 1; });
  env.queue.push(response(200, user));
  assert.equal((await env.client.restore())?.username, user.username);
  env.queue.push(response(401, { error: 'invalid_session' }));
  await assert.rejects(env.client.friends(), (error: unknown) =>
    error instanceof AccountApiError && error.status === 401);
  assert.equal(env.stored, null);
  assert.equal(expired, 1);
  assert.deepEqual(env.calls.map(c => c.pathname), ['/auth/me', '/riders/' + user.riderId + '/friends']);
});
test('403 read-only feature errors never clear an otherwise valid session', async () => {
  const env = environment(randomUUID());
  const user = identity();
  env.queue.push(response(200, user), response(403, { error: 'not_verified' }));
  await env.client.restore();
  await assert.rejects(env.client.conversations(), (error: unknown) => error instanceof AccountApiError && error.status === 403);
  assert.notEqual(env.stored, null);
  assert.match(accountErrorMessage(new AccountApiError(403, 'not_verified')), /Verify your email/);
});
test('failed full-account validation revokes the newly issued server session and clears local credentials', async () => {
  const env = environment();
  const issuedId = 'rider-test-001';
  env.queue.push(
    response(200, { riderId: issuedId, token: randomUUID(), emailVerified: true, termsAccepted: true }),
    response(200, identity({ riderId: issuedId, username: null })),
    response(204, null),
  );
  await assert.rejects(env.client.login('rider', randomUUID(), 'Test device'),
    (error: unknown) => error instanceof AccountApiError && error.code === 'full_account_required');
  assert.equal(env.stored, null);
  assert.equal(env.client.identity, null);
  assert.deepEqual(env.calls.map(call => call.pathname), ['/auth/login', '/auth/me', '/auth/logout']);
});
test('rejected login token does not trigger an extra revoke request after a server 401', async () => {
  const env = environment();
  env.queue.push(
    response(200, { riderId: 'rider-test-001', token: randomUUID(),
      emailVerified: true, termsAccepted: true }),
    response(401, { error: 'invalid_session' }),
  );
  await assert.rejects(env.client.login('rider', randomUUID(), 'Test device'),
    (error: unknown) => error instanceof AccountApiError && error.status === 401);
  assert.equal(env.stored, null);
  assert.equal(env.client.identity, null);
  assert.deepEqual(env.calls.map(call => call.pathname), ['/auth/login', '/auth/me']);
});
test('identity mismatch revokes newly issued login token before local clear', async () => {
  const env = environment();
  env.queue.push(
    response(200, { riderId: 'rider-test-001', token: randomUUID(),
      emailVerified: true, termsAccepted: true }),
    response(200, identity({ riderId: 'different-rider-002' })),
    response(204, null),
  );
  await assert.rejects(env.client.login('rider', randomUUID(), 'Test device'),
    (error: unknown) => error instanceof AccountApiError && error.code === 'identity_mismatch');
  assert.equal(env.stored, null);
  assert.equal(env.client.identity, null);
  assert.deepEqual(env.calls.map(call => call.pathname), ['/auth/login', '/auth/me', '/auth/logout']);
});
test('logout revokes server token and always deletes local token, including server errors', async () => {
  for (const status of [204, 401, 500]) {
    const env = environment(randomUUID());
    env.queue.push(response(200, identity()));
    await env.client.restore();
    env.queue.push(response(status, status === 204 ? null : { error: 'unavailable' }));
    if (status === 500) await assert.rejects(env.client.logout());
    else await env.client.logout();
    assert.equal(env.stored, null);
    assert.equal(env.client.identity, null);
    assert.equal(env.calls.at(-1)?.pathname, '/auth/logout');
  }
});
test('password reset always displays the account-enumeration-safe message', async () => {
  const env = environment();
  env.queue.push(response(202, { accepted: true }));
  await env.client.requestPasswordReset(' person@example.invalid ');
  assert.equal(RESET_SENT_TEXT, "If that email has an account, we've sent a reset link.");
  assert.equal(env.calls[0].authenticated, false);
});
test('terms acceptance uses only current /auth/me termsVersion', async () => {
  const env = environment(randomUUID());
  const user = identity({ termsAccepted: false });
  env.queue.push(response(200, user));
  await env.client.restore();
  await assert.rejects(env.client.acceptTerms('outdated'), (error: unknown) =>
    error instanceof AccountApiError && error.status === 409);
  env.queue.push(response(200, { accepted: true }), response(200, identity({
    riderId: user.riderId, termsAccepted: true,
  })));
  const accepted = await env.client.acceptTerms('terms-test-version');
  assert.equal(accepted.termsAccepted, true);
  assert.deepEqual(env.calls.slice(-2).map(c => c.pathname), ['/auth/accept-terms', '/auth/me']);
});

test('stalled cold-start request times out, shows a connection error and preserves saved token', async () => {
  const token = randomUUID();
  let stored: string | null = token;
  let aborted = 0;
  const storage: TokenStorage = {
    read: async () => stored,
    write: async value => { stored = value; },
    clear: async () => { stored = null; },
  };
  const hangingTransport = (_url: string, init: RequestInit): Promise<Response> =>
    new Promise((_resolve, reject) => {
      const signal = init.signal;
      if (signal?.aborted) { reject(Error('synthetic timeout')); return; }
      signal?.addEventListener('abort', () => {
        aborted += 1;
        reject(Error('synthetic timeout'));
      }, { once: true });
    });
  const client = new RiderAccountClient(storage, hangingTransport,
    'https://fixture.invalid', 25);
  await assert.rejects(client.restore(),
    (error: unknown) => error instanceof AccountConnectionError);
  assert.equal(aborted, 1);
  // A network outage is never proof that the account is revoked.
  assert.equal(stored, token);
});

test('pilot bootstrap requires an exact contract, keeps a 403 session signed in', async () => {
  const valid = { entitlement: 'pilot', policyVersion: 'social-pilot-v1', capabilities: {
  mediaUpload: false, privatePosting: false, publicPosting: false,
  liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false } };
  assert.equal(isSocialPilotBootstrap(valid), true);
  // Open testing replies "beta", and a server may turn capabilities on.
  assert.equal(isSocialPilotBootstrap({ ...valid, entitlement: 'beta', policyVersion: 'social-open-beta-v1' }), true);
  assert.equal(isSocialPilotBootstrap({ ...valid, capabilities: { ...valid.capabilities, mediaUpload: true } }), true);
  for (const bad of [null, [], { ...valid, entitlement: 'public' },
    { ...valid, policyVersion: 'wrong' }, { ...valid, entitlement: 'beta' },
    { ...valid, capabilities: null },
    { ...valid, capabilities: [] }, { ...valid, capabilities: { ...valid.capabilities, publicPosting: 'yes' } },
    { ...valid, capabilities: { ...valid.capabilities, creatorPayouts: undefined } }])
    assert.equal(isSocialPilotBootstrap(bad), false);
  const env = environment(randomUUID());
  env.queue.push(response(200, identity()), response(200, valid));
  await env.client.restore();
  assert.deepEqual(await env.client.socialBootstrap(), valid);
  assert.equal(env.calls.at(-1)?.pathname, '/social/bootstrap');
  assert.equal(env.calls.at(-1)?.authenticated, true);
  env.queue.push(response(403, { error: 'social_beta_not_enabled' }));
  await assert.rejects(env.client.socialBootstrap(), (err: unknown) =>
    err instanceof AccountApiError && err.status === 403 && err.code === 'social_beta_not_enabled');
  assert.notEqual(env.stored, null);
  env.queue.push(response(200, { entitlement: 'pilot' }));
  await assert.rejects(env.client.socialBootstrap(), (err: unknown) =>
    err instanceof AccountApiError && err.code === 'invalid_social_bootstrap');
  assert.notEqual(env.stored, null);
});
test('a post can be fetched again for fresh media links', async () => {
  const env = environment(randomUUID());
  env.queue.push(response(200, identity()));
  await env.client.restore();
  const post = { id: randomUUID(), authorId: 'rider_x', kind: 'photo', caption: '', createdAt: 1, hidden: false, media: [] };
  env.queue.push(response(200, { post }));
  assert.deepEqual(await env.client.socialPost(post.id), post);
  assert.deepEqual([env.calls.at(-1)!.method, env.calls.at(-1)!.pathname], ['GET', '/social/posts/' + post.id]);
});
test('profile edits are saved to the signed-in rider\'s shared Rider Comms profile', async () => {
  const env = environment(randomUUID());
  const user = identity();
  env.queue.push(response(200, user));
  await env.client.restore();
  const saved = { riderId: user.riderId, displayName: 'Sam', handle: 'sam', avatarId: 'ridge', bio: 'Sunday rides.' };
  env.queue.push(response(200, saved));
  assert.deepEqual(await env.client.updateOwnProfile({ bio: 'Sunday rides.', avatarId: 'ridge' }), saved);
  const call = env.calls.at(-1)!;
  assert.deepEqual([call.method, call.pathname, call.authenticated], ['PUT', '/riders/' + user.riderId + '/profile', true]);
  assert.deepEqual(call.body, { bio: 'Sunday rides.', avatarId: 'ridge' });

  env.queue.push(response(400, { error: 'objectionable_content' }));
  await assert.rejects(env.client.updateOwnProfile({ bio: 'x' }),
    (error: unknown) => error instanceof AccountApiError && error.code === 'objectionable_content');
});
test('a signed-out client never sends a profile edit', async () => {
  const env = environment();
  await assert.rejects(env.client.updateOwnProfile({ bio: 'x' }),
    (error: unknown) => error instanceof AccountApiError && error.status === 401);
  assert.equal(env.calls.length, 0);
});

test('cancels an authenticated media upload without clearing the session or changing redirect policy', async () => {
  const token = randomUUID();
  let stored: string | null = token;
  const storage: TokenStorage = { read: async () => stored, write: async value => { stored = value; }, clear: async () => { stored = null; } };
  const user = identity();
  const controller = new AbortController();
  let started = false;
  const client = new RiderAccountClient(storage, async (url, init) => {
    if (new URL(url).pathname === '/auth/me') return response(200, user);
    assert.equal(init.redirect, 'error');
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer ' + token);
    started = true;
    return new Promise<Response>((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
      controller.abort();
    });
  });
  await client.restore();
  await assert.rejects(client.uploadSocialMedia(new Blob(['file']), 'image/jpeg', controller.signal), AccountConnectionError);
  assert.equal(started, true);
  assert.equal(stored, token);
});


test('step-up wrong password and malformed success do not clear the current session', async () => {
  const token = randomUUID(), env = environment(token);
  env.queue.push(response(200, identity()), response(401, { error: 'invalid_credentials' }),
    response(200, { reauthenticated: true }), response(200, { reauthenticated: true, validForMs: 900_000 }));
  await env.client.restore();
  const current = env.client.bindAccountSession();
  await assert.rejects(env.client.reauthenticate('synthetic-input'),
    error => error instanceof AccountApiError && error.code === 'invalid_credentials');
  await assert.rejects(env.client.reauthenticate('synthetic-input'),
    error => error instanceof AccountApiError && error.code === 'invalid_reauth_response');
  await env.client.reauthenticate('synthetic-input');
  assert.equal(env.stored, token);
  assert.equal(env.clears, 0);
  assert.equal(current(), true);
  assert.ok(env.calls.slice(1).every(call => call.authenticated && call.method === 'POST' && call.pathname === '/auth/reauthenticate'));
});

test('late password proof cannot carry a confirmed deletion to a new session', async () => {
  let token = 'previous-synthetic-token';
  let finish!: (value: Response) => void;
  const held = new Promise<Response>(resolve => { finish = resolve; });
  const next = identity();
  let me = identity();
  const client = new RiderAccountClient({
    read: async () => token,
    write: async value => { token = value; },
    clear: async () => { token = ''; },
  }, async url => {
    const path = new URL(url).pathname;
    if (path === '/auth/me') return response(200, me);
    if (path === '/auth/logout') return response(204, undefined);
    if (path === '/auth/login') {
      me = next;
      return response(200, { ...me, token: 'next-synthetic-token' });
    }
    if (path === '/auth/reauthenticate') return held;
    throw Error('Unexpected fixture request');
  });
  await client.restore();
  const current = client.bindAccountSession();
  const rejected = assert.rejects(client.reauthenticate('synthetic-input'),
    error => error instanceof AccountApiError && error.code === 'session_changed');
  await client.logout();
  await client.login('next-test-rider', 'synthetic-login', 'fixture');
  finish(response(200, { reauthenticated: true, validForMs: 900_000 }));
  await rejected;
  assert.equal(current(), false);
  assert.equal(token, 'next-synthetic-token');
  assert.equal(client.identity?.riderId, next.riderId);
});
