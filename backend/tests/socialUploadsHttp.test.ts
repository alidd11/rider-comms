import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ensureMigrated, getPool } from '../src/db.ts';
import { TERMS_VERSION } from '../src/authStore.ts';
import { SocialUploadJobQueue, processOneSocialUploadJob, queuedUploadAuthorization } from '../src/socialUploadJobQueue.ts';
import { SocialPostStore } from '../src/socialPostStore.ts';
import { SocialUploadSessionStore } from '../src/socialUploadSessionStore.ts';
import type { UploadQuarantine } from '../src/socialUploadSessionStore.ts';
import type { SocialMediaService } from '../src/socialMediaService.ts';
import { authenticatedFetch, postJson, startTestServer, clearSharedTestState } from './httpTestUtils.ts';

describe('isolated resumable Social HTTP API', { skip: !process.env.DATABASE_URL }, () => {
  const owner = 'rider_resume_owner', other = 'rider_resume_other', unverified = 'rider_resume_unverified';
  const base = '/social/upload-sessions';
  const data = new Map<string, Buffer>();
  let storageUnavailable = false;
  const quarantine: UploadQuarantine = {
    async write(id, receipt, bytes) {
      if (storageUnavailable) throw Error('fixture storage unavailable');
      data.set(id + ':' + receipt.offset, Buffer.from(bytes));
    },
    async read(id, receipt) { return data.get(id + ':' + receipt.offset)!; },
    async purge(id) { for (const key of data.keys()) if (key.startsWith(id + ':')) data.delete(key); },
  };
  const sessions = new SocialUploadSessionStore(quarantine);
  const puts: string[] = [];
  const queue = new SocialUploadJobQueue(), posts = new SocialPostStore();
  const media: SocialMediaService = {
    urlSecret: Buffer.alloc(32),
    storage: {
      async putProcessed(key) { puts.push(key); },
      async getProcessed() { throw Error('unused'); },
      async deleteProcessed() {},
    },
    async processImage() { return { bytes: Buffer.from('processed'), width: 10, height: 20 }; },
    async processVideo() { throw Error('unused'); },
    async scan() { return 'allowed'; },
  };
  const ctx = startTestServer({ socialOpenBetaEnabled: true, socialPostingEnabled: true, socialMedia: media, socialUploadSessions: sessions });
  const disabled = startTestServer({ socialOpenBetaEnabled: true, socialPostingEnabled: true, socialMedia: media });
  const paused = startTestServer({ socialOpenBetaEnabled: true, socialPostingEnabled: false, socialMedia: media, socialUploadSessions: sessions });
  const denied = startTestServer({ socialOpenBetaEnabled: false, socialPilotRiderIds: [], socialMedia: media, socialUploadSessions: sessions });
  const start = async (bytes: number) => {
    const response = await postJson(ctx, owner, base, { mime: 'image/jpeg', totalBytes: bytes });
    assert.equal(response.status, 201);
    return response.json() as Promise<{ id: string; receivedBytes: number }>;
  };
  const put = (id: string, bytes: Buffer, offset = '0', actor = owner, contentType = 'application/octet-stream') =>
    authenticatedFetch(ctx, actor, base + '/' + id + '/chunk?offset=' + offset, {
      method: 'PUT', body: bytes as unknown as BodyInit, headers: { 'Content-Type': contentType },
    });
  before(async () => {
    await Promise.all([ctx.ready, disabled.ready, paused.ready, denied.ready]);
    await ensureMigrated();
    await clearSharedTestState();
    await getPool().query('DELETE FROM social_upload_sessions');
    for (const id of [owner, other, unverified]) {
      await getPool().query(
        `INSERT INTO users (id, username, password_hash, email_verified_at, terms_version)
         VALUES ($1,$1,'test',CASE WHEN $1 = $2 THEN NULL ELSE now() END,$3)
         ON CONFLICT (id) DO UPDATE SET email_verified_at = EXCLUDED.email_verified_at,
           terms_version = EXCLUDED.terms_version, suspended_at = NULL`, [id, unverified, TERMS_VERSION]);
    }
  });
  after(async () => {
    await getPool().query('DELETE FROM social_upload_sessions');
    await getPool().query('DELETE FROM social_media WHERE owner_id = ANY($1::text[])', [[owner, other, unverified]]);
    await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[owner, other, unverified]]);
    await Promise.all([ctx.close(), disabled.close(), paused.close(), denied.close()]);
  });

  it('fails closed without injection, entitlement or eligible authentication', async () => {
    const body = { mime: 'image/jpeg', totalBytes: 4 };
    assert.equal((await postJson(disabled, owner, base, body)).status, 404);
    assert.equal((await postJson(denied, owner, base, body)).status, 403);
    assert.equal((await postJson(paused, owner, base, body)).status, 503);
    assert.equal((await postJson(ctx, unverified, base, body)).status, 403);
    assert.equal((await fetch(ctx.baseUrl() + base, { method: 'POST' })).status, 401);
    assert.equal((await postJson(ctx, owner, base, { mime: 'text/html', totalBytes: 4 })).status, 415);
    assert.equal((await postJson(ctx, owner, base, { mime: 'image/jpeg', totalBytes: 0 })).status, 413);
  });

  it('validates chunks, enforces ownership, recovers exact replay and returns the same media on retry', async () => {
    const { id, receivedBytes } = await start(4);
    assert.equal(receivedBytes, 0);
    const path = base + '/' + id;
    const bytes = Buffer.from([255,216,255,1]);
    assert.equal((await authenticatedFetch(ctx, other, path)).status, 404);
    assert.equal((await authenticatedFetch(ctx, owner, base + '/invalid')).status, 404);
    assert.equal((await postJson(ctx, owner, path + '/complete', {})).status, 409);
    assert.equal((await put(id, bytes, '1')).status, 400);
    assert.equal((await put(id, bytes, '0', owner, 'application/json')).status, 400);
    assert.equal((await put(id, Buffer.from([1]))).status, 409);
    assert.equal((await put(id, bytes, '0', other)).status, 404);
    const first = await put(id, bytes);
    assert.equal(first.status, 200);
    assert.equal((await first.json() as { receivedBytes: number }).receivedBytes, 4);
    assert.equal((await put(id, bytes)).status, 200);
    assert.equal((await put(id, Buffer.from([255,216,255,2]))).status, 409);
    assert.equal((await authenticatedFetch(ctx, owner, path)).status, 200);
    assert.equal((await authenticatedFetch(ctx, owner, path + '/complete')).status, 404);
    const queued = await postJson(ctx, owner, path + '/complete', {});
    assert.equal(queued.status, 202);
    assert.deepEqual(await queued.json(), { state: 'queued' });
    const duplicate = await postJson(ctx, owner, path + '/complete', {});
    assert.equal(duplicate.status, 202);
    assert.deepEqual(await duplicate.json(), { state: 'queued' });
    assert.equal(puts.length, 0, 'the HTTP request must not process media');
    assert.equal((await authenticatedFetch(ctx, other, path + '/complete')).status, 404);
    assert.deepEqual(await (await authenticatedFetch(paused, owner, path + '/complete')).json(), { state: 'queued' });
    const auth = queuedUploadAuthorization(ctx.authStore, () => true, () => true);
    assert.equal(await processOneSocialUploadJob(queue, sessions, posts, media, auth), true);
    const completed = await authenticatedFetch(ctx, owner, path + '/complete');
    assert.equal(completed.status, 200);
    const result = await completed.json() as { state: string; media: { id: string } };
    assert.equal(result.state, 'completed');
    assert.ok(result.media.id);
    assert.deepEqual(await (await postJson(ctx, owner, path + '/complete', {})).json(), result);
    assert.equal(puts.length, 1);
    assert.equal((await authenticatedFetch(ctx, owner, path, { method: 'DELETE' })).status, 409);
    assert.equal((await postJson(ctx, other, path + '/complete', {})).status, 404);
  });

  it('does not process an initiating session that has signed out, even after a new login', async () => {
    const { id } = await start(4);
    const path = base + '/' + id;
    assert.equal((await put(id, Buffer.from([255,216,255,1]))).status, 200);
    const { token } = ctx.authStore.createTestSession(owner);
    const queued = await fetch(ctx.baseUrl() + path + '/complete', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
    assert.equal(queued.status, 202);
    await ctx.authStore.revokeToken(token);
    const auth = queuedUploadAuthorization(ctx.authStore, () => true, () => true);
    assert.equal(await processOneSocialUploadJob(queue, sessions, posts, media, auth), true);
    assert.deepEqual(await (await authenticatedFetch(ctx, owner, path + '/complete')).json(), { state: 'failed', error: 'not_eligible' });
    assert.equal(puts.length, 1);
    assert.equal((await authenticatedFetch(ctx, owner, path, { method: 'DELETE' })).status, 204);
  });

  it('leaves upload progress unchanged and permits a retry after a transient storage failure', async () => {
    const { id } = await start(4);
    const path = base + '/' + id;
    const bytes = Buffer.from([255,216,255,1]);
    storageUnavailable = true;
    try {
      const response = await put(id, bytes);
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 'internal_error' });
      const stillPending = await authenticatedFetch(ctx, owner, path);
      assert.equal(stillPending.status, 200);
      assert.equal((await stillPending.json() as { receivedBytes: number }).receivedBytes, 0);
    } finally {
      storageUnavailable = false;
    }
    const recovered = await put(id, bytes);
    assert.equal(recovered.status, 200);
    assert.equal((await recovered.json() as { receivedBytes: number }).receivedBytes, 4);
    assert.equal((await authenticatedFetch(ctx, owner, path, { method: 'DELETE' })).status, 204);
    // Cancelled manifests deliberately retain quota until their raw bytes are purged.
    const sweep = await sessions.sweep();
    assert.ok(sweep.purged >= 1);
  });

  it('allows cancellation during a posting pause but denies further chunks and hides cancelled sessions', async () => {
    const { id } = await start(4);
    const path = base + '/' + id;
    assert.equal((await authenticatedFetch(paused, owner, path)).status, 200);
    assert.equal((await authenticatedFetch(ctx, other, path, { method: 'DELETE' })).status, 404);
    assert.equal((await authenticatedFetch(paused, owner, path, { method: 'DELETE' })).status, 204);
    assert.equal((await authenticatedFetch(ctx, owner, path)).status, 404);
    assert.equal((await put(id, Buffer.from([255,216,255,1]))).status, 404);
  });
});
