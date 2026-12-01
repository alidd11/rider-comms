import test from 'node:test';
import assert from 'node:assert/strict';
import { CHUNK_BYTES as CHUNK, transferChunks } from '../src/resumableUpload.ts';
const id = '12345678-1234-4234-8234-123456789abc';
const file = new Blob([new Uint8Array(CHUNK * 2 + 5)]);
const status = (receivedBytes: number, extra = {}) => ({ id, totalBytes: file.size, receivedBytes, chunkBytes: CHUNK, expiresAt: Date.now() + 60000, ...extra });

test('resumes from acknowledged byte offset after a lost response and reports real confirmed progress', async () => {
  let offset = 0;
  let fail = true;
  const calls: number[] = [];
  const progress: number[] = [];
  const transport = {
    status: async () => status(offset),
    put: async (_id: string, start: number, chunk: Blob) => {
      calls.push(start);
      assert.equal(start, offset);
      offset += chunk.size;
      if (fail) { fail = false; throw Error('lost response'); }
      return status(offset);
    },
  };
  await assert.rejects(transferChunks(transport, id, file, bytes => progress.push(bytes)), /lost response/);
  await transferChunks(transport, id, file, bytes => progress.push(bytes));
  assert.deepEqual(calls, [0, CHUNK, CHUNK * 2]);
  assert.deepEqual(progress, [0, CHUNK, CHUNK * 2, file.size]);
});

test('cancellation stops additional chunks and rejects invalid offsets or session identity', async () => {
  const abort = new AbortController();
  let writes = 0;
  const transport = { status: async () => status(0), put: async () => { writes++; abort.abort(); return status(CHUNK); } };
  await assert.rejects(transferChunks(transport, id, file, () => {}, abort.signal), /cancelled/);
  assert.equal(writes, 1);
  await assert.rejects(transferChunks(transport, id, file, () => {}, abort.signal), /cancelled/);
  assert.equal(writes, 1);
  for (const bad of [status(1), status(-1), status(file.size + 1), status(0, { id: 'other' }),
    status(0, { expiresAt: 0 }), status(0, { chunkBytes: 1 }), status(0, { totalBytes: 2 })])
    await assert.rejects(transferChunks({ ...transport, status: async () => bad }, id, file, () => {}), /Invalid or expired/);
  await assert.rejects(transferChunks({ ...transport, put: async () => status(0) }, id, file, () => {}), /Invalid or expired/);
  await assert.rejects(transferChunks({ ...transport, put: async () => status(CHUNK * 2) }, id, file, () => {}), /Unexpected upload offset/);
  await assert.rejects(transferChunks(transport, '../invalid', file, () => {}), /Invalid upload file/);
  await assert.rejects(transferChunks(transport, id, new Blob(), () => {}), /Invalid upload file/);
});
