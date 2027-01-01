import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrepareMedia, isOwnedPhotoCacheFile } from '../src/preparedMediaResource.ts';
import { publishDraft, createPublishAttempt } from '../src/publishPost.ts';
import type { ComposerDraft } from '../src/upload.ts';

const source = 'file:///private/document/draft/photo.jpg';
const cache = 'file:///private/Library/Caches/';
const jpeg = cache + 'ImageManipulator/12345678-1234-1234-1234-123456789abc.jpg';
const draft: ComposerDraft = { mode: 'Post', caption: 'test', audience: 'private', category: 'cars',
  media: [{ id: 'p', kind: 'image', uri: source, fileName: 'photo.jpg' }] };

test('cleanup only accepts actual manipulator cache UUID JPEGs', () => {
  assert.equal(isOwnedPhotoCacheFile(jpeg, cache), true);
  for (const uri of [source, cache + 'ImageManipulator/../photo.jpg', jpeg + '?x', jpeg + '/p', 'https://host/photo.jpg', cache + 'other/12345678-1234-1234-1234-123456789abc.jpg'])
    assert.equal(isOwnedPhotoCacheFile(uri, cache), false);
  assert.equal(isOwnedPhotoCacheFile(jpeg, null), false);
});

function fixture() {
  const files = new Set([source]);
  const removed: string[] = [];
  let closed = 0;
  let onRead = () => {};
  const prepare = createPrepareMedia({
    read: async uri => {
      assert(files.has(uri)); onRead();
      return Object.assign(new Blob(['image']), { close: () => { closed++; } });
    },
    convertPhoto: async () => { files.add(jpeg); return jpeg; },
    removePhoto: async uri => { removed.push(uri); files.delete(uri); },
  });
  return { files, removed, prepare, get closed() { return closed; }, setRead(fn: () => void) { onRead = fn; } };
}

test('actual publish path retains converted input until upload settles then removes it', async () => {
  const f = fixture();
  await publishDraft({
    uploadSocialMedia: async (body) => {
      assert(f.files.has(jpeg)); assert.equal(f.closed, 0);
      assert.equal(await body.text(), 'image');
      return { id: 'uploaded' } as never;
    },
    createSocialPost: async () => { assert(!f.files.has(jpeg)); return {} as never; },
  }, draft, f.prepare);
  assert.deepEqual(f.removed, [jpeg]); assert.equal(f.closed, 1); assert(f.files.has(source));
});

test('failed photo read deletes generated file without deleting source', async () => {
  const f = fixture(); f.setRead(() => { throw Error('read failed'); });
  await assert.rejects(f.prepare(draft.media[0]), /read failed/);
  assert.deepEqual(f.removed, [jpeg]); assert(f.files.has(source)); assert(!f.files.has(jpeg));
});

test('upload rejection and cancellation during preparation both release owned bytes', async () => {
  const f = fixture();
  const client = { uploadSocialMedia: async () => { throw Error('offline'); }, createSocialPost: async () => { throw Error('unexpected'); } };
  await assert.rejects(publishDraft(client, draft, f.prepare), /offline/);
  assert(!f.files.has(jpeg));
  const controller = new AbortController();
  f.setRead(() => controller.abort());
  await assert.rejects(publishDraft(client, draft, f.prepare, undefined, createPublishAttempt(), { signal: controller.signal }), /cancelled/);
  assert.equal(f.closed, 2); assert.deepEqual(f.removed, [jpeg, jpeg]); assert(f.files.has(source));
});

test('video and unchanged source are never removed, but blob reference closes once', async () => {
  let closed = 0;
  const removed: string[] = [];
  const prepare = createPrepareMedia({ read: async () => Object.assign(new Blob(['media']), { close: () => { closed++; } }),
    convertPhoto: async () => source, removePhoto: async uri => { removed.push(uri); } });
  const photo = await prepare(draft.media[0]);
  await photo.release?.(); await photo.release?.();
  const video = await prepare({ ...draft.media[0], kind: 'video', fileName: 'video.mp4' });
  await video.release?.();
  assert.equal(closed, 2); assert.deepEqual(removed, []);
});

test('invalid prepared size releases bytes; cleanup failure after acknowledged upload cannot cause a duplicate', async () => {
  const attempt = createPublishAttempt();
  let releases = 0;
  let uploads = 0;
  const client = { uploadSocialMedia: async () => { uploads++; return { id: 'u' } as never; },
    createSocialPost: async () => ({ id: 'post' }) as never };
  await assert.rejects(publishDraft(client, draft, async () => ({
    body: new Blob([]), type: 'image/jpeg', release: async () => { releases++; },
  }), undefined, attempt), /empty or too large/);
  assert.equal(uploads, 0);
  await publishDraft(client, draft, async () => ({
    body: new Blob(['image']), type: 'image/jpeg', release: async () => { releases++; throw Error('cleanup failed'); },
  }), undefined, attempt);
  assert.equal(uploads, 1); assert.equal(releases, 2);
});
