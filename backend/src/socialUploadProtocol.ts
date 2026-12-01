import { createHash, randomUUID } from 'node:crypto';
import { validateSocialMediaIntent } from './socialMediaPolicy.ts';
import type { SocialMediaMime } from './socialMediaPolicy.ts';

/**
 * Resumable intake contract. This module has no HTTP routes or storage side
 * effects. The eventual repository must atomically commit receipts with
 * durable quarantine writes, under an owner-bound session lock.
 */
export const SOCIAL_UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024;
export const SOCIAL_UPLOAD_TTL_MS = 6 * 60 * 60_000;
export type ChunkReceipt = Readonly<{ offset: number; bytes: number; sha256: string }>;
export type UploadSession = Readonly<{
  id: string;
  ownerId: string;
  mime: SocialMediaMime;
  totalBytes: number;
  expiresAt: number;
  receivedBytes: number;
  receipts: readonly ChunkReceipt[];
}>;
export type UploadProtocolErrorCode = 'invalid_intent' | 'not_found' | 'expired' |
  'invalid_chunk' | 'offset_conflict' | 'chunk_conflict' | 'incomplete' | 'corrupt_chunk';
export class UploadProtocolError extends Error {
  readonly code: UploadProtocolErrorCode;
  constructor(code: UploadProtocolErrorCode) { super(code); this.code = code; }
}

export function beginUpload(ownerId: string, mime: unknown, total: unknown, now = Date.now()): UploadSession {
  const intent = validateSocialMediaIntent(mime, total);
  if (!intent.ok || !ownerId || !Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER - SOCIAL_UPLOAD_TTL_MS)
    throw new UploadProtocolError('invalid_intent');
  return { id: randomUUID(), ownerId, mime: intent.mime, totalBytes: intent.bytes,
    expiresAt: now + SOCIAL_UPLOAD_TTL_MS, receivedBytes: 0, receipts: [] };
}

/** Only authenticated owner identity is accepted; never use a client body rider ID. */
export function requireUploadOwner(session: UploadSession, actorId: string, now = Date.now()): void {
  if (session.ownerId !== actorId) throw new UploadProtocolError('not_found');
  if (!Number.isSafeInteger(now) || now < 0 || now >= session.expiresAt) throw new UploadProtocolError('expired');
}

export function uploadStatus(session: UploadSession, actorId: string, now = Date.now()) {
  requireUploadOwner(session, actorId, now);
  return { id: session.id, totalBytes: session.totalBytes, receivedBytes: session.receivedBytes,
    chunkBytes: SOCIAL_UPLOAD_CHUNK_BYTES, expiresAt: session.expiresAt };
}

export function chunkDigest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Inspect one bounded, server-read chunk. An exact replay is acknowledged
 * without another write. A different replay never replaces accepted bytes.
 * Only a storage adapter holding the session lock may commit the returned
 * next state, AFTER the bytes have been durably written and verified.
 */
export function acceptChunk(session: UploadSession, actorId: string, offset: number,
  bytes: Uint8Array, now = Date.now()): { session: UploadSession; replay: boolean; receipt: ChunkReceipt } {
  requireUploadOwner(session, actorId, now);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= session.totalBytes ||
      offset % SOCIAL_UPLOAD_CHUNK_BYTES !== 0 ||
      bytes.byteLength !== Math.min(SOCIAL_UPLOAD_CHUNK_BYTES, session.totalBytes - offset))
    throw new UploadProtocolError('invalid_chunk');
  if (offset > session.receivedBytes) throw new UploadProtocolError('offset_conflict');
  const receipt = { offset, bytes: bytes.byteLength, sha256: chunkDigest(bytes) };
  if (offset < session.receivedBytes) {
    const prior = session.receipts[offset / SOCIAL_UPLOAD_CHUNK_BYTES];
    if (!prior || prior.offset !== offset || prior.bytes !== receipt.bytes || prior.sha256 !== receipt.sha256)
      throw new UploadProtocolError('chunk_conflict');
    return { session, replay: true, receipt: prior };
  }
  return { session: { ...session, receivedBytes: offset + bytes.byteLength, receipts: [...session.receipts, receipt] },
    replay: false, receipt };
}

/**
 * Reassemble in order, one chunk in memory at a time; a failed read, hash
 * mismatch, malformed manifest or incomplete upload fails closed. The caller
 * must stage the entire result privately before signature checks, scanning,
 * transcoding and processed-object publication. This does not authorize any
 * media to be served or published.
 */
export async function* verifiedUploadBytes(session: UploadSession, actorId: string,
  read: (receipt: ChunkReceipt) => Promise<Uint8Array>, now = Date.now()): AsyncGenerator<Buffer> {
  requireUploadOwner(session, actorId, now);
  if (session.receivedBytes !== session.totalBytes ||
      session.receipts.length !== Math.ceil(session.totalBytes / SOCIAL_UPLOAD_CHUNK_BYTES))
    throw new UploadProtocolError('incomplete');
  let offset = 0;
  for (const receipt of session.receipts) {
    const expected = Math.min(SOCIAL_UPLOAD_CHUNK_BYTES, session.totalBytes - offset);
    if (receipt.offset !== offset || receipt.bytes !== expected || !/^[a-f0-9]{64}$/.test(receipt.sha256))
      throw new UploadProtocolError('corrupt_chunk');
    const bytes = await read(receipt);
    if (bytes.byteLength !== expected || chunkDigest(bytes) !== receipt.sha256)
      throw new UploadProtocolError('corrupt_chunk');
    offset += expected;
    yield Buffer.from(bytes);
  }
}
