import { once } from 'node:events';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../src/server.ts';
import { AuthStore } from '../src/authStore.ts';
import { ensureMigrated } from '../src/db.ts';
import { sendPasswordChangedEmail, sendPasswordResetEmail, sendVerificationEmail } from '../src/email.ts';

const isolated = process.env.DATABASE_URL?.startsWith('postgres://postgres:postgres@127.0.0.1:')
  && new URL(process.env.DATABASE_URL).pathname === '/rider_comms_test';
test('branded Rider Comms email buttons verify and reset a disposable account', {
  skip: !isolated && 'requires disposable local or CI Postgres',
}, async () => {
  const env = {
    ACCOUNT_WEB_ACTIONS_ENABLED: 'true', ACCOUNT_EMAIL_BRANDED_LINKS: 'true',
    RESEND_API_KEY: 'local-resend-fixture', RESEND_FROM_EMAIL: 'Rider Comms <no-reply@btslabs.co.uk>',
    RESEND_USER_FROM_EMAIL: '',
  };
  const original = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const mail: { subject: string; html: string }[] = [];
  const capture: typeof fetch = async (input, init) => {
    assert.equal(input, 'https://api.resend.com/emails');
    mail.push(JSON.parse(String(init?.body)));
    return new Response('{}', { status: 200 });
  };
  const authStore = new AuthStore(
    (email, token) => sendVerificationEmail(email, token, { fetchImpl: capture }),
    (email, token) => sendPasswordResetEmail(email, token, { fetchImpl: capture }),
    email => sendPasswordChangedEmail(email, { fetchImpl: capture }),
  );
  const server = createApp({ authStore, allowedOrigins: ['https://trusted-origin.example.test'] });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    await ensureMigrated();
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    const origin = 'https://btslabs.co.uk';
    const post = (path: string, payload: Record<string, unknown>, siteOrigin = false) => fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(siteOrigin ? { Origin: origin } : {}) },
      body: JSON.stringify(payload),
    });
    const suffix = randomUUID().slice(0, 8);
    const username = `emailqa_${suffix}`;
    const email = `qa-${suffix}@local-rider-fixture.dev`;
    const previous = randomUUID();
    const replacement = randomUUID();
    const signup = await post('/auth/signup', { username, email, password: previous, acceptTerms: true });
    assert.equal(signup.status, 201);
    assert.equal((await signup.json()).emailVerified, false);
    const buttonToken = (index: number, route: string, action: string, field: string) => {
      const href = [...mail[index].html.matchAll(/href="([^"]+)"/g)]
        .map(match => match[1])
        .find(link => link.startsWith(origin + route));
      assert.ok(href, 'email button points to the BTS Labs account page');
      assert.match(mail[index].html, new RegExp(action));
      assert.doesNotMatch(mail[index].html, /enter this code/i);
      const url = new URL(href);
      assert.equal(url.search, '');
      const token = new URLSearchParams(url.hash.slice(1)).get(field);
      assert.ok(token, 'account link contains its one-time fragment');
      return token;
    };
    const verify = buttonToken(0, '/account/verify/', 'Verify email address', 'verifyToken');
    const confirmed = await post('/auth/verify-email', { token: verify }, true);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.headers.get('access-control-allow-origin'), origin);
    assert.equal((await post('/auth/verify-email', { token: verify }, true)).status, 400);
    const initialLogin = await post('/auth/login', { username, password: previous });
    assert.equal(initialLogin.status, 200);
    assert.equal((await initialLogin.json()).emailVerified, true);

    assert.equal((await post('/auth/password-reset/request', { email })).status, 202);
    const reset = buttonToken(1, '/account/reset-password/', 'Choose a new password', 'resetToken');
    assert.equal((await post('/auth/password-reset/confirm', { token: reset, password: replacement }, true)).status, 200);
    assert.equal((await post('/auth/password-reset/confirm', { token: reset, password: replacement }, true)).status, 400);
    assert.equal((await post('/auth/login', { username, password: previous })).status, 401);
    assert.equal((await post('/auth/login', { username, password: replacement })).status, 200);
    assert.equal(mail[2]?.subject, 'Your Rider Comms password was changed');
    assert.doesNotMatch(mail[2].html, /resetToken|verifyToken/);
    assert.equal(mail.length, 3);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
