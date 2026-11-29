import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMedia, draftExtension, parseDraftRecord } from '../src/mediaDraftRecord.ts';
import { MAX_IMAGE_BYTES } from '../src/upload.ts';
const text = { mode: 'Post', caption: 'Sunday', audience: 'private', category: 'motorcycles' };
const item = { id: 'image-1', uri: 'file:///private/pic.jpg', kind: 'image' as const, fileName: 'pic.jpg' };
test('draft record stores only bounded validated descriptors, not original locations', () => {
  const media = describeMedia(item, 128);
  assert.equal('uri' in media, false);
  const record = parseDraftRecord({ text, media: [{ ...media, uri: 'https://example.invalid/private' }] });
  assert.equal(record?.media[0].fileSize, 128);
  assert.equal('uri' in record!.media[0], false);
  assert.equal(parseDraftRecord({ text, media: [{ ...media, id: '../outside' }] }), null);
  assert.equal(parseDraftRecord({ text, media: [{ ...media, fileSize: MAX_IMAGE_BYTES + 1 }] }), null);
  assert.equal(parseDraftRecord({ text, media: [media, media] }), null);
  assert.equal(draftExtension({ ...media, fileName: '../../malicious.html' }), 'jpg');
  assert.throws(() => describeMedia(item, 0));
});
