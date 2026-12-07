import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createAppleFinanceSource, readFinanceDownload } from '../src/storeFinanceDownload.ts';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const settings = { issuerId: 'test-issuer', keyId: 'TESTKEY001', key: privateKey,
  vendorNumber: '1234', appId: '5678', appSku: 'sample-app' };

test('Apple client requests exact report types with short-lived signed read-only scope', async () => {
  const calls: URL[] = [];
  const stub: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    calls.push(url);
    assert.equal(url.origin, 'https://api.appstoreconnect.apple.com');
    assert.equal(init?.redirect, 'error');
    const jwt = String(new Headers(init?.headers).get('Authorization')).replace(/^Bearer /, '');
    const [header, claims, signature] = jwt.split('.');
    const decoded = JSON.parse(Buffer.from(claims, 'base64url').toString());
    assert.deepEqual(decoded.scope, [`GET ${url.pathname}`]);
    assert.equal(decoded.exp - decoded.iat, 300);
    assert(verify('sha256', Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
    return new Response(Uint8Array.from(gzipSync('dummy\treport')));
  };
  const load = createAppleFinanceSource(settings, stub, () => 10_000);
  assert.equal(await load('apple-sales', '2026-12-05'), 'dummy\treport');
  assert.equal(await load('apple-subscriptions', '2026-12-05'), 'dummy\treport');
  assert.equal(await load('apple-financial', '2027-03'), 'dummy\treport');
  assert.deepEqual(calls.map(u => [u.pathname, u.searchParams.get('filter[reportType]'), u.searchParams.get('filter[version]'), u.searchParams.get('filter[regionCode]')]),
    [['/v1/salesReports','SALES','1_0',null], ['/v1/salesReports','SUBSCRIPTION','1_3',null], ['/v1/financeReports','FINANCE_DETAIL',null,'Z1']]);
});

test('missing reports do not clear prior data and provider failures never expose response bodies', async () => {
  for (const [status, code] of [[401,'credentials'],[403,'credentials'],[429,'throttled'],[500,'http']] as const) {
    await assert.rejects(createAppleFinanceSource(settings, async () => new Response('private', { status }))('apple-sales','2026-12-05'),
      { message: `Store report download: ${code}` });
  }
  assert.equal(await createAppleFinanceSource(settings, async () => new Response('private',{ status: 404 }))('apple-sales','2026-12-05'), null);
  await assert.rejects(createAppleFinanceSource(settings, async () => new Response('bad-gzip'))('apple-sales','2026-12-05'), { message: 'Store report download: invalid_archive' });
  await assert.rejects(createAppleFinanceSource(settings, async () => { throw new Error('private'); })('apple-sales','2026-12-05'), { message: 'Store report download: network' });
  await assert.rejects(readFinanceDownload(new Response('6 bytes'), 4), { message: 'Store report download: size_limit' });
  await assert.rejects(readFinanceDownload(new Response('6 bytes', { headers: { 'Content-Length': '7' } }), 4), { message: 'Store report download: size_limit' });
});
