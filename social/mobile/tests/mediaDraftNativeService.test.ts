import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { createPrivateCacheVault, type PrivateCacheDependencies, type PrivateCacheLease } from '../../../shared/src/privateCacheVault.ts';
import { createNativeMediaDraftStorage } from '../src/mediaDraftNativeService.ts';
import { accountTextDraftKey } from '../src/createDraftKey.ts';
import { describeMedia } from '../src/mediaDraftRecord.ts';
import { nativeSocialStorageKey } from '../src/socialCacheKeys.ts';
import { requireDraftProtection, type DraftProtection } from '../src/mediaDraftProtection.ts';
import { MAX_IMAGE_BYTES } from '../src/upload.ts';

const account = 'rider_fixture';
const foreign = 'rider_foreign';
const key = '@rider-comms/social/media-draft-v2/' + account;
const legacyKey = accountTextDraftKey(account) + '/media-v1';
const draftText = { mode: 'Post' as const, caption: 'A private caption', audience: 'private' as const, category: 'motorcycles' as const };
const bytes = Buffer.from('synthetic raw image fixture');

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'social-media-native-'));
  const root = pathToFileURL(directory).href + '/';
  const source = pathToFileURL(join(directory, 'source.jpg')).href;
  await writeFile(fileURLToPath(source), bytes);
  const media = { id: 'image-1', kind: 'image' as const, fileName: 'secret.jpg', uri: source };
  const draft = { ...draftText, media: [media], paidContent: false };
  const data = new Map<string,string>(), secrets = new Map<string,string>();
  let afterWrite: ((key: string) => void) | undefined;
  let afterCopy: (() => void) | undefined;
  const storage = {
    getItem: async (k: string) => data.get(nativeSocialStorageKey(k)) ?? null,
    setItem: async (k: string,v: string) => { data.set(nativeSocialStorageKey(k),v); afterWrite?.(k); },
    removeItem: async (k: string) => { data.delete(nativeSocialStorageKey(k)); },
  };
  const secret = {
    get: async (k: string) => secrets.get(k) ?? null,
    set: async (k: string,v: string) => { secrets.set(k,v); },
    remove: async (k: string) => { secrets.delete(k); },
  };
  // Host test provider only; production uses the single Expo native adapter.
  const crypto: PrivateCacheDependencies['crypto'] = {
    generateKey: async () => randomBytes(32).toString('hex'), randomId: async () => randomUUID(),
    seal: async (plain,key,aad) => {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
      cipher.setAAD(Buffer.from(aad));
      return Buffer.concat([iv,cipher.update(plain,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
    },
    open: async (encoded,key,aad) => {
      const input = Buffer.from(encoded,'base64'), cipher = createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),input.subarray(0,12));
      cipher.setAAD(Buffer.from(aad)); cipher.setAuthTag(input.subarray(-16));
      return Buffer.concat([cipher.update(input.subarray(12,-16)),cipher.final()]).toString('utf8');
    },
  };
  const vault = createPrivateCacheVault({ storage, secret, crypto }, 'social');
  let lease = vault.activate(account);
  const localLease = (id: string) => { const value = vault.lease(id); if (!value) throw Error('Unavailable'); return value; };
  const cache = {
    localLease, assertLocalLease: (l: PrivateCacheLease) => { if (localLease(l.account) !== l) throw Error('Unavailable'); },
    readLocalRecord: vault.read, writeLocalRecord: vault.write, removeLocalRecord: vault.remove, forgetLocalAccount: vault.forget,
  };
  const fs = {
    documentDirectory: root,
    readDirectoryAsync: async (uri: string) => readdir(fileURLToPath(uri)),
    makeDirectoryAsync: async (uri: string) => { await mkdir(fileURLToPath(uri), { recursive: true }); },
    copyAsync: async ({from,to}: {from:string;to:string}) => { await copyFile(fileURLToPath(from), fileURLToPath(to)); afterCopy?.(); },
    getInfoAsync: async (uri: string) => { try { const s = await stat(fileURLToPath(uri)); return { exists: true as const, isDirectory: s.isDirectory(), size: s.size, uri, modificationTime: s.mtimeMs }; } catch { return { exists: false as const, isDirectory: false as const, uri }; } },
    deleteAsync: async (uri: string) => { await rm(fileURLToPath(uri), { recursive: true, force: true }); },
  };
  const service = createNativeMediaDraftStorage(fs, cache);
  return { root, draft, media, data, secrets, vault, fs, cache, service, localLease,
    revoke: () => { vault.deactivate(lease); lease = vault.activate(foreign); },
    resume: () => { vault.deactivate(lease); lease = vault.activate(account); },
    onWrite: (fn?: (key: string) => void) => { afterWrite = fn; }, onCopy: (fn?: () => void) => { afterCopy = fn; },
    clean: () => rm(directory, { recursive: true, force: true }),
  };
}

test('real filesystem draft saves authenticated metadata, keeps raw bytes unchanged, denies foreign lease', async () => {
  const f = await fixture();
  try {
    const [saved] = await f.service.writeMediaDraft(account, f.draft);
    assert.match(f.data.get(legacyKey) ?? '', /^vault:1:/);
    assert(!f.data.get(legacyKey)?.includes('A private caption'));
    assert(!f.data.get(legacyKey)?.includes('secret.jpg'));
    assert.deepEqual(await readFile(fileURLToPath(saved.uri)), bytes);
    assert.equal((await f.service.readMediaDraft(account))?.caption, f.draft.caption);
    f.revoke();
    await assert.rejects(f.service.readMediaDraft(account));
    await assert.rejects(f.service.readMediaDraft(account, f.localLease(foreign)));
    assert.equal(await f.service.readMediaDraft(foreign), null);
    f.resume();
    assert.equal((await f.service.readMediaDraft(account))?.media[0].uri, saved.uri);
  } finally { await f.clean(); }
});

test('legacy manifest only migrates on authenticated account read; downgrade denied; key and raw bytes survive failed generation', async () => {
  const f = await fixture();
  try {
    const generation = '1798488000000-legacy';
    const dir = f.root + 'social-drafts-v1/' + account + '/' + generation + '/';
    await f.fs.makeDirectoryAsync(dir);
    await f.fs.copyAsync({ from: f.media.uri, to: dir + '0.jpg' });
    const raw = JSON.stringify({ generation, record: { text: draftText, media: [describeMedia(f.media, bytes.length)], paidContent: false } });
    f.data.set(legacyKey, raw);
    f.revoke();
    await assert.rejects(f.service.readMediaDraft(account));
    assert.equal(f.data.get(legacyKey), raw);
    f.resume();
    assert.equal((await f.service.readMediaDraft(account))?.caption, f.draft.caption);
    assert.match(f.data.get(legacyKey) ?? '', /^vault:1:/);
    // Attempting to restore a previous plaintext value in the same physical
    // slot must fail the common vault's protected migration marker.
    const sealed = f.data.get(legacyKey)!;
    f.data.set(legacyKey, raw);
    await assert.rejects(f.service.readMediaDraft(account));
    f.data.set(legacyKey, sealed);
    f.onCopy(() => f.revoke());
    await assert.rejects(f.service.writeMediaDraft(account, { ...f.draft, caption: 'stale' }));
    f.onCopy();
    f.resume();
    assert.equal((await f.service.readMediaDraft(account))?.media[0].uri, dir + '0.jpg');
    assert.deepEqual(await readFile(fileURLToPath(dir + '0.jpg')), bytes);
  } finally { await f.clean(); }
});

test('revoke during durable metadata commit preserves prior and possibly committed generation', async () => {
  const f = await fixture();
  try {
    const [old] = await f.service.writeMediaDraft(account, f.draft);
    f.onWrite(name => { if (name === key) f.revoke(); });
    await assert.rejects(f.service.writeMediaDraft(account, { ...f.draft, caption: 'new committed' }));
    f.onWrite();
    f.resume();
    const restored = await f.service.readMediaDraft(account);
    assert.equal(restored?.caption, 'new committed');
    assert.deepEqual(await readFile(fileURLToPath(restored!.media[0].uri)), bytes);
    assert.deepEqual(await readFile(fileURLToPath(old.uri)), bytes);
    await f.service.forgetDeletedMediaDraft(account, [accountTextDraftKey(account)]);
    assert.equal(f.data.has(legacyKey), false);
    assert.equal(f.secrets.size, 0);
    await assert.rejects(stat(fileURLToPath(old.uri)));
    await assert.rejects(f.service.readMediaDraft(account));
  } finally { await f.clean(); }
});

test('iOS protection port is mandatory before native draft creation and before restoring old media', async () => {
  const f = await fixture();
  try {
    const [saved] = await f.service.writeMediaDraft(account, f.draft);
    const root = f.root + 'social-drafts-v1/' + account + '/';
    const before = await f.fs.readDirectoryAsync(root);
    const service = createNativeMediaDraftStorage(f.fs, f.cache, requireDraftProtection(null));
    await assert.rejects(service.writeMediaDraft(account, { ...f.draft, caption: 'must not persist' }), /protection unavailable/);
    await assert.rejects(service.readMediaDraft(account), /protection unavailable/);
    assert.deepEqual(await f.fs.readDirectoryAsync(root), before);
    assert.equal((await f.service.readMediaDraft(account))?.media[0].uri, saved.uri);
    assert.deepEqual(await readFile(fileURLToPath(saved.uri)), bytes);
  } finally { await f.clean(); }
});

test('native draft workflow uses protected copy, checks old files before exposure, and retains prior manifest on failure', async () => {
  const f = await fixture();
  try {
    const [existing] = await f.service.writeMediaDraft(account, f.draft);
    const base = f.root + 'social-drafts-v1/' + account + '/';
    const existingGeneration = existing.uri.slice(base.length).split('/')[0];
    const calls: string[] = [];
    let failCopy = false, failRead = false;
    const bridge: DraftProtection = {
      prepareGeneration: async (rider, generation) => {
        assert.equal(rider, account); calls.push('prepare');
        await f.fs.makeDirectoryAsync(base + generation + '/');
      },
      copyProtected: async (rider, generation, name, source, limit) => {
        assert.equal(rider, account); assert.equal(name, '0.jpg');
        assert.equal(source, f.media.uri); assert.equal(limit, MAX_IMAGE_BYTES);
        calls.push('copy');
        await f.fs.copyAsync({ from: source, to: base + generation + '/' + name });
        if (failCopy) throw Error('Native failure with private path');
      },
      protectExisting: async (rider, generation, name) => {
        assert.equal(rider, account); assert.equal(name, '0.jpg');
        calls.push('protect:' + generation);
        if (failRead) throw Error('locked');
      },
    };
    const service = createNativeMediaDraftStorage(f.fs, f.cache, requireDraftProtection(bridge));
    assert.equal((await service.readMediaDraft(account))?.media[0].uri, existing.uri);
    assert.deepEqual(calls, ['protect:' + existingGeneration]);
    failRead = true;
    await assert.rejects(service.readMediaDraft(account), /protection unavailable/);
    assert.deepEqual(await readFile(fileURLToPath(existing.uri)), bytes);
    failRead = false;
    failCopy = true;
    await assert.rejects(service.writeMediaDraft(account, { ...f.draft, caption: 'blocked' }), /protection unavailable/);
    assert.equal((await service.readMediaDraft(account))?.media[0].uri, existing.uri);
    assert.deepEqual(await f.fs.readDirectoryAsync(base), [existingGeneration]);
    failCopy = false;
    calls.length = 0;
    // Guard against an accidental fallback: ordinary native copy is disabled
    // at this entry point. Only our explicit bridge can write the staged file.
    const noFallback = createNativeMediaDraftStorage({ ...f.fs, copyAsync: async () => { throw Error('plaintext fallback'); } }, f.cache, requireDraftProtection(bridge));
    const [saved] = await noFallback.writeMediaDraft(account, { ...f.draft, caption: 'protected path' });
    assert.notEqual(saved.uri, existing.uri);
    assert.deepEqual(calls, ['prepare', 'copy']);
    assert.equal((await noFallback.readMediaDraft(account))?.caption, 'protected path');
    assert.deepEqual(await readFile(fileURLToPath(f.media.uri)), bytes);
  } finally { await f.clean(); }
});

test('revoked lease during the protected-copy operation cannot commit its generation', async () => {
  const f = await fixture();
  try {
    const [existing] = await f.service.writeMediaDraft(account, f.draft);
    const base = f.root + 'social-drafts-v1/' + account + '/';
    const service = createNativeMediaDraftStorage(f.fs, f.cache, requireDraftProtection({
      prepareGeneration: async (_rider, generation) => { await f.fs.makeDirectoryAsync(base + generation + '/'); },
      copyProtected: async (_rider, generation, name, source) => {
        await f.fs.copyAsync({ from: source, to: base + generation + '/' + name });
        f.revoke();
      },
      protectExisting: async () => {},
    }));
    await assert.rejects(service.writeMediaDraft(account, { ...f.draft, caption: 'revoked' }));
    f.resume();
    assert.equal((await service.readMediaDraft(account))?.media[0].uri, existing.uri);
    assert.equal((await f.fs.readDirectoryAsync(base)).length, 1);
  } finally { await f.clean(); }
});
