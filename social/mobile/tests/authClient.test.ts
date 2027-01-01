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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

test('old successful identity restoration never overwrites a new signed-in account', async () => {
  let stored: string | null = 'old-token';
  const old = identity(), next = identity();
  const oldMe = deferred<Response>(), started = deferred<void>();
  const client = new RiderAccountClient({
    read: async () => stored, write: async token => { stored = token; }, clear: async () => { stored = null; },
  }, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/me' && token === 'Bearer old-token') { started.resolve(); return oldMe.promise; }
    if (path === '/auth/login') return response(200, { riderId: next.riderId, token: 'new-token' });
    if (path === '/auth/me' && token === 'Bearer new-token') return response(200, next);
    if (path === '/auth/logout') return response(204, null);
    throw Error('Unexpected fixture request ' + path);
  });
  const restore = client.restore();
  await started.promise;
  await client.logout();
  await client.login('next-rider', 'test-password', 'fixture');
  oldMe.resolve(response(200, old));
  await assert.rejects(restore, (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  assert.equal(client.identity?.riderId, next.riderId);
  assert.equal(stored, 'new-token');
});

test('a delayed old logout cannot clear credentials committed by a newer login', async () => {
  let stored: string | null = 'old-token';
  const old = identity(), next = identity();
  const logout = deferred<Response>(), started = deferred<void>();
  const client = new RiderAccountClient({
    read: async () => stored, write: async token => { stored = token; }, clear: async () => { stored = null; },
  }, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/me') return response(200, token === 'Bearer old-token' ? old : next);
    if (path === '/auth/login') return response(200, { riderId: next.riderId, token: 'new-token' });
    if (path === '/auth/logout') { started.resolve(); return logout.promise; }
    throw Error('Unexpected fixture request ' + path);
  });
  await client.restore();
  const leaving = client.logout();
  await started.promise;
  await client.login('next-rider', 'test-password', 'fixture');
  logout.resolve(response(204, null));
  await leaving;
  assert.equal(client.identity?.riderId, next.riderId);
  assert.equal(stored, 'new-token');
});

test('protected responses started by the old session cannot be returned after account change', async () => {
  let stored: string | null = 'old-token';
  const old = identity(), next = identity();
  const result = deferred<Response>(), started = deferred<void>();
  const client = new RiderAccountClient({
    read: async () => stored, write: async token => { stored = token; }, clear: async () => { stored = null; },
  }, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/me') return response(200, token === 'Bearer old-token' ? old : next);
    if (path === '/auth/login') return response(200, { riderId: next.riderId, token: 'new-token' });
    if (path === '/auth/logout') return response(204, null);
    if (path === '/social/posts/private-post') { started.resolve(); return result.promise; }
    throw Error('Unexpected fixture request ' + path);
  });
  await client.restore();
  const read = client.socialPost('private-post');
  await started.promise;
  await client.logout();
  await client.login('next-rider', 'test-password', 'fixture');
  result.resolve(response(200, { post: { id: 'private-post', authorId: old.riderId } }));
  await assert.rejects(read, (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  assert.equal(client.identity?.riderId, next.riderId);
});

test('a gate remount shares token-store authority and rejects an older instance result', async () => {
  let stored: string | null = 'old-token';
  const old = identity(), next = identity();
  const held = deferred<Response>(), started = deferred<void>();
  const storage: TokenStorage = { read: async () => stored, write: async t => { stored = t; }, clear: async () => { stored = null; } };
  const oldClient = new RiderAccountClient(storage, async () => { started.resolve(); return held.promise; });
  const newClient = new RiderAccountClient(storage, async url => {
    if (new URL(url).pathname === '/auth/login') return response(200, { riderId: next.riderId, token: 'new-token' });
    if (new URL(url).pathname === '/auth/me') return response(200, next);
    throw Error('Unexpected new-client request');
  });
  const restoring = oldClient.restore();
  await started.promise;
  await newClient.login('rider', 'password', 'fixture');
  held.resolve(response(200, old));
  await assert.rejects(restoring, (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  await oldClient.logout(); // obsolete client must not clear current storage
  assert.equal(oldClient.identity, null);
  assert.equal(newClient.identity?.riderId, next.riderId);
  assert.equal(stored, 'new-token');
});

test('a superseded issued login bearer is revoked explicitly, never assigned to the current client', async () => {
  let stored: string | null = null;
  const old = identity(), next = identity();
  const issued = deferred<Response>(), started = deferred<void>();
  const logoutTokens: string[] = [];
  const client = new RiderAccountClient({
    read: async () => stored, write: async token => { stored = token; }, clear: async () => { stored = null; },
  }, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/login') {
      const { username } = JSON.parse(String(init.body));
      if (username === 'old') { started.resolve(); return issued.promise; }
      return response(200, { riderId: next.riderId, token: 'new-token' });
    }
    if (path === '/auth/me') { assert.equal(token, 'Bearer new-token'); return response(200, next); }
    if (path === '/auth/logout') { logoutTokens.push(token); return response(204, null); }
    throw Error('Unexpected fixture request ' + path);
  });
  const stale = client.login('old', 'password', 'fixture');
  await started.promise;
  await client.login('new', 'password', 'fixture');
  issued.resolve(response(200, { riderId: old.riderId, token: 'old-token' }));
  await assert.rejects(stale, (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  assert.deepEqual(logoutTokens, ['Bearer old-token']);
  assert.equal(stored, 'new-token');
  assert.equal(client.identity?.riderId, next.riderId);
});

test('a keychain write already in flight cannot persist an uncommitted old token over a new login', async () => {
  let stored: string | null = null;
  const old = identity(), next = identity();
  const writeStarted = deferred<void>(), releaseWrite = deferred<void>();
  const writes: string[] = [], revokes: string[] = [];
  const storage: TokenStorage = {
    read: async () => stored, clear: async () => { writes.push('clear'); stored = null; },
    write: async token => {
      if (token === 'old-token') { writeStarted.resolve(); await releaseWrite.promise; }
      writes.push(token);
      stored = token;
    },
  };
  const client = new RiderAccountClient(storage, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/login') {
      const { username } = JSON.parse(String(init.body));
      return response(200, { riderId: username === 'old' ? old.riderId : next.riderId, token: username + '-token' });
    }
    if (path === '/auth/me') return response(200, token === 'Bearer old-token' ? old : next);
    if (path === '/auth/logout') { revokes.push(token); return response(204, null); }
    throw Error('Unexpected fixture request ' + path);
  });
  const first = client.login('old', 'password', 'fixture');
  await writeStarted.promise;
  const rejection = assert.rejects(first, (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  const second = client.login('new', 'password', 'fixture');
  releaseWrite.resolve();
  await second;
  await rejection;
  assert.deepEqual(writes, ['old-token', 'clear', 'new-token']);
  assert.deepEqual(revokes, ['Bearer old-token']);
  assert.equal(stored, 'new-token');
  assert.equal(client.identity?.riderId, next.riderId);
});

test('server-confirmed deletion reports failed local keychain clear without losing the confirmation', async () => {
  const user = identity();
  let expired = 0;
  const client = new RiderAccountClient({
    read: async () => 'old-token', write: async () => {}, clear: async () => { throw Error('keychain locked'); },
  }, async (url, init) => {
    assert.equal(new URL(url).pathname, '/auth/me');
    return init.method === 'DELETE' ? response(204, null) : response(200, user);
  });
  client.setSessionExpiredHandler(() => { expired++; });
  await client.restore();
  assert.deepEqual(await client.deleteAccount(), { localCredentialsCleared: false });
  assert.equal(client.identity, null);
  assert.equal(expired, 1);
});

test('old confirmed deletion leaves the new account authenticated', async () => {
  let stored: string | null = 'old-token';
  const old = identity(), next = identity();
  const held = deferred<Response>(), started = deferred<void>();
  const client = new RiderAccountClient({
    read: async () => stored, write: async token => { stored = token; }, clear: async () => { stored = null; },
  }, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/me' && init.method === 'DELETE') { started.resolve(); return held.promise; }
    if (path === '/auth/me') return response(200, token === 'Bearer old-token' ? old : next);
    if (path === '/auth/login') return response(200, { riderId: next.riderId, token: 'new-token' });
    throw Error('Unexpected fixture request ' + path);
  });
  await client.restore();
  const deleting = client.deleteAccount();
  await started.promise;
  await client.login('new', 'password', 'fixture');
  held.resolve(response(204, null));
  assert.deepEqual(await deleting, { localCredentialsCleared: true });
  assert.equal(client.identity?.riderId, next.riderId);
  assert.equal(stored, 'new-token');
});

test('an old screen cannot start a new protected request using the subsequent account bearer', async () => {
  let stored: string | null = 'old-token';
  const old = identity(), next = identity(), sentTokens: string[] = [];
  const client = new RiderAccountClient({
    read: async () => stored, write: async token => { stored = token; }, clear: async () => { stored = null; },
  }, async (url, init) => {
    const path = new URL(url).pathname, token = (init.headers as Record<string,string>).Authorization;
    if (path === '/auth/me') return response(200, token === 'Bearer old-token' ? old : next);
    if (path === '/auth/login') return response(200, { riderId: next.riderId, token: 'new-token' });
    if (path === '/auth/logout') return response(204, null);
    sentTokens.push(token);
    return response(200, { post: { id: 'synthetic' } });
  });
  await client.restore();
  const oldScreen = client.forCurrentAccount();
  await client.logout();
  await client.login('new', 'test-password', 'fixture');
  await assert.rejects(oldScreen.socialPost('old-screen-request'),
    (error: unknown) => error instanceof AccountApiError && error.status === 401);
  assert.equal(oldScreen.identity, null);
  assert.deepEqual(sentTokens, []);
  await client.forCurrentAccount().socialPost('new-screen-request');
  assert.deepEqual(sentTokens, ['Bearer new-token']);
});

test('scoped screen 401 revokes shared authority and notifies gate once', async () => {
  const env = environment('old-token');
  env.queue.push(response(200, identity()));
  let expired = 0;
  env.client.setSessionExpiredHandler(() => { expired++; });
  await env.client.restore();
  const screen = env.client.forCurrentAccount();
  env.queue.push(response(401, { error: 'invalid_session' }));
  await assert.rejects(screen.socialPost('expired'), (error: unknown) => error instanceof AccountApiError && error.status === 401);
  assert.equal(env.client.identity, null);
  assert.equal(screen.identity, null);
  assert.equal(env.stored, null);
  assert.equal(expired,1);
});

test('a failed saved-token cleanup cannot silently restore a possibly revoked token', async () => {
  let stored: string | null = 'old-token';
  let clearFails = true, identityReads = 0;
  const client = new RiderAccountClient({
    read: async () => stored,
    write: async token => { stored = token; },
    clear: async () => {
      if (clearFails) throw Error('keychain locked');
      stored = null;
    },
  }, async url => {
    const path = new URL(url).pathname;
    if (path === '/auth/me') { identityReads++; return response(200, identity()); }
    if (path === '/auth/logout') return response(204, null);
    throw Error('Unexpected fixture request');
  });
  await client.restore();
  await assert.rejects(client.logout(), /locked/);
  await assert.rejects(client.restore(), /locked/);
  assert.equal(identityReads,1);
  clearFails = false;
  assert.equal(await client.restore(),null);
  assert.equal(stored,null);
  assert.equal(identityReads,1);
});

test('account view cannot advance session authority by trying to restore or login', async () => {
  const env = environment('old-token');
  env.queue.push(response(200, identity()));
  await env.client.restore();
  const screen = env.client.forCurrentAccount();
  await assert.rejects(screen.restore(), (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  await assert.rejects(screen.login('old','password','fixture'), (error: unknown) => error instanceof AccountApiError && error.code === 'session_changed');
  assert.equal(env.calls.length,1);
  assert.equal(env.stored,'old-token');
  assert.equal(screen.bindAccountSession()(),true);
});

test('Social legacy message boundary accepts only the current rider and requested peer', async () => {
  const env = environment(randomUUID());
  const user = identity({ emailVerified: true });
  const peer = randomUUID(), outsider = randomUUID();
  const valid = { id: 'm1', fromRiderId: peer, toRiderId: user.riderId, text: 'hello', createdAt: 123 };
  env.queue.push(response(200, user));
  await env.client.restore();
  const rejected = (error: unknown) => error instanceof AccountApiError && error.code === 'message_scope_mismatch';
  env.queue.push(response(200, { messages: [valid], nextCursor: null }));
  assert.deepEqual(await env.client.messageThread(peer), { messages: [valid], nextCursor: null });
  for (const invalid of [
    { ...valid, fromRiderId: outsider }, { ...valid, toRiderId: outsider },
    { ...valid, text: { ciphertext: 'not-a-legacy-message' } }, { ...valid, createdAt: '123' },
    { ...valid, id: '' },
  ]) {
    env.queue.push(response(200, { messages: [valid, invalid], nextCursor: null }));
    await assert.rejects(env.client.messageThread(peer, 'older'), rejected);
  }
  env.queue.push(response(200, { messages: [valid, valid], nextCursor: null }));
  await assert.rejects(env.client.messageThread(peer), rejected);
  env.queue.push(response(200, { messages: [valid], nextCursor: {} }));
  await assert.rejects(env.client.messageThread(peer), rejected);
  const ownMessage = { ...valid, fromRiderId: user.riderId, toRiderId: peer, text: 'reply' };
  env.queue.push(response(200, ownMessage));
  assert.deepEqual(await env.client.sendMessage(peer, 'reply'), ownMessage);
  for (const ack of [valid, { ...ownMessage, toRiderId: outsider }]) {
    env.queue.push(response(200, ack));
    await assert.rejects(env.client.sendMessage(peer, 'reply'), rejected);
  }
  // An invalid reply is not a server 401 or grounds to erase valid credentials.
  assert.equal(env.client.identity?.riderId, user.riderId);
  assert.notEqual(env.stored, null);
});

test('Social inbox rejects mismatched preview identity, malformed pages and duplicate peers atomically', async () => {
  const env = environment(randomUUID());
  const user = identity({ emailVerified: true });
  const peer = randomUUID(), outsider = randomUUID();
  const valid = {
    friend: { riderId: peer, displayName: 'Friend', handle: 'friend' },
    lastMessage: { id: 'msg-1', fromRiderId: user.riderId, toRiderId: peer, text: 'hello', createdAt: 123 },
    unreadCount: 0,
  };
  env.queue.push(response(200, user));
  await env.client.restore();
  env.queue.push(response(200, { conversations: [valid], nextCursor: null }));
  assert.deepEqual(await env.client.conversations(), { conversations: [valid], nextCursor: null });
  for (const bad of [
    { conversations: [valid, { ...valid, friend: { ...valid.friend, riderId: outsider } }], nextCursor: null },
    { conversations: [valid, { ...valid, lastMessage: { ...valid.lastMessage, fromRiderId: outsider } }], nextCursor: null },
    { conversations: [valid, valid], nextCursor: null },
    { conversations: [valid], nextCursor: false },
    { conversations: [ { ...valid, unreadCount: -1 } ], nextCursor: null },
    { conversations: null },
  ]) {
    env.queue.push(response(200, bad));
    await assert.rejects(env.client.conversations('older'), (error: unknown) =>
      error instanceof AccountApiError && error.code === 'message_scope_mismatch');
  }
  assert.equal(env.client.identity?.riderId, user.riderId);
});

test('native-required Social policy never falls back to legacy HTTPS, even on missing capability or remount', async () => {
  const user = identity({ emailVerified: true });
  const peer = randomUUID();
  const storage: TokenStorage = { read: async () => 'synthetic', clear: async () => {}, write: async () => {} };
  const paths: string[] = [];
  const fetcher = async (url: string) => {
    paths.push(new URL(url).pathname);
    return response(200, user);
  };
  const client = new RiderAccountClient(storage, fetcher, undefined, undefined, { mode: 'native-required' });
  await client.restore();
  const scoped = client.forCurrentAccount();
  const unavailable = (error: unknown) => error instanceof AccountApiError && error.code === 'private_message_transport_unavailable';
  await assert.rejects(scoped.conversations(), unavailable);
  await assert.rejects(scoped.messageThread(peer), unavailable);
  await assert.rejects(scoped.sendMessage(peer, 'hello'), unavailable);
  await assert.rejects(scoped.markMessagesRead(peer), unavailable);
  const remount = new RiderAccountClient(storage, fetcher);
  await remount.restore();
  await assert.rejects(remount.forCurrentAccount().messageThread(peer), unavailable);
  assert.deepEqual(paths, ['/auth/me', '/auth/me']);
});

test('native-required session binds all four operations and rejects wrong or unavailable native receipts without HTTPS', async () => {
  const user = identity({ emailVerified: true });
  const peer = randomUUID();
  const storage: TokenStorage = { read: async () => 'synthetic', clear: async () => {}, write: async () => {} };
  const paths: string[] = [];
  const calls: import('../src/authClient.ts').NativePrivateMessageRequest[] = [];
  const sent = { id: 'm1', fromRiderId: user.riderId, toRiderId: peer, text: 'reply', createdAt: 123 };
  let fail = false;
  let corrupt: Record<string, unknown> = {};
  const port: import('../src/authClient.ts').NativePrivateMessagePort = {
    invalidate() { return true; },
    async invoke(request) {
      calls.push(request);
      if (fail) throw new Error('test-only native failure');
      const kind = request.operation.kind;
      return { ...request.scope, requestId: request.requestId, kind,
        peer: 'peer' in request.operation ? request.operation.peer : null,
        result: kind === 'conversations' ? { conversations: [], nextCursor: null }
          : kind === 'thread' ? { messages: [sent], nextCursor: null }
          : kind === 'send' ? sent : null, ...corrupt };
    },
  };
  const client = new RiderAccountClient(storage, async url => {
    paths.push(new URL(url).pathname);
    return response(200, user);
  }, undefined, undefined, { mode: 'native-required', port });
  await client.restore();
  const scoped = client.forCurrentAccount();
  await scoped.conversations();
  assert.deepEqual((await scoped.messageThread(peer)).messages, [sent]);
  assert.deepEqual(await scoped.sendMessage(peer, 'reply'), sent);
  await scoped.markMessagesRead(peer);
  assert.deepEqual(calls.map(call => call.operation.kind), ['conversations', 'thread', 'send', 'read']);
  assert.ok(calls.every(call => call.scope.riderId === user.riderId && call.scope.product === 'social'));
  assert.equal(new Set(calls.map(call => call.requestId)).size, 4);
  assert.ok(!JSON.stringify(calls).includes('synthetic'));
  for (const invalid of [{ peer: randomUUID() }, { requestId: calls[2].requestId }, { kind: 'thread' },
    { generation: calls[2].scope.generation - 1 }, { riderId: randomUUID() }, { product: 'rider' },
    { result: { ...sent, toRiderId: randomUUID() } }]) {
    corrupt = invalid;
    await assert.rejects(scoped.sendMessage(peer, 'reply'), (e: unknown) =>
      e instanceof AccountApiError && e.code === 'message_scope_mismatch');
  }
  corrupt = { result: 'unverified-read-ack' };
  await assert.rejects(scoped.markMessagesRead(peer), (e: unknown) =>
    e instanceof AccountApiError && e.code === 'message_scope_mismatch');
  fail = true;
  await assert.rejects(scoped.messageThread(peer), (e: unknown) =>
    e instanceof AccountApiError && e.code === 'private_message_transport_unavailable');
  assert.deepEqual(paths, ['/auth/me']);
});

test('native-required account switch invalidates old generation; stale result cannot enter the new account', async () => {
  const first = identity({ emailVerified: true }), second = identity({ emailVerified: true });
  let active = first;
  const peer = randomUUID();
  const storage: TokenStorage = { read: async () => 'synthetic', clear: async () => {}, write: async () => {} };
  const paths: string[] = [];
  const invalidated: import('../src/authClient.ts').NativePrivateMessageScope[] = [];
  let complete!: (value: unknown) => void;
  let pendingRequest!: import('../src/authClient.ts').NativePrivateMessageRequest;
  const result = new Promise<unknown>(resolve => { complete = resolve; });
  const port: import('../src/authClient.ts').NativePrivateMessagePort = {
    invalidate(scope) { invalidated.push(scope); return true; },
    invoke(request) { pendingRequest = request; return result; },
  };
  const fetcher = async (url: string) => { paths.push(new URL(url).pathname); return response(200, active); };
  const client = new RiderAccountClient(storage, fetcher, undefined, undefined, { mode: 'native-required', port });
  await client.restore();
  const old = client.forCurrentAccount();
  const pending = old.messageThread(peer);
  active = second;
  const remount = new RiderAccountClient(storage, fetcher);
  await remount.restore();
  assert.deepEqual(invalidated, [pendingRequest.scope]);
  complete({ ...pendingRequest.scope, requestId: pendingRequest.requestId, kind: 'thread', peer,
    result: { messages: [{ id: 'old', fromRiderId: first.riderId, toRiderId: peer, text: 'old body', createdAt: 123 }], nextCursor: null } });
  await assert.rejects(pending, (e: unknown) => e instanceof AccountApiError && e.code === 'session_changed');
  await assert.rejects(old.sendMessage(peer, 'old draft'), (e: unknown) => e instanceof AccountApiError);
  assert.equal(remount.identity?.riderId, second.riderId);
  assert.deepEqual(paths, ['/auth/me', '/auth/me']);
});

test('native admission closure failure locks private transport rather than downgrading on subsequent sessions', async () => {
  let active = identity({ emailVerified: true });
  const peer = randomUUID();
  const storage: TokenStorage = { read: async () => 'synthetic', clear: async () => {}, write: async () => {} };
  let invokes = 0;
  const paths: string[] = [];
  const port: import('../src/authClient.ts').NativePrivateMessagePort = {
    invalidate() { throw new Error('closure failed'); },
    async invoke(request) {
      invokes++;
      return { ...request.scope, requestId: request.requestId, kind: request.operation.kind, peer,
        result: { messages: [], nextCursor: null } };
    },
  };
  const fetcher = async (url: string) => { paths.push(new URL(url).pathname); return response(200, active); };
  const client = new RiderAccountClient(storage, fetcher, undefined, undefined, { mode: 'native-required', port });
  await client.restore();
  await client.messageThread(peer);
  active = identity({ emailVerified: true });
  await client.restore();
  await assert.rejects(client.messageThread(peer), (e: unknown) =>
    e instanceof AccountApiError && e.code === 'private_message_transport_unavailable');
  assert.equal(invokes, 1);
  assert.deepEqual(paths, ['/auth/me', '/auth/me']);
});
