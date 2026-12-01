/**
 * Shared native/PWA transfer loop. Intentionally not connected to the live
 * upload API yet. The adapter must authenticate every call and reconcile
 * ambiguous finalization with the server's durable session/result.
 */
export const CHUNK_BYTES = 4 * 1024 * 1024;
export type UploadStatus = { id: string; totalBytes: number; receivedBytes: number; chunkBytes: number; expiresAt: number };
export type ChunkTransport = {
  status(id: string, signal?: AbortSignal): Promise<UploadStatus>;
  put(id: string, offset: number, chunk: Blob, signal?: AbortSignal): Promise<UploadStatus>;
};
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export class ResumableTransferError extends Error {}

function validate(status: UploadStatus, id: string, total: number, minimum: number): number {
  if (!status || status.id !== id || status.totalBytes !== total || status.chunkBytes !== CHUNK_BYTES ||
      !Number.isSafeInteger(status.expiresAt) || status.expiresAt <= Date.now() ||
      !Number.isSafeInteger(status.receivedBytes) || status.receivedBytes < minimum || status.receivedBytes > total ||
      (status.receivedBytes !== total && status.receivedBytes % CHUNK_BYTES !== 0))
    throw new ResumableTransferError('Invalid or expired upload session.');
  return status.receivedBytes;
}

/** Progress counts server-acknowledged bytes, not speculative bytes sent.
 * A failed request leaves the session available for explicit retry.
 * Reuse only with the exact same prepared file; the eventual adapter must
 * bind the saved session to a file fingerprint before invoking this loop.
 */
export async function transferChunks(transport: ChunkTransport, id: string, file: Blob,
  onProgress: (confirmedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal): Promise<void> {
  if (!ID.test(id) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 200 * 1024 * 1024)
    throw new ResumableTransferError('Invalid upload file.');
  const check = () => { if (signal?.aborted) throw new ResumableTransferError('Upload cancelled.'); };
  check();
  let offset = validate(await transport.status(id, signal), id, file.size, 0);
  check();
  onProgress(offset, file.size);
  while (offset < file.size) {
    check();
    const end = Math.min(offset + CHUNK_BYTES, file.size);
    const next = validate(await transport.put(id, offset, file.slice(offset, end), signal), id, file.size, end);
    // Never skip unconfirmed local ranges: one response must acknowledge
    // precisely this chunk, rather than a conflicting concurrent writer.
    if (next !== end) throw new ResumableTransferError('Unexpected upload offset.');
    offset = next;
    onProgress(offset, file.size);
    check();
  }
}
