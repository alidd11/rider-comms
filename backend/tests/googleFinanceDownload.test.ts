import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { createGoogleFinanceSource, decodeGoogleFinanceArchive } from '../src/googleFinanceDownload.ts';

function archive(input: Buffer, name = 'fixture.csv', method = 8): Buffer {
  const file = Buffer.from(name), packed = method === 8 ? deflateRawSync(input) : input;
  const local = Buffer.alloc(30), central = Buffer.alloc(46), footer = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(method, 8); local.writeUInt32LE(crc32(input), 14);
  local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(input.length, 22); local.writeUInt16LE(file.length, 26);
  central.writeUInt32LE(0x02014b50); central.writeUInt16LE(method, 10); central.writeUInt32LE(crc32(input), 16);
  central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(input.length, 24); central.writeUInt16LE(file.length, 28);
  footer.writeUInt32LE(0x06054b50); footer.writeUInt16LE(1, 8); footer.writeUInt16LE(1, 10);
  footer.writeUInt32LE(central.length + file.length, 12); footer.writeUInt32LE(local.length + file.length + packed.length, 16);
  return Buffer.concat([local, file, packed, central, file, footer]);
}
const csv = 'Package ID,SKU ID\r\ncom.example.app,premium\r\n';
const zip = archive(Buffer.from('\uFEFF' + csv, 'utf16le'));
test('reads deflated and stored CSV in memory, rejects invalid archives without extracting any files', () => {
  assert.equal(decodeGoogleFinanceArchive(zip), csv);
  assert.equal(decodeGoogleFinanceArchive(archive(Buffer.from(csv), 'fixture.csv', 0)), csv);
  assert.throws(() => decodeGoogleFinanceArchive(archive(Buffer.from(csv), '../outside.csv')), /invalid_archive/);
  const central = zip.readUInt32LE(zip.length - 6);
  const tooLarge = Buffer.from(zip);
  tooLarge.writeUInt32LE(65 * 1024 * 1024, central + 24);
  assert.throws(() => decodeGoogleFinanceArchive(tooLarge), /invalid_archive/);
  const unchangedCrc = Buffer.from(zip);
  unchangedCrc.writeUInt32LE(0, central + 16);
  assert.throws(() => decodeGoogleFinanceArchive(unchangedCrc), /invalid_archive/);
  assert.throws(() => decodeGoogleFinanceArchive(archive(Buffer.from('a\0b'))), /invalid_archive/);
});

test('signs read-only OAuth, uses fixed report URLs and reports unavailable without deleting an earlier file', async () => {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const settings = { key: key.privateKey, bucket: 'pubsite_prod_rev_12345',
    packageName: 'com.example.app', serviceEmail: 'finance@example-test.iam.gserviceaccount.com' };
  let calls = 0;
  const fake: typeof fetch = async (url, init) => {
    assert.equal(init?.redirect, 'error');
    if (++calls === 1) {
      assert.equal(url, 'https://oauth2.googleapis.com/token');
      const assertion = (init?.body as URLSearchParams).get('assertion') ?? '';
      const [h, p, s] = assertion.split('.');
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/devstorage.read_only');
      assert.equal(claims.exp - claims.iat, 300);
      assert.equal(verify('RSA-SHA256', Buffer.from(h + '.' + p), key.publicKey, Buffer.from(s, 'base64url')), true);
      return Response.json({ access_token: 'fixture', token_type: 'Bearer', expires_in: 3600 });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
    if (calls === 2) {
      assert.equal(url, 'https://storage.googleapis.com/storage/v1/b/pubsite_prod_rev_12345/o/earnings%2Fearnings_202612.zip?alt=media');
      return new Response(new Uint8Array(zip));
    }
    assert.equal(url, 'https://storage.googleapis.com/storage/v1/b/pubsite_prod_rev_12345/o/sales%2Fsalesreport_202612.zip?alt=media');
    return new Response(null, { status: 404 });
  };
  const read = createGoogleFinanceSource(settings, fake, () => Date.UTC(2026, 11, 7));
  await assert.rejects(read('google-estimated', '2026-13'), /http/);
  assert.equal(await read('google-earnings', '2026-12'), csv);
  assert.equal(await read('google-estimated', '2026-12'), null);
  assert.equal(calls, 3);
  const invalidToken = createGoogleFinanceSource(settings, async () => Response.json({ token_type: 'private-marker' }));
  await assert.rejects(invalidToken('google-earnings','2026-12'), { message: 'Store report download: credentials' });
  const unavailable = createGoogleFinanceSource(settings, async (url) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/')) {
      return Response.json({ access_token: 'fixture', token_type: 'Bearer', expires_in: 3600 });
    }
    throw new Error('private-marker');
  });
  await assert.rejects(unavailable('google-earnings','2026-12'), { message: 'Store report download: network' });
});
