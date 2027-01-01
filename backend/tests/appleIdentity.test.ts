import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto';
import { test } from 'node:test';
import { AppleIdentityError, AppleIdentityService } from '../src/appleIdentity.ts';

const now = 1_800_000_000_000;
const seconds = now / 1000;
const issuer = 'https://appleid.apple.com';
const audience = 'com.ridercomms.app';
const nonce = 'fixture-consumed-server-nonce';
const appleKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const clientKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });

function pack(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function identity(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { iss: issuer, aud: audience, iat: seconds, exp: seconds + 600, sub: 'fixture.apple.subject', nonce, ...overrides };
}

function jwt(claims: Record<string, unknown>, header = { alg: 'RS256', kid: 'fixture-key' }, key = appleKey.privateKey): string {
  const signed = pack(header) + '.' + pack(claims);
  return signed + '.' + sign('RSA-SHA256', Buffer.from(signed), key).toString('base64url');
}

function service({ subject, exchangeStatus = 200, revokeStatus = 200, upstreamTimeout = false }: {
  subject?: string;
  exchangeStatus?: number;
  revokeStatus?: number;
  upstreamTimeout?: boolean;
} = {}) {
  const calls: { path: string; form: URLSearchParams | undefined }[] = [];
  const transport: typeof fetch = async (url, options) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, form: options?.body instanceof URLSearchParams ? options.body : undefined });
    assert.equal(new URL(String(url)).origin, issuer);
    assert.equal(options?.redirect, 'error');
    if (upstreamTimeout) throw new Error('offline fixture');
    if (path === '/auth/keys') {
      return Response.json({ keys: [{ ...appleKey.publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' }] });
    }
    if (path === '/auth/token') {
      return exchangeStatus === 200
        ? Response.json({ id_token: jwt(identity({ sub: subject ?? 'fixture.apple.subject', nonce: undefined })), refresh_token: 'fixture-refresh' })
        : Response.json({ error: 'invalid_grant' }, { status: exchangeStatus });
    }
    assert.equal(path, '/auth/revoke');
    return new Response(null, { status: revokeStatus });
  };
  const provider = new AppleIdentityService({ clientId: audience, teamId: 'fixture-team', keyId: 'fixture-client-key', signingKey: clientKey.privateKey }, transport, () => now);
  return { provider, calls };
}

function expected(code: AppleIdentityError['code']) {
  return (error: unknown) => error instanceof AppleIdentityError && error.code === code;
}

test('verifies a nonce-bound private relay identity and exchanges its authorization code for a revocable grant', async () => {
  const { provider, calls } = service();
  const code = 'fixture-code';
  const codeHash = createHash('sha256').update(code).digest().subarray(0, 16).toString('base64url');
  const token = jwt(identity({ email: 'relay@example.test', email_verified: 'true', c_hash: codeHash }));
  assert.deepEqual(await provider.authorize({ identityToken: token, authorizationCode: code }, nonce), {
    subject: 'fixture.apple.subject', verifiedEmail: 'relay@example.test', refreshToken: 'fixture-refresh',
  });
  assert.deepEqual(calls.map(({ path }) => path), ['/auth/keys', '/auth/token']);
  const form = calls[1]?.form;
  assert.ok(form);
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('client_id'), audience);
  assert.equal(form.get('code'), code);
  assert.equal(form.has('redirect_uri'), false);
  const [header, claims, signature] = form.get('client_secret')!.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header!, 'base64url').toString('utf8')), { alg: 'ES256', kid: 'fixture-client-key' });
  assert.deepEqual(JSON.parse(Buffer.from(claims!, 'base64url').toString('utf8')), {
    iss: 'fixture-team', iat: seconds, exp: seconds + 300, aud: issuer, sub: audience,
  });
  assert.ok(verify('sha256', Buffer.from(header + '.' + claims), {
    key: clientKey.publicKey, dsaEncoding: 'ieee-p1363',
  }, Buffer.from(signature!, 'base64url')));
});

test('a returning Apple account can sign in with its subject and without email', async () => {
  const { provider } = service();
  const input = { identityToken: jwt(identity({ email: 'unverified@example.test', email_verified: 'false' })), authorizationCode: 'fixture-code' };
  assert.deepEqual(await provider.authorize(input, nonce), {
    subject: 'fixture.apple.subject', verifiedEmail: null, refreshToken: 'fixture-refresh',
  });
});

for (const [label, claims] of Object.entries({
  issuer: { iss: 'https://example.test' },
  audience: { aud: 'com.example.other' },
  expiry: { exp: seconds },
  future: { iat: seconds + 120 },
  nonce: { nonce: 'other-challenge' },
  noNonce: { nonce: undefined },
  subject: { sub: '' },
  codeHash: { c_hash: 'other-code-hash' },
})) {
  test('refuses a signed token with invalid ' + label + ' before exchange', async () => {
    const { provider, calls } = service();
    await assert.rejects(provider.authorize({ identityToken: jwt(identity(claims)), authorizationCode: 'fixture-code' }, nonce),
      expected('invalid_apple_credential'));
    assert.equal(calls.some(({ path }) => path === '/auth/token'), false);
  });
}

test('refuses an untrusted key, mismatched exchange subject and rejected authorization code', async () => {
  const input = { identityToken: jwt(identity()), authorizationCode: 'fixture-code' };
  const wrongKey = jwt(identity(), { alg: 'RS256', kid: 'unknown-key' });
  await assert.rejects(service().provider.authorize({ ...input, identityToken: wrongKey }, nonce),
    expected('invalid_apple_credential'));
  await assert.rejects(service({ subject: 'different.subject' }).provider.authorize(input, nonce),
    expected('invalid_apple_credential'));
  await assert.rejects(service({ exchangeStatus: 400 }).provider.authorize(input, nonce),
    expected('invalid_apple_credential'));
  await assert.rejects(service({ exchangeStatus: 503 }).provider.authorize(input, nonce),
    expected('apple_unavailable'));
});

test('refuses a modified token and does not return upstream response details', async () => {
  const original = jwt(identity()).split('.');
  const tampered = [original[0], pack(identity({ sub: 'other' })), original[2]].join('.');
  const { provider, calls } = service();
  await assert.rejects(provider.authorize({ identityToken: tampered, authorizationCode: 'fixture-code' }, nonce),
    expected('invalid_apple_credential'));
  assert.deepEqual(calls.map(({ path }) => path), ['/auth/keys']);
  await assert.rejects(service({ upstreamTimeout: true }).provider.authorize({
    identityToken: jwt(identity()), authorizationCode: 'fixture-code',
  }, nonce), expected('apple_unavailable'));
});

test('sends only the server-side refresh token for Apple revocation and reports upstream failure', async () => {
  const { provider, calls } = service();
  await provider.revoke('fixture-refresh');
  assert.deepEqual(calls.map(({ path }) => path), ['/auth/revoke']);
  assert.equal(calls[0]?.form?.get('token_type_hint'), 'refresh_token');
  assert.equal(calls[0]?.form?.get('token'), 'fixture-refresh');
  await assert.rejects(service({ revokeStatus: 503 }).provider.revoke('fixture-refresh'), expected('apple_unavailable'));
});

test('verifies Apple lifecycle notifications and returns the signed subject, event ID and timestamp', async () => {
  const { provider } = service();
  const event = jwt({ iss: issuer, aud: audience, iat: seconds, jti: 'fixture-event', events: JSON.stringify({
    sub: 'fixture.apple.subject', type: 'consent-revoked', event_time: seconds - 3,
  }) });
  assert.deepEqual(await provider.notification(event), {
    id: 'fixture-event', subject: 'fixture.apple.subject', type: 'consent-revoked', occurredAt: now - 3000,
  });
  await assert.rejects(provider.notification(jwt(identity())), expected('invalid_apple_credential'));
  const malformed = jwt({ iss: issuer, aud: audience, iat: seconds, jti: 'fixture-event', events: {
    type: 'account-deleted', sub: 'fixture.apple.subject', event_time: 'yesterday',
  } });
  await assert.rejects(provider.notification(malformed), expected('invalid_apple_credential'));
});

test('refuses malformed signed notification JSON and an unparseable JWT header', async () => {
  const { provider } = service();
  const event = jwt({ iss: issuer, aud: audience, iat: seconds, jti: 'fixture-event', events: '{' });
  await assert.rejects(provider.notification(event), expected('invalid_apple_credential'));
  const malformedHeader = Buffer.from('{').toString('base64url');
  await assert.rejects(provider.notification(malformedHeader + '.e30.AA'), expected('invalid_apple_credential'));
});

test('does not use a malformed RSA key returned by the provider', async () => {
  const transport: typeof fetch = async () => Response.json({
    keys: [{ kty: 'RSA', kid: 'fixture-key', alg: 'RS256', use: 'sig', n: 'AQ', e: 'AQAB' }],
  });
  const provider = new AppleIdentityService({
    clientId: audience, teamId: 'fixture-team', keyId: 'fixture-client-key', signingKey: clientKey.privateKey,
  }, transport, () => now);
  await assert.rejects(provider.authorize({
    identityToken: jwt(identity()), authorizationCode: 'fixture-code',
  }, nonce), expected('apple_unavailable'));
});


test('treats a malformed provider response as unavailable without echoing its body', async () => {
  for (const body of ['not-json', '[]']) {
    const transport: typeof fetch = async (url) => {
      assert.equal(new URL(String(url)).pathname, '/auth/keys');
      return new Response(body, { status: 200 });
    };
    const provider = new AppleIdentityService({
      clientId: audience, teamId: 'fixture-team', keyId: 'fixture-client-key', signingKey: clientKey.privateKey,
    }, transport, () => now);
    await assert.rejects(provider.authorize({
      identityToken: jwt(identity()), authorizationCode: 'fixture-code',
    }, nonce), expected('apple_unavailable'));
  }
});
