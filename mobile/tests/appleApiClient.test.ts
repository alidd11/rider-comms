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
