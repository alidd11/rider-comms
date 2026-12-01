import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptChunk, beginUpload, SOCIAL_UPLOAD_CHUNK_BYTES as CHUNK, SOCIAL_UPLOAD_TTL_MS,
  UploadProtocolError, uploadStatus, verifiedUploadBytes } from '../src/socialUploadProtocol.ts';
import { stageUpload } from '../src/socialMediaProcessor.ts';
import { readFile } from 'node:fs/promises';
const owner = 'rider_owner';
const now = 1000;
const code = (expected: string) => (error: unknown) => error instanceof UploadProtocolError && error.code === expected;

test('validates the original media policy and returns only owner-scoped public status', () => {
  for (const [actor, mime, size, time] of [
    [owner, 'text/html', 3, now], [owner, 'video/mp4', 0, now],
    [owner, 'video/mp4', 201 * 1024 * 1024, now], ['', 'video/mp4', 3, now],
    [owner, 'video/mp4', 3, NaN], [owner, 'video/mp4', 3, -1],
    [owner, 'video/mp4', 3, Number.MAX_SAFE_INTEGER],
  ] as const) assert.throws(() => beginUpload(actor, mime, size, time), code('invalid_intent'));
  const session = beginUpload(owner, 'video/mp4', 3, now);
  assert.deepEqual(uploadStatus(session, owner, now), { id: session.id, totalBytes: 3, receivedBytes: 0,
    chunkBytes: CHUNK, expiresAt: now + SOCIAL_UPLOAD_TTL_MS });
  assert.throws(() => uploadStatus(session, 'other', now), code('not_found'));
  assert.throws(() => uploadStatus(session, owner, session.expiresAt), code('expired'));
  assert.throws(() => uploadStatus(session, owner, NaN), code('expired'));
  assert.throws(() => uploadStatus(session, owner, -1), code('expired'));
});

test('accepts sequential bounded chunks and exact retries, never overwriting committed data', () => {
  const initial = beginUpload(owner, 'video/mp4', CHUNK + 2, now);
  const first = Buffer.alloc(CHUNK, 5);
  const last = Buffer.from([6, 7]);
  for (const offset of [-1, 1, NaN, 1.5, CHUNK * 2])
    assert.throws(() => acceptChunk(initial, owner, offset, last, now), code('invalid_chunk'));
  assert.throws(() => acceptChunk(initial, owner, 0, last, now), code('invalid_chunk'));
  assert.throws(() => acceptChunk(initial, owner, CHUNK, last, now), code('offset_conflict'));
  assert.throws(() => acceptChunk(initial, 'other', 0, first, now), code('not_found'));
  const accepted = acceptChunk(initial, owner, 0, first, now);
  assert.equal(accepted.replay, false);
  assert.equal(initial.receivedBytes, 0);
  assert.equal(accepted.session.receivedBytes, CHUNK);
  const replay = acceptChunk(accepted.session, owner, 0, first, now);
  assert.equal(replay.replay, true);
  assert.equal(replay.session, accepted.session);
  assert.deepEqual(replay.receipt, accepted.receipt);
  assert.throws(() => acceptChunk(accepted.session, owner, 0, Buffer.alloc(CHUNK, 9), now), code('chunk_conflict'));
  assert.throws(() => acceptChunk({ ...accepted.session, receipts: [] }, owner, 0, first, now), code('chunk_conflict'));
  assert.throws(() => acceptChunk({ ...accepted.session, receipts: [{ ...accepted.receipt, offset: 1 }] }, owner, 0, first, now), code('chunk_conflict'));
  assert.throws(() => acceptChunk({ ...accepted.session, receipts: [{ ...accepted.receipt, bytes: 1 }] }, owner, 0, first, now), code('chunk_conflict'));
  const final = acceptChunk(accepted.session, owner, CHUNK, last, now);
  assert.equal(final.session.receivedBytes, CHUNK + 2);
  assert.equal(acceptChunk(final.session, owner, CHUNK, last, now).replay, true);
});

test('verifies every stored byte while reassembling through the private staging pipeline', async () => {
  const initial = beginUpload(owner, 'video/mp4', CHUNK + 2, now);
  const first = Buffer.alloc(CHUNK, 5);
  const last = Buffer.from([6, 7]);
  const session = acceptChunk(acceptChunk(initial, owner, 0, first, now).session, owner, CHUNK, last, now).session;
  const reader = async (receipt: { offset: number }) => receipt.offset ? last : first;
  const staged = await stageUpload(verifiedUploadBytes(session, owner, reader, now), session.totalBytes);
  try { assert.deepEqual(await readFile(staged.path), Buffer.concat([first, last])); }
  finally { await staged.cleanup(); }
  const assemble = (candidate = session, actor = owner, read = reader) =>
    stageUpload(verifiedUploadBytes(candidate, actor, read, now), session.totalBytes);
  await assert.rejects(assemble(initial), code('incomplete'));
  await assert.rejects(assemble({ ...session, receipts: [] }), code('incomplete'));
  await assert.rejects(assemble(session, 'other'), code('not_found'));
  await assert.rejects(assemble(session, owner, async () => Buffer.alloc(1)), code('corrupt_chunk'));
  await assert.rejects(assemble(session, owner, async () => Buffer.alloc(CHUNK)), code('corrupt_chunk'));
  for (const changed of [{ offset: 1 }, { bytes: 1 }, { sha256: 'invalid' }]) {
    await assert.rejects(assemble({ ...session, receipts: [{ ...session.receipts[0], ...changed }, session.receipts[1]] }), code('corrupt_chunk'));
  }
  await assert.rejects(assemble(session, owner, async () => { throw Error('storage unavailable'); }), /storage unavailable/);
});
