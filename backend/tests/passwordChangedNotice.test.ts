import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { AuthStore } from '../src/authStore.ts';
import { sendPasswordChangedEmail } from '../src/email.ts';
import { getPool } from '../src/db.ts';

test('password-change receipt uses branded account sender and contains no credentials', async (t) => {
  const values = {
    RESEND_API_KEY: 'local-fixture-only',
    RESEND_FROM_EMAIL: 'Operations <ops@btslabs.co.uk>',
    RESEND_USER_FROM_EMAIL: 'Rider Comms <no-reply@btslabs.co.uk>',
  };
  const old = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, values);
  const sent = await sendPasswordChangedEmail('rider-fixture@local-rider-fixture.dev', {
    fetchImpl: async (input, init) => {
      assert.equal(input, 'https://api.resend.com/emails');
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.from, values.RESEND_USER_FROM_EMAIL);
      assert.equal(payload.to, 'rider-fixture@local-rider-fixture.dev');
      assert.equal(payload.subject, 'Your Rider Comms password was changed');
      for (const body of [payload.text, payload.html]) {
        assert.match(body, /signed out your devices/);
        assert.match(body, /If you didn’t/);
        assert.match(body, /https:\/\/btslabs\.co\.uk\/support\//);
        assert.doesNotMatch(body, /verifyToken|resetToken|github\.io|code:/i);
      }
      return new Response('{}', { status: 200 });
    },
  });
  assert.equal(sent, true);
});

const isolated = process.env.DATABASE_URL?.startsWith('postgres://postgres:postgres@127.0.0.1:')
  && new URL(process.env.DATABASE_URL).pathname === '/rider_comms_test';

test('only a committed, single-use reset alerts the owner, even if delivery hangs or fails', {
  skip: !isolated && 'requires disposable local or CI Postgres',
}, async (t) => {
  const stem = randomUUID().slice(0, 8);
  const username = `notice_${stem}`;
  const email = `notice-${stem}@local-rider-fixture.dev`;
  const previous = randomUUID();
  const replacement = randomUUID();
  const tokens: string[] = [];
  const notices: string[] = [];
  let rejectDelivery!: (reason: unknown) => void;
  const delivery = new Promise<boolean>((_, reject) => { rejectDelivery = reject; });
  const store = new AuthStore(
    async () => true,
    async (_recipient, token) => { tokens.push(token); return true; },
    async (recipient) => { notices.push(recipient); return delivery; },
  );
  t.after(() => getPool().end());
  const signUp = await store.signUp(username, email, previous);
  assert.ok('riderId' in signUp);
  assert.deepEqual(await store.resetPassword('invalid-fixture', replacement), { error: 'invalid_token' });
  assert.deepEqual(notices, []);
  await store.requestPasswordReset(email);
  // A pending provider must not make the response wait for delivery.
  const outcome = await Promise.race([
    store.resetPassword(tokens[0], replacement),
    new Promise<never>((_, reject) => {
      const timer = setTimeout(() => reject(new Error('reset waited for email delivery')), 3000);
      timer.unref();
    }),
  ]);
  assert.deepEqual(outcome, { reset: true });
  assert.deepEqual(notices, [email]);
  rejectDelivery(new Error('synthetic delivery refusal'));
  assert.deepEqual(await store.resetPassword(tokens[0], replacement), { error: 'invalid_token' });
  assert.deepEqual(notices, [email]);
  assert.deepEqual(await store.logIn(username, previous), { error: 'invalid_credentials' });
  assert.ok('riderId' in await store.logIn(username, replacement));
});
