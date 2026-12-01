import { constants } from 'node:fs';
import { link, lstat, mkdir, open, realpath, rm, unlink } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { chunkDigest, SOCIAL_UPLOAD_CHUNK_BYTES } from './socialUploadProtocol.ts';
import type { ChunkReceipt } from './socialUploadProtocol.ts';
import type { UploadQuarantine } from './socialUploadSessionStore.ts';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_BYTES = 200 * 1024 * 1024;
const NOFOLLOW = constants.O_NOFOLLOW;
const DIRECTORY = constants.O_DIRECTORY;
const missing = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT';
const exists = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST';

function validateReceipt(receipt: ChunkReceipt): string {
  if (!Number.isSafeInteger(receipt.offset) || receipt.offset < 0 ||
      receipt.offset % SOCIAL_UPLOAD_CHUNK_BYTES !== 0 ||
      !Number.isSafeInteger(receipt.bytes) || receipt.bytes < 1 ||
      receipt.bytes > SOCIAL_UPLOAD_CHUNK_BYTES || receipt.offset + receipt.bytes > MAX_BYTES ||
      !/^[0-9a-f]{64}$/.test(receipt.sha256)) throw Error('invalid_quarantine_receipt');
  return String(receipt.offset / SOCIAL_UPLOAD_CHUNK_BYTES) + '.chunk';
}

async function privateDirectory(path: string) {
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0 ||
      (process.getuid && info.uid !== process.getuid())) throw Error('quarantine_directory_not_private');
  return info;
}

async function syncDirectory(path: string): Promise<void> {
  const fd = await open(path, constants.O_RDONLY | DIRECTORY | NOFOLLOW);
  try { await fd.sync(); } finally { await fd.close(); }
}

async function readChunk(path: string, receipt: ChunkReceipt): Promise<Buffer> {
  const fd = await open(path, constants.O_RDONLY | NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size !== receipt.bytes || (info.mode & 0o077) !== 0 ||
        (process.getuid && info.uid !== process.getuid())) throw Error('quarantine_chunk_corrupt');
    // Allocate only the bounded receipt size, not whatever the file claims.
    const bytes = Buffer.alloc(receipt.bytes);
    let offset = 0;
    while (offset < bytes.length) {
      const read = await fd.read(bytes, offset, bytes.length - offset, offset);
      if (read.bytesRead === 0) throw Error('quarantine_chunk_corrupt');
      offset += read.bytesRead;
    }
    if (chunkDigest(bytes) !== receipt.sha256) throw Error('quarantine_chunk_corrupt');
    return bytes;
  } finally { await fd.close(); }
}

/**
 * Internal Linux/POSIX adapter for a pre-provisioned private persistent volume.
 * No environment auto-enable, no HTTP access, no use of the processed bucket.
 * Requires the manifest store's row lock AND a single fenced storage writer
 * during production operation. Do not use ephemeral per-replica directories.
 */
export class FilesystemUploadQuarantine implements UploadQuarantine {
  private readonly root: string;
  private readonly device: number;
  private readonly inode: number;
  private constructor(root: string, device: number, inode: number) {
    this.root = root; this.device = device; this.inode = inode;
  }

  static async connect(root: string): Promise<FilesystemUploadQuarantine> {
    if (!isAbsolute(root) || resolve(root) === '/' || await realpath(root) !== resolve(root))
      throw Error('invalid_quarantine_root');
    const canonical = resolve(root);
    const info = await privateDirectory(canonical);
    return new FilesystemUploadQuarantine(canonical, info.dev, info.ino);
  }

  private async directory(id: string, create: boolean): Promise<string> {
    if (!UUID.test(id)) throw Error('invalid_quarantine_session');
    const current = await privateDirectory(this.root);
    if (current.dev !== this.device || current.ino !== this.inode) throw Error('quarantine_root_changed');
    const path = join(this.root, id);
    if (create) {
      try { await mkdir(path, { mode: 0o700 }); }
      catch (error) { if (!exists(error)) throw error; }
      await privateDirectory(path);
      await syncDirectory(this.root);
    } else {
      await privateDirectory(path);
    }
    return path;
  }

  async write(id: string, receipt: ChunkReceipt, bytes: Uint8Array): Promise<void> {
    const name = validateReceipt(receipt);
    if (bytes.byteLength !== receipt.bytes) throw Error('quarantine_chunk_corrupt');
    const snapshot = Buffer.from(bytes);
    if (chunkDigest(snapshot) !== receipt.sha256) throw Error('quarantine_chunk_corrupt');
    const dir = await this.directory(id, true);
    const target = join(dir, name);
    const pending = target + '.pending';
    // Accepted chunks are immutable. An exact retry after a lost database
    // commit succeeds; conflicting bytes never overwrite the original.
    try { await readChunk(target, receipt); await syncDirectory(dir); return; }
    catch (error) { if (!missing(error)) throw error; }
    let fd;
    try { fd = await open(pending, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW, 0o600); }
    catch (error) { if (!exists(error)) throw error; }
    if (fd) {
      try { await fd.writeFile(snapshot); await fd.sync(); }
      catch (error) { await fd.close(); await unlink(pending).catch(() => {}); throw error; }
      await fd.close();
    } else {
      // A crashed writer may leave a complete pending chunk. Verify it
      // and flush it before publishing; partial or conflicting data fails
      // closed and requires session cancellation/expiry, never overwrite.
      await readChunk(pending, receipt);
      const recovery = await open(pending, constants.O_RDONLY | NOFOLLOW);
      try { await recovery.sync(); } finally { await recovery.close(); }
    }
    try { await link(pending, target); }
    catch (error) { if (!exists(error)) throw error; await readChunk(target, receipt); }
    await syncDirectory(dir);
    await unlink(pending);
    await syncDirectory(dir);
  }

  async read(id: string, receipt: ChunkReceipt): Promise<Uint8Array> {
    const name = validateReceipt(receipt);
    const dir = await this.directory(id, false);
    return readChunk(join(dir, name), receipt);
  }

  async purge(id: string): Promise<void> {
    if (!UUID.test(id)) throw Error('invalid_quarantine_session');
    let dir: string;
    try { dir = await this.directory(id, false); }
    catch (error) {
      if (!missing(error)) throw error;
      // Missing root/mount must NOT be treated as successful deletion.
      const current = await privateDirectory(this.root);
      if (current.dev !== this.device || current.ino !== this.inode) throw Error('quarantine_root_changed');
      await syncDirectory(this.root);
      return;
    }
    await rm(dir, { recursive: true, force: true });
    await syncDirectory(this.root);
  }
}
