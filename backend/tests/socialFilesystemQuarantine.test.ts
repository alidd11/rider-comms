import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FilesystemUploadQuarantine } from '../src/socialFilesystemQuarantine.ts';
import { chunkDigest, SOCIAL_UPLOAD_CHUNK_BYTES as CHUNK } from '../src/socialUploadProtocol.ts';

const id = '12345678-1234-4234-8234-123456789abc';
const bytes = Buffer.from('private test media');
const receipt = { offset: 0, bytes: bytes.length, sha256: chunkDigest(bytes) };
let base: string, root: string;
let store: FilesystemUploadQuarantine;

describe('private filesystem upload quarantine', () => {
  before(async () => { base = await realpath(await mkdtemp(join(tmpdir(), 'social-quarantine-test-'))); });
  beforeEach(async () => {
    root = join(base, 'private');
    await rm(root, { recursive: true, force: true });
    await mkdir(root, { mode: 0o700 });
    store = await FilesystemUploadQuarantine.connect(root);
  });
  after(async () => { await rm(base, { recursive: true, force: true }); });

  it('persists exact chunks across adapter instances with private permissions and idempotent purge', async () => {
    await store.write(id, receipt, bytes);
    const reopened = await FilesystemUploadQuarantine.connect(root);
    assert.deepEqual(await reopened.read(id, receipt), bytes);
    await reopened.write(id, receipt, bytes);
    assert.equal((await lstat(join(root, id))).mode & 0o777, 0o700);
    assert.equal((await lstat(join(root, id, '0.chunk'))).mode & 0o777, 0o600);
    await assert.rejects(reopened.write(id, { ...receipt, sha256: chunkDigest(Buffer.alloc(bytes.length)) }, Buffer.alloc(bytes.length)), /corrupt/);
    assert.deepEqual(await readFile(join(root, id, '0.chunk')), bytes);
    await reopened.purge(id);
    await reopened.purge(id);
    await assert.rejects(reopened.read(id, receipt), { code: 'ENOENT' });
  });

  it('rejects invalid paths, oversized receipts, hash mismatches and damaged stored bytes', async () => {
    for (const bad of ['../escape', '', 'not-a-uuid'])
      await assert.rejects(store.write(bad, receipt, bytes), /invalid_quarantine_session/);
    for (const bad of [{ offset: -1 }, { offset: 1 }, { offset: CHUNK * 50 }, { bytes: 0 },
      { bytes: CHUNK + 1 }, { bytes: NaN }, { offset: NaN }, { sha256: '../escape' }])
      await assert.rejects(store.write(id, { ...receipt, ...bad }, bytes), /invalid_quarantine_receipt/);
    await assert.rejects(store.write(id, receipt, Buffer.alloc(1)), /corrupt/);
    await assert.rejects(store.write(id, receipt, Buffer.alloc(bytes.length)), /corrupt/);
    await store.write(id, receipt, bytes);
    await writeFile(join(root, id, '0.chunk'), Buffer.alloc(bytes.length));
    await assert.rejects(store.read(id, receipt), /corrupt/);
    await writeFile(join(root, id, '0.chunk'), Buffer.alloc(bytes.length + 1));
    await assert.rejects(store.read(id, receipt), /corrupt/);
  });

  it('recovers a complete pending chunk but refuses partial crash remnants', async () => {
    const dir = join(root, id);
    await mkdir(dir, { mode: 0o700 });
    await writeFile(join(dir, '0.chunk.pending'), bytes, { mode: 0o600 });
    await store.write(id, receipt, bytes);
    assert.deepEqual(await store.read(id, receipt), bytes);
    await assert.rejects(lstat(join(dir, '0.chunk.pending')), { code: 'ENOENT' });
    const next = { ...receipt, offset: CHUNK };
    await writeFile(join(dir, '1.chunk.pending'), Buffer.alloc(1), { mode: 0o600 });
    await assert.rejects(store.write(id, next, bytes), /corrupt/);
    await store.purge(id);
  });

  it('refuses symlink directories/files, permissive roots and disappearing or replaced mounts', async () => {
    const outside = join(base, 'outside');
    await mkdir(outside, { recursive: true, mode: 0o700 });
    const sentinel = join(outside, 'sentinel');
    await writeFile(sentinel, bytes, { mode: 0o600 });
    await symlink(outside, join(root, id));
    await assert.rejects(store.write(id, receipt, bytes), /not_private/);
    await assert.rejects(store.purge(id), /not_private/);
    await rm(join(root, id));
    await mkdir(join(root, id), { mode: 0o700 });
    await symlink(sentinel, join(root, id, '0.chunk'));
    await assert.rejects(store.read(id, receipt), { code: 'ELOOP' });
    await assert.rejects(store.write(id, receipt, bytes), { code: 'ELOOP' });
    await store.purge(id);
    assert.deepEqual(await readFile(sentinel), bytes);
    await chmod(root, 0o755);
    await assert.rejects(FilesystemUploadQuarantine.connect(root), /not_private/);
    await chmod(root, 0o700);
    await assert.rejects(FilesystemUploadQuarantine.connect('relative'), /invalid_quarantine_root/);
    const alias = join(base, 'alias');
    await symlink(root, alias);
    await assert.rejects(FilesystemUploadQuarantine.connect(alias), /invalid_quarantine_root/);
    await rename(root, join(base, 'old-root'));
    await assert.rejects(store.purge(id), { code: 'ENOENT' });
    await mkdir(root, { mode: 0o700 });
    await assert.rejects(store.purge(id), /root_changed/);
  });
});
