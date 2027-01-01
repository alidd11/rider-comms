import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { SocialUploadSessionStore, UploadCapacityError, UPLOAD_QUOTA, FINALIZATION_LEASE_MS, UploadFinalizationError } from '../src/socialUploadSessionStore.ts';
import { SocialPostStore } from '../src/socialPostStore.ts';
import { finalizeSocialUpload } from '../src/socialUploadFinalizer.ts';
import { SocialMediaIntakeError } from '../src/socialMediaIntake.ts';
import { MediaScanUnavailableError } from '../src/socialMediaScanner.ts';
import type { SocialMediaService } from '../src/socialMediaService.ts';
import { createProcessedObjectKey } from '../src/socialPrivateObjectTransport.ts';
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
    await getPool().query('DELETE FROM social_media WHERE owner_id = ANY($1::text[])', [[owner, other]]);
    await seed();
    data.clear(); failWrite = false; failPurge = false; writes = 0;
  });
  after(async () => {
    await getPool().query('DELETE FROM social_upload_sessions');
    await getPool().query('DELETE FROM social_media WHERE owner_id = ANY($1::text[])', [[owner, other]]);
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

  it('leases finalization, rejects stale workers and atomically records one media result', async () => {
    const error = (expected: string) => (err: unknown) => err instanceof UploadFinalizationError && err.code === expected;
    const item = await store.start(owner, 'image/jpeg', 3, now);
    await assert.rejects(store.claimFinalization(item.id, owner, now), code('incomplete'));
    await store.append(item.id, owner, 0, Buffer.from([255, 216, 255]), now);
    await assert.rejects(store.claimFinalization(item.id, other, now), code('not_found'));
    const claim = await store.claimFinalization(item.id, owner, now);
    assert.equal(claim.kind, 'claimed');
    if (claim.kind !== 'claimed') throw Error('expected lease');
    await assert.rejects(store.claimFinalization(item.id, owner, now), error('busy'));
    await assert.rejects(store.append(item.id, owner, 0, Buffer.from([255, 216, 255]), now), error('busy'));
    const nextTime = now + FINALIZATION_LEASE_MS;
    const replacement = await store.claimFinalization(item.id, owner, nextTime);
    assert.equal(replacement.kind, 'claimed');
    if (replacement.kind !== 'claimed') throw Error('expected replacement lease');
    assert.equal(await store.releaseFinalization(item.id, owner, claim.token), false);
    const key = createProcessedObjectKey('jpg');
    const media = { kind: 'image' as const, objectKey: key, posterKey: null, width: 20, height: 20, durationMs: null, bytes: 12 };
    await assert.rejects(store.commitFinalization(item.id, owner, replacement.token, media, nextTime), error('not_eligible'));
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [owner]);
    await assert.rejects(store.commitFinalization(item.id, owner, claim.token, media, nextTime), error('lease_lost'));
    await assert.rejects(store.commitFinalization(item.id, owner, replacement.token, media, nextTime), error('invalid_media'));
    const postStore = new SocialPostStore();
    await postStore.reserveMediaKeys([key]);
    await assert.rejects(store.commitFinalization(item.id, owner, replacement.token, { ...media, width: 0 }, nextTime), error('invalid_media'));
    const committed = await store.commitFinalization(item.id, owner, replacement.token, media, nextTime);
    assert.deepEqual(await store.claimFinalization(item.id, owner, nextTime), { kind: 'completed', media: committed });
    await assert.rejects(store.commitFinalization(item.id, owner, replacement.token, media, nextTime), error('lease_lost'));
    assert.equal((await getPool().query('SELECT id FROM social_media WHERE owner_id = $1', [owner])).rowCount, 1);
    assert.equal((await getPool().query('SELECT id FROM social_media_delete_outbox WHERE object_key = $1', [key])).rowCount, 0);
    await assert.rejects(store.cancel(item.id, owner), error('already_finalized'));
    await assert.rejects(store.append(item.id, owner, 0, Buffer.from([255, 216, 255]), nextTime), error('already_finalized'));
    assert.deepEqual(await store.sweep(nextTime), { purged: 1, deferred: 0 });
    assert.equal(data.size, 0);
    assert.deepEqual(await store.claimFinalization(item.id, owner, nextTime), { kind: 'completed', media: committed });
    await getPool().query('DELETE FROM social_media WHERE id = $1', [committed.id]);
    await assert.rejects(store.claimFinalization(item.id, owner, nextTime), error('result_gone'));
    assert.deepEqual(await store.sweep(now + SOCIAL_UPLOAD_TTL_MS), { purged: 1, deferred: 0 });
    assert.equal((await getPool().query('SELECT id FROM social_upload_sessions')).rowCount, 0);
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [owner]);
  });

  it('requires both reserved video objects, fences expiry and refuses revoked accounts', async () => {
    const error = (expected: string) => (err: unknown) => err instanceof UploadFinalizationError && err.code === expected;
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [owner]);
    const item = await store.start(owner, 'video/mp4', 1, now);
    await store.append(item.id, owner, 0, Buffer.from([7]), now);
    await assert.rejects(store.claimFinalization(item.id, owner, NaN), RangeError);
    const claim = await store.claimFinalization(item.id, owner, now);
    if (claim.kind !== 'claimed') throw Error('expected lease');
    await assert.rejects(store.releaseFinalization(item.id, owner, 'bad'), error('lease_lost'));
    const objectKey = createProcessedObjectKey('mp4'), posterKey = createProcessedObjectKey('jpg');
    const media = { kind: 'video' as const, objectKey, posterKey, width: 720, height: 1280, durationMs: 1000, bytes: 20 };
    const postStore = new SocialPostStore();
    await postStore.reserveMediaKeys([objectKey]);
    await assert.rejects(store.commitFinalization(item.id, owner, claim.token, media, now), error('invalid_media'));
    await postStore.reserveMediaKeys([posterKey]);
    await assert.rejects(store.commitFinalization(item.id, owner, claim.token, { ...media, durationMs: 60_501 }, now), error('invalid_media'));
    await assert.rejects(store.commitFinalization(item.id, owner, claim.token, { ...media, posterKey: null }, now), error('invalid_media'));
    await assert.rejects(store.commitFinalization(item.id, owner, claim.token, media, now + FINALIZATION_LEASE_MS), error('lease_lost'));
    const fresh = await store.claimFinalization(item.id, owner, now + FINALIZATION_LEASE_MS);
    if (fresh.kind !== 'claimed') throw Error('expected fresh lease');
    await getPool().query('UPDATE users SET suspended_at = 1 WHERE id = $1', [owner]);
    await assert.rejects(store.commitFinalization(item.id, owner, fresh.token, media, now + FINALIZATION_LEASE_MS), error('not_eligible'));
    await getPool().query('UPDATE users SET suspended_at = NULL WHERE id = $1', [owner]);
    const result = await store.commitFinalization(item.id, owner, fresh.token, media, now + FINALIZATION_LEASE_MS);
    assert.equal(result.durationMs, 1000);
    assert.equal(result.kind, 'video');
    await assert.rejects(store.claimFinalization(item.id, owner, now + SOCIAL_UPLOAD_TTL_MS), code('expired'));
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [owner]);
  });

  it('blocks cleanup during an active lease and permits release or expiry', async () => {
    const item = await store.start(owner, 'image/jpeg', 1, now);
    await store.append(item.id, owner, 0, Buffer.from([7]), now);
    const claim = await store.claimFinalization(item.id, owner, now);
    if (claim.kind !== 'claimed') throw Error('expected lease');
    assert.equal(await store.releaseFinalization(item.id, owner, claim.token), true);
    const next = await store.claimFinalization(item.id, owner, now);
    if (next.kind !== 'claimed') throw Error('expected lease');
    await store.cancel(item.id, owner);
    assert.deepEqual(await store.sweep(now), { purged: 0, deferred: 0 });
    assert.deepEqual(await store.sweep(now + FINALIZATION_LEASE_MS), { purged: 1, deferred: 0 });
    assert.equal(data.size, 0);
  });

  it('defers a competing cleanup while another worker holds the session row', async () => {
    const item = await store.start(owner, 'image/jpeg', 1, now);
    await store.append(item.id, owner, 0, Buffer.from([7]), now);
    await store.cancel(item.id, owner);
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>(resolve => { enter = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    let purges = 0;
    const worker = new SocialUploadSessionStore({
      ...quarantine,
      async purge(id) {
        purges++;
        enter();
        await gate;
        await quarantine.purge(id);
      },
    });
    const first = worker.sweep(now);
    try {
      await entered;
      assert.deepEqual(await store.sweep(now), { purged: 0, deferred: 1 });
      assert.equal(data.size, 1);
    } finally {
      release();
      assert.deepEqual(await first, { purged: 1, deferred: 0 });
    }
    assert.equal(purges, 1);
    assert.equal(data.size, 0);
    assert.deepEqual(await store.sweep(now), { purged: 0, deferred: 0 });
  });

  it('finalizes through the shared signature, re-encoding and scanning pipeline with safe retries', async () => {
    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [owner]);
    const source = Buffer.from([255, 216, 255, 1]);
    const processed = Buffer.from('sanitized image');
    const stored: Array<{ key: string; bytes: Buffer; mime: string }> = [];
    let scans = 0, decodes = 0, checks = 0, reject = true, revoked = false, failStorage = false;
    const service: SocialMediaService = {
      urlSecret: Buffer.alloc(32),
      storage: {
        async putProcessed(key, bytes, mime) {
          if (failStorage) throw Error('social_media_storage_unavailable');
          stored.push({ key, bytes: Buffer.from(bytes), mime });
        },
        async getProcessed() { throw Error('not used'); },
        async deleteProcessed() {},
      },
      async processImage(bytes) {
        assert.deepEqual(bytes, source);
        decodes++;
        return { bytes: processed, width: 12, height: 24 };
      },
      async processVideo() { throw Error('not used'); },
      async scan(images) {
        scans++;
        assert.deepEqual(images, [processed]);
        return reject ? 'rejected' : 'allowed';
      },
    };
    const posts = new SocialPostStore();
    const authorize = async () => {
      checks++;
      if (revoked) throw Error('permission revoked');
    };
    const invalid = await store.start(owner, 'image/jpeg', 1);
    await store.append(invalid.id, owner, 0, Buffer.from([7]));
    await assert.rejects(finalizeSocialUpload(store, posts, service, owner, invalid.id, authorize),
      (err: unknown) => err instanceof SocialMediaIntakeError && err.code === 'invalid_media_type');
    assert.equal(decodes, 0);
    const item = await store.start(owner, 'image/jpeg', source.length);
    await store.append(item.id, owner, 0, source);
    const run = () => finalizeSocialUpload(store, posts, service, owner, item.id, authorize);
    await assert.rejects(finalizeSocialUpload(store, posts, { ...service, scan: undefined }, owner, item.id, authorize), MediaScanUnavailableError);
    await assert.rejects(run(), (err: unknown) => err instanceof SocialMediaIntakeError && err.code === 'media_rejected');
    assert.equal(stored.length, 0);
    reject = false;
    const originalScan = service.scan!;
    service.scan = async images => { const result = await originalScan(images); revoked = true; return result; };
    await assert.rejects(run(), /permission revoked/);
    assert.equal(stored.length, 0);
    revoked = false;
    service.scan = originalScan;
    failStorage = true;
    await assert.rejects(run(), /social_media_storage_unavailable/);
    failStorage = false;
    const result = await run();
    assert.equal(result.kind, 'image');
    assert.equal(result.width, 12);
    assert.equal(stored.length, 1);
    assert.deepEqual(stored[0].bytes, processed);
    assert.equal(stored[0].mime, 'image/jpeg');
    assert.deepEqual(await run(), result);
    assert.equal(decodes, 4);
    assert.equal(scans, 4);
    assert.ok(checks >= 10);
    assert.equal((await getPool().query('SELECT id FROM social_media WHERE owner_id = $1', [owner])).rowCount, 1);
    await getPool().query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [owner]);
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
