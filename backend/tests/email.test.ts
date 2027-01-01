import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { emailDeliveryStatus, isUndeliverableAddress, resetEmailDeliveryStatus, RESEND_TIMEOUT_MS, sendOperationalEmail, sendPasswordResetEmail, sendVerificationEmail } from '../src/email.ts';

// Same fake-fetch shape as mobile/tests/places.test.ts's fakeFetch: never
// touches the network, and hands the handler the URL + init so it can
// assert on exactly what was sent to Resend.
function fakeFetch(handler: (url: string, init: RequestInit) => { status: number; body?: unknown }): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const { status, body } = handler(url, init);
    return { ok: status >= 200 && status < 300, status, json: async () => body ?? {} } as Response;
  }) as typeof fetch;
}

describe('sendVerificationEmail', () => {
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.RESEND_FROM_EMAIL;
  const originalUserFrom = process.env.RESEND_USER_FROM_EMAIL;
  const originalPublicAppUrl = process.env.PUBLIC_APP_URL;
  const originalWebActions = process.env.ACCOUNT_WEB_ACTIONS_ENABLED;
  const originalBrandedLinks = process.env.ACCOUNT_EMAIL_BRANDED_LINKS;

  beforeEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.RESEND_USER_FROM_EMAIL;
    delete process.env.PUBLIC_APP_URL;
    process.env.ACCOUNT_WEB_ACTIONS_ENABLED = 'true';
    process.env.ACCOUNT_EMAIL_BRANDED_LINKS = 'true';
  });

  afterEach(() => {
    if (originalApiKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = originalApiKey;
    if (originalFrom === undefined) delete process.env.RESEND_FROM_EMAIL; else process.env.RESEND_FROM_EMAIL = originalFrom;
    if (originalUserFrom === undefined) delete process.env.RESEND_USER_FROM_EMAIL; else process.env.RESEND_USER_FROM_EMAIL = originalUserFrom;
    if (originalPublicAppUrl === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = originalPublicAppUrl;
    if (originalWebActions === undefined) delete process.env.ACCOUNT_WEB_ACTIONS_ENABLED; else process.env.ACCOUNT_WEB_ACTIONS_ENABLED = originalWebActions;
    if (originalBrandedLinks === undefined) delete process.env.ACCOUNT_EMAIL_BRANDED_LINKS; else process.env.ACCOUNT_EMAIL_BRANDED_LINKS = originalBrandedLinks;
  });

  it('skips sending and returns false, without calling the network, when RESEND_API_KEY is unset', async () => {
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    let called = false;
    const fetchImpl = (async () => { called = true; return { ok: true, json: async () => ({}) } as Response; }) as typeof fetch;

    const sent = await sendVerificationEmail('rider@ridermail.co.uk', 'sometoken', { fetchImpl });
    assert.equal(sent, false);
    assert.equal(called, false);
  });

  it('skips sending when RESEND_FROM_EMAIL is unset, even with an API key present', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    let called = false;
    const fetchImpl = (async () => { called = true; return { ok: true, json: async () => ({}) } as Response; }) as typeof fetch;

    const sent = await sendVerificationEmail('rider@ridermail.co.uk', 'sometoken', { fetchImpl });
    assert.equal(sent, false);
    assert.equal(called, false);
  });

  it('gives up on a hung Resend request and reports it as not sent', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    // Never answers on its own, like a Resend outage that leaves the
    // connection open; only the timeout's abort signal ends it.
    const fetchImpl = ((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
    })) as typeof fetch;

    assert.equal(RESEND_TIMEOUT_MS, 5_000);
    // AbortSignal.timeout doesn't keep the process alive by itself.
    const keepAlive = setTimeout(() => {}, 1_000);
    try {
      assert.equal(await sendVerificationEmail('rider@ridermail.co.uk', 'sometoken', { fetchImpl, timeoutMs: 20 }), false);
    } finally {
      clearTimeout(keepAlive);
    }
  });

  it('posts to the Resend API with the token in the branded fragment', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';

    const sent = await sendVerificationEmail(
      'rider@ridermail.co.uk',
      'sometoken123',
      {
        fetchImpl: fakeFetch((url, init) => {
          assert.equal(url, 'https://api.resend.com/emails');
          assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer test-key');
          const body = JSON.parse(init.body as string);
          assert.equal(body.from, 'noreply@example.com');
          assert.equal(body.to, 'rider@ridermail.co.uk');
          assert.match(body.text, /sometoken123/);
          assert.match(body.html, /sometoken123/);
          assert.match(body.text, /https:\/\/btslabs\.co\.uk\/account\/verify\/#verifyToken=sometoken123/);
          return { status: 200 };
        }),
      }
    );
    assert.equal(sent, true);
  });

  it('uses the fixed branded action for both account emails without validating the unused legacy URL', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    process.env.PUBLIC_APP_URL = 'http://old.invalid/unused/';
    process.env.ACCOUNT_WEB_ACTIONS_ENABLED = 'true';
    process.env.ACCOUNT_EMAIL_BRANDED_LINKS = 'true';
    const token = 'safe-synthetic-token-for-test';
    const cases = [
      [sendVerificationEmail, `https://btslabs.co.uk/account/verify/#verifyToken=${token}`],
      [sendPasswordResetEmail, `https://btslabs.co.uk/account/reset-password/#resetToken=${token}`],
    ] as const;
    let deliveries = 0;
    for (const [send, link] of cases) {
      assert.equal(await send('rider@ridermail.co.uk', token, {
        fetchImpl: fakeFetch((_url, init) => {
          deliveries += 1;
          const body = JSON.parse(init.body as string);
          assert.ok(body.text.includes(link));
          assert.ok(body.html.includes(link));
          assert.doesNotMatch(body.text, /old\.invalid|\?verifyToken|\?resetToken/);
          assert.equal(body.text.split(token).length - 1, 1, 'No manual code in the branded email body');
          return { status: 200 };
        }),
      }), true);
    }
    assert.equal(deliveries, 2);
  });

  it('never sends a link to the removed Pages root when only one gate is on', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    process.env.PUBLIC_APP_URL = 'http://old.invalid/unused/';
    process.env.ACCOUNT_WEB_ACTIONS_ENABLED = 'false';
    process.env.ACCOUNT_EMAIL_BRANDED_LINKS = 'true';
    let called = false;
    const fetchImpl = fakeFetch(() => { called = true; return { status: 200 }; });
    assert.equal(await sendVerificationEmail('rider@ridermail.co.uk', 'verification-test-token', { fetchImpl }), false);
    assert.equal(await sendPasswordResetEmail('rider@ridermail.co.uk', 'password-reset-test-token', { fetchImpl }), false);
    assert.equal(called, false);
  });

  it('uses the new sender only for verification and reset, with a safe rollback to the old sender', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'alerts@example.com';
    process.env.RESEND_USER_FROM_EMAIL = '  Rider Comms <no-reply@example.com>  ';
    const senders: string[] = [];
    const fetchImpl = fakeFetch((_url, init) => {
      senders.push(JSON.parse(init.body as string).from);
      return { status: 200 };
    });
    const to = 'rider@ridermail.co.uk';
    assert.equal(await sendVerificationEmail(to, 'verify-token', { fetchImpl }), true);
    assert.equal(await sendPasswordResetEmail(to, 'reset-token', { fetchImpl }), true);
    assert.equal(await sendOperationalEmail(to, 'Ops notice', 'Test alert', fetchImpl), true);
    process.env.RESEND_USER_FROM_EMAIL = '   ';
    assert.equal(await sendVerificationEmail(to, 'fallback-token', { fetchImpl }), true);
    delete process.env.RESEND_USER_FROM_EMAIL;
    assert.equal(await sendPasswordResetEmail(to, 'fallback-reset', { fetchImpl }), true);
    assert.deepEqual(senders, [
      'Rider Comms <no-reply@example.com>', 'Rider Comms <no-reply@example.com>',
      'alerts@example.com', 'alerts@example.com', 'alerts@example.com',
    ]);
  });

  it('never asks Resend to mail a reserved test domain (CI test accounts)', async () => {
    let calls = 0;
    const fetchImpl = (async () => { calls += 1; return new Response('{}', { status: 200 }); }) as typeof fetch;
    for (const address of ['ci@example.com', 'ci@mail.example.org', 'ci@example.net', 'ci@rider.test', 'ci@x.invalid', 'ci@localhost']) {
      assert.equal(await sendVerificationEmail(address, 'sometoken', { fetchImpl }), false, address);
    }
    assert.equal(calls, 0);
    assert.equal(isUndeliverableAddress('rider@examples.com'), false);
    assert.equal(isUndeliverableAddress('rider@notexample.com'), false);
    assert.equal(isUndeliverableAddress('rider@gmail.com'), false);
  });

  it('returns false without throwing on a non-2xx response from Resend', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';

    const sent = await sendVerificationEmail('rider@ridermail.co.uk', 'sometoken', {
      fetchImpl: fakeFetch(() => ({ status: 422 })),
    });
    assert.equal(sent, false);
  });

  it('logs only the recognised Resend refusal category and no reflected data', async (t) => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    const logged: string[] = [];
    t.mock.method(console, 'error', (message: string) => { logged.push(message); });

    const sent = await sendVerificationEmail('rider@ridermail.co.uk', 'sometoken', {
      fetchImpl: fakeFetch(() => ({
        status: 403,
        body: { name: 'validation_error', message: 'You can only send testing emails to your own email address (owner@example.com).' },
      })),
    });
    assert.equal(sent, false);
    assert.equal(logged.length, 1);
    assert.match(logged[0]!, /HTTP 403 .*validation_error/);
    assert.doesNotMatch(logged[0]!, /You can only send testing emails/);
    assert.doesNotMatch(logged[0]!, /owner@example\.com|rider@example\.com/);
  });

  it('returns false without throwing when the fetch implementation itself throws', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    const throwingFetch = (async () => { throw new Error('network down'); }) as typeof fetch;

    const sent = await sendVerificationEmail('rider@ridermail.co.uk', 'sometoken', { fetchImpl: throwingFetch });
    assert.equal(sent, false);
  });

  it('builds a one-hour branded password reset link', async () => {
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
    const sent = await sendPasswordResetEmail('rider@ridermail.co.uk', 'reset-token-123', {
      fetchImpl: fakeFetch((_url, init) => {
        const body = JSON.parse(init.body as string);
        assert.equal(body.subject, 'Reset your Rider Comms password');
        assert.match(body.text, /reset-token-123/);
        assert.match(body.text, /resetToken=reset-token-123/);
        assert.match(body.text, /one hour/);
        return { status: 200 };
      }),
    });
    assert.equal(sent, true);
  });

  it('never includes the full recipient email in delivery diagnostics', async () => {
    const messages: string[] = [];
    const originalWarn = console.warn;
    console.warn = (...values: unknown[]) => { messages.push(values.join(' ')); };
    try {
      await sendPasswordResetEmail('private.rider@ridermail.co.uk', 'token');
    } finally {
      console.warn = originalWarn;
    }
    assert.equal(messages.some((message) => message.includes('private.rider@ridermail.co.uk')), false);
    assert.equal(messages.length, 1);
  });
});

describe('emailDeliveryStatus', () => {
  const originalApiKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.RESEND_FROM_EMAIL;
  const originalUserFrom = process.env.RESEND_USER_FROM_EMAIL;
  const originalWebActions = process.env.ACCOUNT_WEB_ACTIONS_ENABLED;
  const originalBrandedLinks = process.env.ACCOUNT_EMAIL_BRANDED_LINKS;
  beforeEach(() => {
    process.env.ACCOUNT_WEB_ACTIONS_ENABLED = 'true';
    process.env.ACCOUNT_EMAIL_BRANDED_LINKS = 'true';
    resetEmailDeliveryStatus();
    process.env.RESEND_API_KEY = 'test-key';
    process.env.RESEND_FROM_EMAIL = 'noreply@example.com';
  });
  afterEach(() => {
    if (originalWebActions === undefined) delete process.env.ACCOUNT_WEB_ACTIONS_ENABLED; else process.env.ACCOUNT_WEB_ACTIONS_ENABLED = originalWebActions;
    if (originalBrandedLinks === undefined) delete process.env.ACCOUNT_EMAIL_BRANDED_LINKS; else process.env.ACCOUNT_EMAIL_BRANDED_LINKS = originalBrandedLinks;
    resetEmailDeliveryStatus();
    if (originalApiKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = originalApiKey;
    if (originalFrom === undefined) delete process.env.RESEND_FROM_EMAIL; else process.env.RESEND_FROM_EMAIL = originalFrom;
    if (originalUserFrom === undefined) delete process.env.RESEND_USER_FROM_EMAIL; else process.env.RESEND_USER_FROM_EMAIL = originalUserFrom;
  });

  it('reports whether Resend is configured', () => {
    assert.equal(emailDeliveryStatus().configured, true);
    delete process.env.RESEND_FROM_EMAIL;
    delete process.env.RESEND_USER_FROM_EMAIL;
    assert.equal(emailDeliveryStatus().configured, false);
  });

  it('records a sent email and an account-level refusal, but not a refused address', async () => {
    assert.deepEqual(emailDeliveryStatus(), { configured: true, lastSentAt: null, lastRefusedAt: null, lastRefusal: null });

    await sendVerificationEmail('rider@ridermail.co.uk', 'token', { fetchImpl: fakeFetch(() => ({ status: 200 })) });
    assert.equal(typeof emailDeliveryStatus().lastSentAt, 'number');

    await sendVerificationEmail('bad@ridermail.co.uk', 'token', { fetchImpl: fakeFetch(() => ({ status: 422, body: { name: 'validation_error', message: 'Invalid `to` field.' } })) });
    assert.equal(emailDeliveryStatus().lastRefusedAt, null);

    await sendVerificationEmail('someone@ridermail.co.uk', 'token', { fetchImpl: fakeFetch(() => ({ status: 403, body: { name: 'validation_error', message: 'You can only send testing emails to your own email address (owner@example.com). Please verify a domain.' } })) });
    const status = emailDeliveryStatus();
    assert.equal(typeof status.lastRefusedAt, 'number');
    assert.match(status.lastRefusal ?? '', /verify a domain/);
    assert.doesNotMatch(status.lastRefusal ?? '', /owner@example\.com/);
  });

  it('records a refusal with no reason by its status', async () => {
    await sendVerificationEmail('someone@ridermail.co.uk', 'token', { fetchImpl: fakeFetch(() => ({ status: 401 })) });
    assert.equal(emailDeliveryStatus().lastRefusal, 'HTTP 401');
  });
});
