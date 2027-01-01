import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { ensureMigrated, getPool, resetDbForTests } from '../src/db.ts';
import { SocialUploadSessionStore, UploadFinalizationError } from '../src/socialUploadSessionStore.ts';
import type { UploadQuarantine } from '../src/socialUploadSessionStore.ts';
import { SocialUploadJobQueue, processOneSocialUploadJob, UPLOAD_JOB_LEASE_MS } from '../src/socialUploadJobQueue.ts';
import { SocialPostStore } from '../src/socialPostStore.ts';
import { UploadProtocolError } from '../src/socialUploadProtocol.ts';
import type { SocialMediaService } from '../src/socialMediaService.ts';

describe('durable Social processing queue', { skip: !process.env.DATABASE_URL }, () => {
  const owner = 'rider_uploadjob_owner', other = 'rider_uploadjob_other', session = randomUUID();
  const data = new Map<string, Buffer>();
  const quarantine: UploadQuarantine = {
    async write(id, receipt, bytes) { data.set(id + ':' + receipt.offset, Buffer.from(bytes)); },
    async read(id, receipt) { return data.get(id + ':' + receipt.offset)!; },
    async purge(id) { for (const key of data.keys()) if (key.startsWith(id + ':')) data.delete(key); },
  };
  const sessions = new SocialUploadSessionStore(quarantine), queue = new SocialUploadJobQueue();
  const source = Buffer.from([255,216,255,1]);
  const complete = async (now = Date.now()) => {
    const item = await sessions.start(owner, 'image/jpeg', source.length, now);
    await sessions.append(item.id, owner, 0, source, now);
    return item.id;
  };
  const clear = async () => {
    await getPool().query('DELETE FROM social_upload_sessions');
    await getPool().query('DELETE FROM social_media WHERE owner_id = ANY($1::text[])', [[owner, other]]);
    data.clear();
  };
  before(async () => {
    await ensureMigrated();
    for (const id of [owner, other]) await getPool().query(
      "INSERT INTO users(id,username,password_hash,email_verified_at) VALUES($1,$1,'test',now()) ON CONFLICT(id) DO UPDATE SET email_verified_at=now(), suspended_at=NULL", [id]);
  });
  beforeEach(clear);
  after(async () => {
    await clear();
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[owner, other]]);
    await resetDbForTests();
  });

  it('enqueues only complete owned uploads, preserves the initiating session and fences concurrent claims', async () => {
    const now = 10_000;
    const partial = await sessions.start(owner, 'image/jpeg', source.length, now);
    await assert.rejects(queue.enqueue(partial.id, owner, session, now), (e: unknown) => e instanceof UploadProtocolError && e.code === 'incomplete');
    await assert.rejects(queue.enqueue(partial.id, other, session, now), /not_found/);
    await assert.rejects(queue.enqueue('bad', owner, session, now), /not_found/);
    await assert.rejects(queue.status('bad', owner, now), /not_found/);
    await assert.rejects(queue.claim(NaN), RangeError);
    const id = await complete(now);
    await assert.rejects(queue.status(id, owner, now), /not_found/);
    assert.deepEqual(await queue.enqueue(id, owner, session, now), { state: 'queued' });
    assert.deepEqual(await queue.enqueue(id, owner, randomUUID(), now), { state: 'queued' });
    await assert.rejects(queue.status(id, other, now), /not_found/);
    const claims = await Promise.all([queue.claim(now), new SocialUploadJobQueue().claim(now)]);
    const first = claims.find(Boolean);
    assert.ok(first);
    assert.equal(claims.filter(Boolean).length, 1);
    assert.equal(first.sessionId, session);
    assert.deepEqual(await queue.status(id, owner, now), { state: 'processing' });
    await queue.assertLease(first, now);
    assert.equal(await queue.claim(now), null);
    const later = now + UPLOAD_JOB_LEASE_MS;
    const replacement = await queue.claim(later);
    assert.ok(replacement);
    assert.equal(replacement.attempts, 2);
    await assert.rejects(queue.assertLease(first, later), UploadFinalizationError);
    assert.equal(await queue.settle(first, 'invalid_media', later), false);
    assert.equal(await queue.settle(replacement, null, later), true);
    assert.equal(await queue.claim(later), null);
    const third = await queue.claim(later + 60_000);
    assert.ok(third);
    assert.equal(third.attempts, 3);
    assert.equal(await queue.settle(third, null, later + 60_000), true);
    assert.deepEqual(await queue.status(id, owner, later + 60_000), { state: 'failed', error: 'processing_failed' });
    assert.equal(await queue.claim(later + 180_000), null);
  });

  it('processes through the existing scanner, returns the same result after restart and never exposes object keys', async () => {
    let writes = 0, checked = 0, reject = false;
    const media: SocialMediaService = {
      urlSecret: Buffer.alloc(32),
      storage: {
        async putProcessed() { writes++; },
        async getProcessed() { throw Error('unused'); },
        async deleteProcessed() {},
      },
      async processImage(bytes) { assert.deepEqual(bytes, source); return { bytes: Buffer.from('processed'), width: 10, height: 20 }; },
      async processVideo() { throw Error('unused'); },
      async scan() { return reject ? 'rejected' : 'allowed'; },
    };
    const posts = new SocialPostStore();
    const auth = async (actor: string, sessionId: string) => {
      assert.equal(actor, owner); assert.equal(sessionId, session); checked++;
    };
    assert.equal(await processOneSocialUploadJob(queue, sessions, posts, media, auth), false);
    const id = await complete();
    await queue.enqueue(id, owner, session);
    assert.equal(await processOneSocialUploadJob(queue, sessions, posts, media, auth), true);
    const result = await new SocialUploadJobQueue().status(id, owner);
    assert.equal(result.state, 'completed');
    assert.equal(writes, 1);
    assert.ok(checked >= 3);
    assert.deepEqual(await queue.enqueue(id, owner, randomUUID()), result);
    assert.equal(await processOneSocialUploadJob(queue, sessions, posts, media, auth), false);
    if (result.state !== 'completed') throw Error('expected completion');
    assert.deepEqual(Object.keys(result.media).sort(), ['durationMs','height','id','kind','width']);
    await getPool().query('DELETE FROM social_media WHERE id=$1', [result.media.id]);
    assert.deepEqual(await queue.status(id, owner), { state: 'failed', error: 'result_gone' });
    const rejected = await complete();
    await queue.enqueue(rejected, owner, session);
    reject = true;
    assert.equal(await processOneSocialUploadJob(queue, sessions, posts, media, auth), true);
    assert.deepEqual(await queue.status(rejected, owner), { state: 'failed', error: 'media_rejected' });
    assert.equal(writes, 1);
    assert.equal(await queue.claim(), null);
  });

  it('marks corrupted upload bytes invalid without publishing or processing them', async () => {
    const id = await complete();
    await queue.enqueue(id, owner, session);
    data.set(id + ':0', Buffer.from([255,216,255,2]));
    const never = async (): Promise<never> => { throw Error('corrupt bytes must not reach media processing'); };
    const media: SocialMediaService = {
      urlSecret: Buffer.alloc(32),
      storage: { putProcessed: never, getProcessed: never, deleteProcessed: never },
      processImage: never, processVideo: never, scan: never,
    };
    assert.equal(await processOneSocialUploadJob(queue, sessions, new SocialPostStore(), media, async () => {}), true);
    assert.deepEqual(await queue.status(id, owner), { state: 'failed', error: 'invalid_media' });
    assert.equal(await queue.claim(), null);
  });

  it('does not claim cancelled, expired or account-deleted jobs', async () => {
    const now = 1000;
    const id = await complete(now);
    await queue.enqueue(id, owner, session, now);
    await sessions.cancel(id, owner);
    assert.equal(await queue.claim(now), null);
    await assert.rejects(queue.status(id, owner, now), /not_found/);
    const active = await complete(now);
    await queue.enqueue(active, owner, session, now);
    assert.equal(await queue.claim(now + 6 * 60 * 60_000), null);
    await sessions.sweep(now + 6 * 60 * 60_000);
    assert.equal((await getPool().query('SELECT upload_id FROM social_upload_jobs')).rowCount, 0);
  });
});
