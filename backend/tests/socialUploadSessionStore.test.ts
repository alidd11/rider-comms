import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { SocialUploadSessionStore, UploadCapacityError, UPLOAD_QUOTA } from '../src/socialUploadSessionStore.ts';
import type { UploadQuarantine } from '../src/socialUploadSessionStore.ts';
import { SOCIAL_UPLOAD_CHUNK_BYTES as CHUNK, SOCIAL_UPLOAD_TTL_MS, UploadProtocolError } from '../src/socialUploadProtocol.ts';
import { readFile } from 'node:fs/promises';

const hasDatabase = Boolean(process.env.DATABASE_URL);
const owner = 'upload_session_a', other = 'upload_session_b', now = 10_000;
const code = (expected: string) => (err: unknown) => err instanceof UploadProtocolError && err.code === expected;

describe('durable Social upload manifests', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  const data = new Map<string, Buffer>();
  let failWrite = false, failPurge = false, writes = 0;
  const quarantine: UploadQuarantine = {
    async write(id, receipt, bytes) {
      writes++;
      data.set(id + ':' + receipt.offset, Buffer.from(bytes));
      if (failWrite) throw Error('write failed after bytes stored');
    },
    async read(id, receipt) {
      const bytes = data.get(id + ':' + receipt.offset);
      if (!bytes) throw Error('missing quarantine chunk');
      return bytes;
    },
    async purge(id) {
      if (failPurge) throw Error('purge failed');
      for (const key of data.keys()) if (key.startsWith(id + ':')) data.delete(key);
    },
  };
  const store = new SocialUploadSessionStore(quarantine);
  const seed = async () => {
    for (const id of [owner, other]) await getPool().query(
      'INSERT INTO users (id, username, password_hash) VALUES ($1, $1, $2) ON CONFLICT (id) DO NOTHING', [id, 'test-only']);
  };
  before(async () => { await ensureMigrated(); });
  beforeEach(async () => {
    await getPool().query('DELETE FROM social_upload_sessions');
    await seed();
    data.clear(); failWrite = false; failPurge = false; writes = 0;
  });
  after(async () => {
    await getPool().query('DELETE FROM social_upload_sessions');
    await getPool().query("DELETE FROM users WHERE id = ANY($1::text[]) OR id LIKE 'upload_session_quota_%'", [[owner, other]]);
    await resetDbForTests();
  });

  it('retains acknowledged offsets across store instances, rejects cross-account access, and verifies assembled bytes', async () => {
    const start = await store.start(owner, 'video/mp4', CHUNK + 1, now);
    const first = Buffer.alloc(CHUNK, 4), last = Buffer.from([7]);
    await assert.rejects(store.status(start.id, other, now), code('not_found'));
    await assert.rejects(store.status('bad', owner, now), code('not_found'));
    await assert.rejects(store.append('bad', owner, 0, first, now), code('not_found'));
    await assert.rejects(store.append(start.id, other, 0, first, now), code('not_found'));
    await assert.rejects(store.stage(start.id, owner, now), code('incomplete'));
    failWrite = true;
    await assert.rejects(store.append(start.id, owner, 0, first, now), /write failed/);
    assert.equal((await store.status(start.id, owner, now)).receivedBytes, 0);
    failWrite = false;
    const restarted = new SocialUploadSessionStore(quarantine);
    const both = await Promise.all([store.append(start.id, owner, 0, first, now), restarted.append(start.id, owner, 0, first, now)]);
    assert.deepEqual(both.map(x => x.receivedBytes), [CHUNK, CHUNK]);
    assert.equal(writes, 2);
    await assert.rejects(store.append(start.id, owner, 0, Buffer.alloc(CHUNK, 3), now), code('chunk_conflict'));
    await restarted.append(start.id, owner, CHUNK, last, now);
    const result = await restarted.stage(start.id, owner, now);
    try {
      assert.equal(result.mime, 'video/mp4');
      assert.deepEqual(await readFile(result.staged.path), Buffer.concat([first, last]));
    } finally { await result.staged.cleanup(); }
    data.set(start.id + ':' + CHUNK, Buffer.from([8]));
    await assert.rejects(store.stage(start.id, owner, now), code('corrupt_chunk'));
    await assert.rejects(store.status(start.id, owner, now + SOCIAL_UPLOAD_TTL_MS), code('expired'));
  });

  it('reserves declared capacity atomically and retains it until purge succeeds', async () => {
    const attempts = await Promise.allSettled(Array.from({ length: UPLOAD_QUOTA.accountSessions + 1 },
      () => store.start(owner, 'image/jpeg', 1, now)));
    const successful = attempts.filter(x => x.status === 'fulfilled');
    assert.equal(successful.length, UPLOAD_QUOTA.accountSessions);
    assert.ok(attempts.some(x => x.status === 'rejected' && x.reason instanceof UploadCapacityError));
    const item = successful[0].value;
    await assert.rejects(store.cancel(item.id, other), code('not_found'));
    await assert.rejects(store.cancel('bad', owner), code('not_found'));
    await store.cancel(item.id, owner);
    await assert.rejects(store.status(item.id, owner, now), code('not_found'));
    failPurge = true;
    assert.deepEqual(await store.sweep(now), { purged: 0, deferred: 1 });
    await assert.rejects(store.start(owner, 'image/jpeg', 1, now), UploadCapacityError);
    failPurge = false;
    assert.deepEqual(await store.sweep(now), { purged: 1, deferred: 0 });
    await store.start(owner, 'image/jpeg', 1, now);
    assert.deepEqual(await store.sweep(now + SOCIAL_UPLOAD_TTL_MS), { purged: UPLOAD_QUOTA.accountSessions, deferred: 0 });
    for (const [time, limit] of [[NaN, 1], [-1, 1], [now, 0], [now, 17], [now, 1.5]]) await assert.rejects(store.sweep(time, limit), RangeError);
  });

  it('enforces declared byte quotas and global session limits across accounts', async () => {
    const maxVideo = 200 * 1024 * 1024;
    await store.start(owner, 'video/mp4', maxVideo, now);
    await store.start(owner, 'video/mp4', maxVideo, now);
    await assert.rejects(store.start(owner, 'image/jpeg', 1, now), UploadCapacityError);
    await store.start(other, 'video/mp4', maxVideo, now);
    await store.start(other, 'video/mp4', maxVideo, now);
    const riders = Array.from({ length: UPLOAD_QUOTA.globalSessions }, (_, i) => 'upload_session_quota_' + i);
    for (const id of riders) await getPool().query(
      'INSERT INTO users (id, username, password_hash) VALUES ($1, $1, $2) ON CONFLICT (id) DO NOTHING', [id, 'test-only']);
    await store.start(riders[0], 'video/mp4', maxVideo, now);
    await assert.rejects(store.start(riders[1], 'video/mp4', maxVideo, now), UploadCapacityError);
    await store.sweep(now + SOCIAL_UPLOAD_TTL_MS, 16);
    await Promise.all(riders.map(id => store.start(id, 'image/jpeg', 1, now)));
    await assert.rejects(store.start(owner, 'image/jpeg', 1, now), UploadCapacityError);
    assert.deepEqual(await store.sweep(now + SOCIAL_UPLOAD_TTL_MS, 16), { purged: 16, deferred: 0 });
  });

  it('retains a cleanup tombstone after account deletion and purges the raw data', async () => {
    const item = await store.start(owner, 'image/jpeg', 1, now);
    await store.append(item.id, owner, 0, Buffer.from([7]), now);
    await getPool().query('DELETE FROM users WHERE id = $1', [owner]);
    await assert.rejects(store.status(item.id, owner, now), code('not_found'));
    assert.equal(data.size, 1);
    assert.deepEqual(await store.sweep(now), { purged: 1, deferred: 0 });
    assert.equal(data.size, 0);
    assert.equal((await getPool().query('SELECT id FROM social_upload_sessions')).rowCount, 0);
  });
});
