import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSignInReturnCheck } from '../src/auth/returnToSignIn.ts';

test('an exact, credential-free reset handoff rechecks the current session', async () => {
  let checks = 0;
  const handler = createSignInReturnCheck(async () => ++checks);
  await handler('ridercomms://signin');
  for (const url of ['ridercomms://signin?token=fixture', 'ridercomms://signin#fixture',
    'ridercomms://join?code=ABC234', 'https://btslabs.co.uk/account/reset-password/']) await handler(url);
  assert.equal(checks, 1);
});

test('duplicate link deliveries coalesce; a network failure allows the next try', async () => {
  let checks = 0;
  let rejectFirst: (error: Error) => void = () => {};
  const pending = new Promise((_, reject) => { rejectFirst = reject; });
  const handler = createSignInReturnCheck(async () => { if (++checks === 1) return pending; });
  const first = handler('ridercomms://signin');
  await handler('ridercomms://signin');
  assert.equal(checks, 1);
  rejectFirst(new Error('No network'));
  await first;
  await handler('ridercomms://signin');
  assert.equal(checks, 2);
});
