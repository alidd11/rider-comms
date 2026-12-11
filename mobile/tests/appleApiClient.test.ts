import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RiderCommsClient } from '../src/api/client.ts';

test('Apple API checks availability and sends a scoped signup without changing password entry points', async () => {
  const log: Array<{ path: string; info?: RequestInit }> = [];
  const fake = (async (input: string, info?: RequestInit) => {
    log.push({ path: new URL(input).pathname, info });
    return Response.json({ enabled: true, riderId: 'synthetic' });
  }) as typeof fetch;
  const client = new RiderCommsClient('https://example.test', fake);
  assert.equal((await client.appleAvailability()).enabled, true);
  const controller = new AbortController();
  await client.issueAppleChallenge('signup', controller.signal);
  const proof = { purpose: 'signup' as const, challengeId: 'challenge', identityToken: 'identity', authorizationCode: 'code' };
  await client.completeAppleSignIn(proof, { username: 'rider_example', acceptTerms: true, ageConfirmed: true }, controller.signal);
  await client.completeAppleSignIn({ ...proof, purpose: 'login' }, { username: 'not-sent', acceptTerms: true, ageConfirmed: true }, controller.signal);
  assert.deepEqual(log.map(x => x.path), ['/auth/apple/availability', '/auth/apple/challenge', '/auth/apple/complete', '/auth/apple/complete']);
  assert.deepEqual(JSON.parse(String(log[1]?.info?.body)), { purpose: 'signup' });
  assert.deepEqual(JSON.parse(String(log[2]?.info?.body)), { ...proof, username: 'rider_example', acceptTerms: true, ageConfirmed: true, deviceName: 'Rider Comms mobile' });
  assert.deepEqual(JSON.parse(String(log[3]?.info?.body)), { ...proof, purpose: 'login', deviceName: 'Rider Comms mobile' });
});

test('cancels the actual HTTP signal, including when already cancelled', async () => {
  let signal: AbortSignal | null | undefined;
  const fake = (async (_url: string, info?: RequestInit) => {
    signal = info?.signal;
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
    return Response.json({});
  }) as typeof fetch;
  const client = new RiderCommsClient('https://example.test', fake);
  const source = new AbortController();
  source.abort();
  await assert.rejects(client.issueAppleChallenge('login', source.signal), { name: 'AbortError' });
  assert.equal((signal as AbortSignal | undefined)?.aborted, true);
});

test('existing rider explicitly links Apple using their current authenticated API session', async () => {
  const requests: Array<{ path: string; method: string | undefined; body: unknown; authorization: string | null }> = [];
  const proof = { challengeId: 'link-challenge', identityToken: 'link-identity', authorizationCode: 'link-code' };
  const fake = (async (url: string, info?: RequestInit) => {
    const path = new URL(url).pathname;
    requests.push({
      path, method: info?.method, body: info?.body === undefined ? undefined : JSON.parse(String(info.body)),
      authorization: new Headers(info?.headers).get('authorization'),
    });
    if (path.endsWith('/status')) return Response.json({ status: 'ready' });
    if (path === '/auth/reauthenticate') return Response.json({ reauthenticated: true, validForMs: 60_000 });
    if (path.endsWith('/challenge')) return Response.json({ challengeId: proof.challengeId, nonce: 'link-nonce' });
    if (path.endsWith('/complete')) return Response.json({ connected: true });
    throw new Error('unexpected API request');
  }) as typeof fetch;
  const client = new RiderCommsClient('https://example.test', fake, 'synthetic-rider-session');
  const signal = new AbortController().signal;
  assert.deepEqual(await client.appleLinkStatus(signal), { status: 'ready' });
  assert.equal((await client.reauthenticate('synthetic-password', signal)).reauthenticated, true);
  assert.deepEqual(await client.issueAppleLink(signal), { challengeId: proof.challengeId, nonce: 'link-nonce' });
  assert.deepEqual(await client.completeAppleLink(proof, signal), { connected: true });
  assert.deepEqual(requests, [
    { method: 'GET', path: '/auth/apple/link/status', body: undefined, authorization: 'Bearer synthetic-rider-session' },
    { method: 'POST', path: '/auth/reauthenticate', body: { password: 'synthetic-password' }, authorization: 'Bearer synthetic-rider-session' },
    { method: 'POST', path: '/auth/apple/link/challenge', body: {}, authorization: 'Bearer synthetic-rider-session' },
    { method: 'POST', path: '/auth/apple/link/complete', body: proof, authorization: 'Bearer synthetic-rider-session' },
  ]);
});

test('Apple sensitive-action confirmation uses distinct step-up endpoints', async () => {
  const calls: Array<[string, string | undefined, string | null, unknown]> = [];
  const fake = (async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push([path, init?.method, new Headers(init?.headers).get('authorization'), JSON.parse(String(init?.body))]);
    return path.endsWith('/challenge')
      ? Response.json({ challengeId: 'step-up-challenge', nonce: 'step-up-nonce' })
      : Response.json({ reauthenticated: true });
  }) as typeof fetch;
  const client = new RiderCommsClient('https://example.test', fake, 'existing-apple-session');
  const signal = new AbortController().signal;
  const challenge = await client.issueAppleStepUp(signal);
  assert.deepEqual(challenge, { challengeId: 'step-up-challenge', nonce: 'step-up-nonce' });
  const proof = { challengeId: challenge.challengeId, identityToken: 'step-up-identity', authorizationCode: 'step-up-code' };
  assert.deepEqual(await client.completeAppleStepUp(proof, signal), { reauthenticated: true });
  assert.deepEqual(calls, [
    ['/auth/apple/step-up/challenge', 'POST', 'Bearer existing-apple-session', {}],
    ['/auth/apple/step-up/complete', 'POST', 'Bearer existing-apple-session', proof],
  ]);
});

test('aborting existing-account Apple linking before completion cancels the scoped HTTP request', async () => {
  let arrived!: () => void;
  const reachedService = new Promise<void>(resolve => { arrived = resolve; });
  const fake = (async (url: string, init?: RequestInit) => {
    assert.equal(new URL(url).pathname, '/auth/apple/link/complete');
    const signal = init?.signal;
    assert.ok(signal);
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
      arrived();
    });
  }) as typeof fetch;
  const source = new AbortController();
  const client = new RiderCommsClient('https://example.test', fake, 'synthetic-rider-session');
  const completion = client.completeAppleLink({ challengeId: 'test', identityToken: 'test', authorizationCode: 'test' }, source.signal);
  await reachedService;
  source.abort();
  await assert.rejects(completion, { name: 'AbortError' });
});
