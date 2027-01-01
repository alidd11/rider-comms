import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserLocalCache } from '../src/browserLocalCache.ts';
import { createWebMediaDraftStorage, type StoredWebMediaDraft } from '../src/mediaDraftWebService.ts';
import { serializeLocalOperation, serializeLocalAccountCleanup } from '../src/serializedLocalOperation.ts';
import { accountTextDraftKey } from '../src/createDraftKey.ts';
import type { MediaDraftInput } from '../src/mediaDraftRecord.ts';

const old = 'rider_old', next = 'rider_next';
const oldKey = accountTextDraftKey(old), nextKey = accountTextDraftKey(next);
const oldDemo = '@rider-comms/social-demo/v2/' + old, nextDemo = '@rider-comms/social-demo/v2/' + next;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}
function fixture() {
  const local = new Map<string,string>(), media = new Map<string,StoredWebMediaDraft>();
  const storage = {
    getItem: async (key: string) => local.get(key) ?? null,
    setItem: async (key: string,value: string) => { local.set(key,value); },
    removeItem: async (key: string) => { local.delete(key); },
  };
  const cache = createBrowserLocalCache(storage);
  cache.activateLocalAccount(old);
  const mediaStore = {
    get: async (key: string) => media.get(key),
    put: async (key: string,value: StoredWebMediaDraft) => { media.set(key,value); },
    remove: async (key: string) => { media.delete(key); },
  };
  const source = URL.createObjectURL(new Blob(['synthetic media'], { type: 'image/jpeg' }));
  const draft: MediaDraftInput = { mode: 'Post', caption: 'old-private', category: 'motorcycles',
    audience: 'private', media: [{ id: 'fixture', kind: 'image', fileName: 'image.jpg', uri: source }] };
  return { cache, local, media, mediaStore, source, draft, storage, clean: () => URL.revokeObjectURL(source) };
}

test('browser lease revokes old account and old same-account generation, denying foreign keys', async () => {
  const f = fixture();
  try {
    const first = f.cache.localLease(old);
    await f.cache.writeLocalRecord(first, oldKey, 'private old value');
    await assert.rejects(f.cache.readLocalRecord(first, nextKey), /unavailable/);
    f.cache.activateLocalAccount(next);
    assert.throws(() => f.cache.localLease(old), /unavailable/);
    await assert.rejects(f.cache.readLocalRecord(first, oldKey), /unavailable/);
    f.cache.activateLocalAccount(old);
    await assert.rejects(f.cache.writeLocalRecord(first, oldKey, 'old stale edit'), /unavailable/);
    assert.equal(await f.cache.readLocalRecord(f.cache.localLease(old), oldKey), 'private old value');
  } finally { f.clean(); }
});

test('old browser media preparation cannot commit after account switch', async () => {
  const f = fixture();
  try {
    const started = deferred<void>(), read = deferred<Response>();
    const service = createWebMediaDraftStorage(f.mediaStore,f.cache,async () => { started.resolve(); return read.promise; });
    const saving = service.writeMediaDraft(old,f.draft);
    await started.promise;
    f.cache.activateLocalAccount(next);
    read.resolve(new Response(new Blob(['old-private-bytes'], { type: 'image/jpeg' })));
    await assert.rejects(saving,/unavailable/);
    assert.equal(f.media.size,0);
    await assert.rejects(service.readMediaDraft(old),/unavailable/);
  } finally { f.clean(); }
});

test('old browser media read completing after revocation allocates no blob URL', async () => {
  const f = fixture();
  try {
    const baseline = createWebMediaDraftStorage(f.mediaStore,f.cache);
    await baseline.writeMediaDraft(old,f.draft);
    const started = deferred<void>(), held = deferred<StoredWebMediaDraft|undefined>();
    let created = 0;
    const service = createWebMediaDraftStorage({ ...f.mediaStore, get: async () => { started.resolve(); return held.promise; } },
      f.cache,fetch,{ createObjectURL: () => { created++; return 'blob:old'; }, revokeObjectURL: () => {} });
    const reading = service.readMediaDraft(old);
    await started.promise;
    f.cache.activateLocalAccount(next);
    held.resolve(f.media.get(oldKey));
    await assert.rejects(reading,/unavailable/);
    assert.equal(created,0);
  } finally { f.clean(); }
});

test('browser object URLs created before a stale restore is detected are released', async () => {
  const f = fixture();
  try {
    const baseline = createWebMediaDraftStorage(f.mediaStore,f.cache);
    await baseline.writeMediaDraft(old,f.draft);
    const revoked: string[] = [];
    const service = createWebMediaDraftStorage(f.mediaStore,f.cache,fetch,{
      createObjectURL: () => { f.cache.activateLocalAccount(next); return 'blob:private-old'; },
      revokeObjectURL: url => { revoked.push(url); },
    });
    await assert.rejects(service.readMediaDraft(old),/unavailable/);
    assert.deepEqual(revoked,['blob:private-old']);
    assert.equal(f.media.has(oldKey),true);
  } finally { f.clean(); }
});

test('confirmed account cleanup drains both queues and deletes only captured rider text/demo/media', async () => {
  const f = fixture();
  try {
    const service = createWebMediaDraftStorage(f.mediaStore,f.cache);
    await service.writeMediaDraft(old,f.draft);
    const lease = f.cache.localLease(old);
    await f.cache.writeLocalRecord(lease,oldKey,'old-text');
    await f.cache.writeLocalRecord(lease,oldDemo,'old-demo');
    f.media.set(nextKey,f.media.get(oldKey)!); // independent synthetic next account data
    f.local.set(nextKey,'next-text');
    f.local.set(nextDemo,'next-demo');
    const draftPending = deferred<void>(), demoPending = deferred<void>();
    const lateDraft = serializeLocalOperation(oldKey, async () => {
      await draftPending.promise;
      await f.cache.writeLocalRecord(lease,oldKey,'late');
    });
    const lateDemo = serializeLocalOperation(oldDemo, async () => {
      await demoPending.promise;
      await f.cache.writeLocalRecord(lease,oldDemo,'late');
    });
    const checked = Promise.allSettled([lateDraft,lateDemo]);
    f.cache.activateLocalAccount(next);
    let cleaned = false;
    const cleanup = serializeLocalAccountCleanup(oldKey,oldDemo,async () => {
      await service.forgetDeletedMediaDraft(old,[oldKey,oldDemo]); cleaned = true;
    });
    draftPending.resolve();
    await Promise.resolve();
    assert.equal(cleaned,false);
    demoPending.resolve();
    await cleanup;
    assert((await checked).every(result => result.status === 'rejected'));
    assert.equal(f.local.has(oldKey),false);
    assert.equal(f.local.has(oldDemo),false);
    assert.equal(f.media.has(oldKey),false);
    assert.equal(f.local.get(nextKey),'next-text');
    assert.equal(f.local.get(nextDemo),'next-demo');
    assert.equal(f.media.has(nextKey),true);
    assert.equal(f.cache.localLease(next).account,next);
  } finally { f.clean(); }
});
