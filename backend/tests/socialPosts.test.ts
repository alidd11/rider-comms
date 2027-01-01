import { appSwitches } from '../src/appSwitches.ts';
import { after, before, beforeEach, describe, it } from 'node:test';
import { MediaScanUnavailableError } from '../src/socialMediaScanner.ts';
import assert from 'node:assert/strict';
import { getPool } from '../src/db.ts';
import { SocialMediaProcessingError } from '../src/socialMediaProcessor.ts';
import type { SocialMediaService } from '../src/socialMediaService.ts';
import { encodeSocialCursor, MAX_POST_CAPTION, REPORTS_TO_HIDE, SocialPostStore, UNATTACHED_MEDIA_TTL_MS } from '../src/socialPostStore.ts';
import { TERMS_VERSION, sessionTokenHash } from '../src/authStore.ts';
import { randomUUID } from 'node:crypto';
import { AccountDeletionStore } from '../src/accountDeletionStore.ts';
import { authenticatedFetch, clearSharedTestState, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

// Postgres-backed: skipped without DATABASE_URL, like the other store suites.
const hasDatabase = Boolean(process.env.DATABASE_URL);

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]);
const MP4 = Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypisom'), 0, 0, 2, 0, ...Buffer.from('isomiso2')]);

/** Storage in memory, processors that echo a recognisable result. */
function fakeMedia() {
  const objects = new Map<string, { bytes: Buffer; mime: string }>();
  const state = { failPut: false, failPutMime: null as string | null, failGet: false, imageError: null as SocialMediaProcessingError | null, videoError: null as SocialMediaProcessingError | null, videoContainers: [] as string[],
    scanVerdict: 'allowed' as 'allowed' | 'rejected' | 'unavailable', scanned: [] as string[][] };
  const service: SocialMediaService = {
    urlSecret: Buffer.alloc(32, 3),
    storage: {
      async putProcessed(key, bytes, mime) {
        if (state.failPut || state.failPutMime === mime) throw new Error('social_media_storage_unavailable');
        objects.set(key, { bytes: Buffer.from(bytes), mime });
      },
      async getProcessed(key, range) {
        if (state.failGet) throw new Error('social_media_storage_unavailable');
        const object = objects.get(key);
        if (!object) throw new Error('social_media_not_found');
        if (range) {
          const [, from, to] = /bytes=(\d+)-(\d*)/.exec(range) ?? [];
          const end = to ? Number(to) : object.bytes.length - 1;
          return new Response(object.bytes.subarray(Number(from), end + 1), {
            status: 206, headers: { 'content-range': `bytes ${from}-${end}/${object.bytes.length}`, 'content-length': String(end - Number(from) + 1) },
          });
        }
        return new Response(object.bytes, { status: 200, headers: { 'content-length': String(object.bytes.length) } });
      },
      async deleteProcessed(key) { objects.delete(key); },
    },
    async processImage() {
      if (state.imageError) throw state.imageError;
      return { bytes: Buffer.from('processed-photo'), width: 1600, height: 1200 };
    },
    async processVideo(_path, container) {
      state.videoContainers.push(container);
      if (state.videoError) throw state.videoError;
      return { bytes: Buffer.from('processed-video-0123456789'), poster: Buffer.from('poster'), frames: [Buffer.from('frame-1'), Buffer.from('frame-2')], width: 720, height: 1280, durationMs: 12_000 };
    },
    async scan(images: readonly Buffer[]) {
      state.scanned.push(images.map((image) => image.toString()));
      if (state.scanVerdict === 'unavailable') throw new MediaScanUnavailableError();
      return state.scanVerdict;
    },
  };
  return { service, objects, state };
}

async function upload(ctx: TestServer, riderId: string, bytes: Buffer, type: string, headers: Record<string, string> = {}): Promise<Response> {
  return authenticatedFetch(ctx, riderId, '/social/media', { method: 'POST', body: bytes, headers: { 'Content-Type': type, ...headers } });
}

async function photoPost(ctx: TestServer, riderId: string, caption = 'Sunday roads'): Promise<{ id: string; media: Array<{ id: string; url: string; posterUrl: string | null }> }> {
  const media = await (await upload(ctx, riderId, JPEG, 'image/jpeg')).json() as { media: { id: string } };
  const res = await postJson(ctx, riderId, '/social/posts', { kind: 'photo', caption, mediaIds: [media.media.id] });
  assert.equal(res.status, 201);
  return (await res.json() as { post: { id: string; media: Array<{ id: string; url: string; posterUrl: string | null }> } }).post;
}

async function feed(ctx: TestServer, riderId: string, query = 'scope=for-you'): Promise<{ posts: Array<{ id: string; authorId: string; hidden: boolean }>; nextCursor: string | null }> {
  const res = await authenticatedFetch(ctx, riderId, `/social/feed?${query}`);
  assert.equal(res.status, 200);
  return res.json() as Promise<{ posts: Array<{ id: string; authorId: string; hidden: boolean }>; nextCursor: string | null }>;
}

async function resetSocial(): Promise<void> {
  await clearSharedTestState();
  await getPool().query(`DELETE FROM social_post_reports; DELETE FROM social_post_media; DELETE FROM social_posts;
    DELETE FROM social_media; DELETE FROM social_media_delete_outbox; DELETE FROM safety_reports;
    DELETE FROM moderation_actions WHERE moderator_id LIKE 'social_%';
    DELETE FROM users WHERE id LIKE 'social_%'`);
}

describe('Rider Social posts', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed Social post tests' }, () => {
  let ctx: TestServer;
  let media: ReturnType<typeof fakeMedia>;
  before(async () => {
    media = fakeMedia();
    ctx = startTestServer({ socialOpenBetaEnabled: true, socialMedia: media.service, socialPostingEnabled: true });
    await ctx.ready;
  });
  after(() => ctx.close());
  beforeEach(async () => {
    await resetSocial();
    media.objects.clear();
    Object.assign(media.state, { failPut: false, failPutMime: null, failGet: false, imageError: null, videoError: null, videoContainers: [], scanVerdict: 'allowed', scanned: [] });
  });

  it('replays an exact author-owned publication after a lost response, including concurrent submissions', async () => {
    const first = await (await upload(ctx, 'social_a', JPEG, 'image/jpeg')).json() as { media: { id: string } };
    const second = await (await upload(ctx, 'social_a', JPEG, 'image/jpeg')).json() as { media: { id: string } };
    const payload = { kind: 'photo', caption: 'Retry safely', mediaIds: [first.media.id, second.media.id] };
    const replies = await Promise.all([postJson(ctx, 'social_a', '/social/posts', payload), postJson(ctx, 'social_a', '/social/posts', payload)]);
    assert.deepEqual(replies.map(reply => reply.status), [201, 201]);
    const posts = await Promise.all(replies.map(reply => reply.json() as Promise<{ post: { id: string } }>));
    assert.equal(posts[0].post.id, posts[1].post.id);
    assert.equal((await feed(ctx, 'social_a')).posts.length, 1);
    assert.equal((await postJson(ctx, 'social_a', '/social/posts', { ...payload, caption: 'Changed' })).status, 400);
    assert.equal((await postJson(ctx, 'social_b', '/social/posts', payload)).status, 404);
  });

  it('searches visible captions with literal wildcard characters', async () => {
    const exact = await photoPost(ctx, 'social_a', 'A ride to Box_Hill');
    await photoPost(ctx, 'social_a', 'A ride to Box Hill');
    const page = await feed(ctx, 'social_b', 'scope=for-you&q=Box_Hill');
    assert.deepEqual(page.posts.map(post => post.id), [exact.id]);
    assert.equal((await authenticatedFetch(ctx, 'social_b', '/social/feed?q=ab')).status, 400);
    assert.equal((await authenticatedFetch(ctx, 'social_b', '/social/feed?q=' + 'x'.repeat(101))).status, 400);
    await postJson(ctx, 'social_b', '/blocks', { riderId: 'social_a' });
    assert.equal((await feed(ctx, 'social_b', 'scope=for-you&q=Box_Hill')).posts.length, 0);
  });

  it('persists idempotent likes and private saved posts with visibility and deletion checks', async () => {
    await getPool().query(`INSERT INTO users (id, username, password_hash, email_verified_at, terms_version)
      VALUES ('social_a', 'engagea', '', now(), $1), ('social_b', 'engageb', '', now(), $1)
      ON CONFLICT (id) DO NOTHING`, [TERMS_VERSION]);
    const published = await photoPost(ctx, 'social_a', 'A saved ride');
    const id = published.id;
    for (const action of ['like', 'save']) {
      const replies = await Promise.all([postJson(ctx, 'social_b', `/social/posts/${id}/${action}`, {}),
        postJson(ctx, 'social_b', `/social/posts/${id}/${action}`, {})]);
      assert.deepEqual(replies.map(reply => reply.status), [204, 204]);
    }
    const read = await (await authenticatedFetch(ctx, 'social_b', `/social/posts/${id}`)).json() as
      { post: { engagement: { liked: boolean; saved: boolean; likes: number } } };
    assert.deepEqual(read.post.engagement, { liked: true, saved: true, likes: 1 });
    const author = await (await authenticatedFetch(ctx, 'social_a', `/social/posts/${id}`)).json() as typeof read;
    assert.deepEqual(author.post.engagement, { liked: false, saved: false, likes: 1 });
    assert.equal((await feed(ctx, 'social_b', 'scope=saved')).posts[0].id, id);
    assert.equal((await feed(ctx, 'social_a', 'scope=saved')).posts.length, 0);

    assert.equal((await authenticatedFetch(ctx, 'social_b', `/social/posts/${id}/like`, { method: 'DELETE' })).status, 204);
    assert.equal((await authenticatedFetch(ctx, 'social_b', `/social/posts/${id}/save`, { method: 'DELETE' })).status, 204);
    assert.equal((await feed(ctx, 'social_b', 'scope=saved')).posts.length, 0);
    await postJson(ctx, 'social_b', `/social/posts/${id}/save`, {});
    await postJson(ctx, 'social_b', '/blocks', { riderId: 'social_a' });
    assert.equal((await feed(ctx, 'social_b', 'scope=saved')).posts.length, 0);
    assert.equal((await postJson(ctx, 'social_b', `/social/posts/${id}/like`, {})).status, 404);
    assert.equal((await postJson(ctx, 'social_b', '/social/posts/not-a-post/like', {})).status, 404);
    assert.equal((await postJson(ctx, 'social_c', '/social/posts/00000000-0000-0000-0000-000000000000/save', {})).status, 404);
    assert.equal((await authenticatedFetch(ctx, 'social_a', `/social/posts/${id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await getPool().query('SELECT 1 FROM social_post_saves WHERE post_id = $1', [id])).rows.length, 0);
  });

  it('pages private bookmarks by save time and deduplicates repeated saves', async () => {
    await getPool().query(`INSERT INTO users (id, username, password_hash, email_verified_at, terms_version)
      VALUES ('social_a', 'engagea', '', now(), $1), ('social_b', 'engageb', '', now(), $1)
      ON CONFLICT (id) DO NOTHING`, [TERMS_VERSION]);
    const first = await photoPost(ctx, 'social_a', 'First');
    const second = await photoPost(ctx, 'social_a', 'Second');
    await postJson(ctx, 'social_b', `/social/posts/${second.id}/save`, {});
    await postJson(ctx, 'social_b', `/social/posts/${first.id}/save`, {});
    await getPool().query('UPDATE social_post_saves SET created_at = 1 WHERE post_id = $1', [second.id]);
    const page = await feed(ctx, 'social_b', 'scope=saved&limit=1');
    assert.equal(page.posts[0].id, first.id);
    assert.ok(page.nextCursor);
    const next = await feed(ctx, 'social_b', 'scope=saved&limit=1&cursor=' + page.nextCursor);
    assert.equal(next.posts[0].id, second.id);
    assert.equal(next.nextCursor, null);
    assert.equal((await feed(ctx, 'social_b', 'scope=saved&limit=30')).posts.length, 2);
  });

  it('persists standalone follows and filters the Reel feed to followed authors', async () => {
    const viewer = 'rider_follow_viewer';
    const creator = 'rider_follow_creator';
    const bystander = 'rider_follow_bystander';
    await getPool().query(`
      INSERT INTO users (id, username, password_hash, email_verified_at, terms_version)
      VALUES ($1, 'followtviewer', '', now(), $4), ($2, 'followtcreator', '', now(), $4), ($3, 'followtbystander', '', now(), $4)
      ON CONFLICT (id) DO NOTHING`, [viewer, creator, bystander, TERMS_VERSION]);
    try {
      const creatorMedia = await (await upload(ctx, creator, MP4, 'video/mp4')).json() as { media: { id: string } };
      const reel = await (await postJson(ctx, creator, '/social/posts', { kind: 'reel', caption: 'Creator Reel', mediaIds: [creatorMedia.media.id] })).json() as { post: { id: string } };
      const bystanderMedia = await (await upload(ctx, bystander, MP4, 'video/mp4')).json() as { media: { id: string } };
      assert.equal((await postJson(ctx, bystander, '/social/posts', { kind: 'reel', caption: 'Unfollowed Reel', mediaIds: [bystanderMedia.media.id] })).status, 201);
      await photoPost(ctx, creator);
      await getPool().query('INSERT INTO friendships (rider_id, friend_id, created_at) VALUES ($1, $2, $3)', [viewer, bystander, Date.now()]);
      const api = (actor: string, path: string, method = 'GET') => authenticatedFetch(ctx, actor, path, { method });
      const followingFeed = () => api(viewer, '/social/feed?scope=following-reels');
      assert.deepEqual((await (await followingFeed()).json()).posts, []);
      assert.equal((await api(viewer, '/social/follows/' + viewer, 'POST')).status, 400);
      assert.equal((await api(viewer, '/social/follows/rider_absent_follow', 'POST')).status, 404);
      for (let run = 0; run < 2; run++) assert.equal((await api(viewer, '/social/follows/' + creator, 'POST')).status, 204);
      assert.deepEqual((await (await api(viewer, '/social/follows')).json()).riders.map((person: { riderId: string }) => person.riderId), [creator]);
      assert.deepEqual((await (await api(creator, '/social/follows?direction=followers')).json()).riders.map((person: { riderId: string }) => person.riderId), [viewer]);
      assert.deepEqual((await (await followingFeed()).json()).posts.map((post: { id: string }) => post.id), [reel.post.id]);
      const { rows } = await getPool().query('SELECT 1 FROM friendships WHERE rider_id = $1 AND friend_id = $2', [viewer, creator]);
      assert.equal(rows.length, 0);
      for (let run = 0; run < 2; run++) assert.equal((await api(viewer, '/social/follows/' + creator, 'DELETE')).status, 204);
      assert.deepEqual((await (await followingFeed()).json()).posts, []);
      assert.equal((await api(viewer, '/social/follows/' + creator, 'POST')).status, 204);
      assert.equal((await api(creator, '/social/follows/' + viewer, 'POST')).status, 204);
      assert.equal((await postJson(ctx, creator, '/blocks', { riderId: viewer })).status, 200);
      assert.deepEqual((await (await api(viewer, '/social/follows')).json()).riders, []);
      assert.deepEqual((await (await api(creator, '/social/follows')).json()).riders, []);
      assert.deepEqual((await (await followingFeed()).json()).posts, []);
      assert.equal((await api(viewer, '/social/follows/' + creator, 'POST')).status, 404);
    } finally {
      await getPool().query('DELETE FROM users WHERE id = ANY($1::text[])', [[viewer, creator, bystander]]);
    }
  });

  it('switches uploads and posting on once posting is enabled and storage is configured', async () => {
    const res = await authenticatedFetch(ctx, 'social_a', '/social/bootstrap');
    const body = await res.json() as { capabilities: Record<string, boolean> };
    assert.deepEqual(body.capabilities, {
      mediaUpload: true, privatePosting: false, publicPosting: true, liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false,
    });
  });

  it('stops offering and accepting posts while staff pause Social posting', async () => {
    await appSwitches.set('social_posting', false, 'social_staff', 'Spam wave');
    try {
      const boot = await (await authenticatedFetch(ctx, 'social_a', '/social/bootstrap')).json() as { capabilities: Record<string, boolean> };
      assert.equal(boot.capabilities.publicPosting, false);
      assert.equal(boot.capabilities.mediaUpload, false);
      const post = await postJson(ctx, 'social_a', '/social/posts', { kind: 'photo', caption: '', mediaIds: [] });
      assert.equal(post.status, 503);
      assert.equal((await post.json() as { error: string }).error, 'social_posting_disabled');
    } finally {
      await appSwitches.set('social_posting', true, 'social_staff', 'Back on');
      await getPool().query('DELETE FROM app_switches');
    }
  });

  it('processes a photo upload, stores only the processed file, and posts it', async () => {
    const res = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.equal(res.status, 201);
    const { media: uploaded } = await res.json() as { media: { id: string; kind: string; width: number } };
    assert.deepEqual({ kind: uploaded.kind, width: uploaded.width }, { kind: 'image', width: 1600 });
    assert.equal([...media.objects.values()][0]?.bytes.toString(), 'processed-photo');
    assert.match([...media.objects.keys()][0] ?? '', /^social\/processed\/[0-9a-f-]{36}\.jpg$/);
    const post = await postJson(ctx, 'social_a', '/social/posts', { kind: 'photo', caption: '  Box Hill at dawn  ', mediaIds: [uploaded.id] });
    assert.equal(post.status, 201);
    const created = await post.json() as { post: { caption: string; kind: string; authorId: string; media: Array<{ url: string; posterUrl: null }> } };
    assert.equal(created.post.caption, 'Box Hill at dawn');
    assert.equal(created.post.authorId, 'social_a');
    assert.match(created.post.media[0]!.url, /^\/social\/media\/[0-9a-f-]{36}\/file\?v=social_a&s=[0-9a-f-]{36}&exp=\d+&sig=/);
    assert.equal(created.post.media[0]!.posterUrl, null);
    // Attached media cannot create a different post; an exact replay returns the original.
    const again = await postJson(ctx, 'social_a', '/social/posts', { kind: 'photo', caption: '', mediaIds: [uploaded.id] });
    assert.equal(again.status, 400);
  });

  it('processes a Reel with its poster, choosing the demuxer from the declared type', async () => {
    for (const [type, container] of [['video/mp4', 'mov'], ['video/quicktime', 'mov'], ['video/webm', 'matroska']] as const) {
      const bytes = type === 'video/webm' ? Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]) : MP4;
      const res = await upload(ctx, 'social_a', bytes, type);
      assert.equal(res.status, 201, type);
      assert.equal(media.state.videoContainers.at(-1), container);
      const { media: video } = await res.json() as { media: { id: string; durationMs: number } };
      assert.equal(video.durationMs, 12_000);
      if (type === 'video/mp4') {
        const reel = await postJson(ctx, 'social_a', '/social/posts', { kind: 'reel', caption: 'Twisties', mediaIds: [video.id] });
        assert.equal(reel.status, 201);
        const body = await reel.json() as { post: { media: Array<{ posterUrl: string }> } };
        assert.match(body.post.media[0]!.posterUrl, /\/poster\?/);
      }
    }
    assert.equal(media.objects.size, 6);
    // A Reel's poster and frames from through it are checked.
    assert.deepEqual(media.state.scanned.at(-1), ['poster', 'frame-1', 'frame-2']);
  });

  it('refuses photos and Reels the content check rejects, and fails closed when it can’t answer', async () => {
    media.state.scanVerdict = 'rejected';
    const photo = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.deepEqual([photo.status, await photo.json()], [422, { error: 'media_rejected' }]);
    assert.deepEqual(media.state.scanned.at(-1), ['processed-photo']);
    const reel = await upload(ctx, 'social_a', MP4, 'video/mp4');
    assert.deepEqual([reel.status, await reel.json()], [422, { error: 'media_rejected' }]);
    media.state.scanVerdict = 'unavailable';
    const unchecked = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.deepEqual([unchecked.status, await unchecked.json()], [503, { error: 'media_scan_unavailable' }]);
    // Nothing that failed the check, or wasn't checked, was stored.
    assert.equal(media.objects.size, 0);
  });

  it('refuses unsupported, mislabelled, oversized and unprocessable uploads', async () => {
    assert.equal((await upload(ctx, 'social_a', JPEG, 'image/gif')).status, 415);
    assert.equal((await upload(ctx, 'social_a', MP4, 'image/jpeg')).status, 415);
    assert.equal((await upload(ctx, 'social_a', Buffer.alloc(0), 'image/jpeg')).status, 413);
    const big = await authenticatedFetch(ctx, 'social_a', '/social/media', {
      method: 'POST', body: JPEG, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(21 * 1024 * 1024) },
    }).catch(() => null);
    assert.ok(!big || big.status === 413);
    media.state.imageError = new SocialMediaProcessingError('invalid_media');
    const bad = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.deepEqual([bad.status, await bad.json()], [422, { error: 'invalid_media' }]);
    for (const [code, status] of [['media_too_long', 422], ['media_busy', 503], ['media_processing_failed', 500]] as const) {
      media.state.videoError = new SocialMediaProcessingError(code);
      const res = await upload(ctx, 'social_a', MP4, 'video/mp4');
      assert.deepEqual([res.status, await res.json()], [status, { error: code }]);
    }
    media.state.imageError = null;
    media.state.failPut = true;
    const down = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.deepEqual([down.status, await down.json()], [502, { error: 'media_storage_unavailable' }]);
  });

  it('checks a post’s shape: kind, caption, its own unused media, photos or one video', async () => {
    const photo = (await (await upload(ctx, 'social_a', JPEG, 'image/jpeg')).json() as { media: { id: string } }).media.id;
    const video = (await (await upload(ctx, 'social_a', MP4, 'video/mp4')).json() as { media: { id: string } }).media.id;
    const post = (body: unknown, rider = 'social_a') => postJson(ctx, rider, '/social/posts', body);
    assert.equal((await post({ kind: 'story', mediaIds: [photo] })).status, 400);
    assert.equal((await post({ kind: 'photo', caption: 'x'.repeat(MAX_POST_CAPTION + 1), mediaIds: [photo] })).status, 400);
    assert.equal((await post({ kind: 'photo', mediaIds: [] })).status, 400);
    assert.equal((await post({ kind: 'photo', mediaIds: ['nope'] })).status, 400);
    assert.equal((await post({ kind: 'photo', mediaIds: [photo, photo] })).status, 400);
    assert.equal((await post({ kind: 'photo', mediaIds: [video] })).status, 400);
    assert.equal((await post({ kind: 'reel', mediaIds: [photo] })).status, 400);
    assert.equal((await post({ kind: 'reel', mediaIds: [video, photo] })).status, 400);
    assert.equal((await post({ kind: 'photo', mediaIds: [photo] }, 'social_b')).status, 404);
    const filtered = await post({ kind: 'photo', caption: 'Heil Hitler', mediaIds: [photo] });
    assert.deepEqual([filtered.status, await filtered.json()], [400, { error: 'objectionable_content' }]);
  });


  it('preserves XSS and SQL-like caption text without executing it', async () => {
    const hostile = '<img src=x onerror="window.__socialXss=1"> ' + "'; DROP TABLE social_posts; --";
    const created = await photoPost(ctx, 'social_a', hostile);
    const reply = await authenticatedFetch(ctx, 'social_a', `/social/posts/${created.id}`);
    assert.equal(reply.status, 200);
    const byId = await reply.json() as { post: { caption: string } };
    assert.equal(byId.post.caption, hostile);
    const list = await authenticatedFetch(ctx, 'social_b', '/social/feed?scope=for-you');
    assert.equal(list.status, 200);
    const listing = await list.json() as { posts: Array<{ caption: string }> };
    assert.equal(listing.posts[0]?.caption, hostile);
    const present = await getPool().query('SELECT count(*)::int AS total FROM social_posts');
    assert.equal(Number(present.rows[0]?.total), 1, 'SQL-like text never executed as a query');
  });

  it('serves feeds newest first, with Following limited to friends, and pages through them', async () => {
    await getPool().query(`INSERT INTO friendships (rider_id, friend_id, created_at) VALUES ('social_a', 'social_b', 0), ('social_b', 'social_a', 0)`);
    const first = await photoPost(ctx, 'social_b', 'one');
    const second = await photoPost(ctx, 'social_c', 'two');
    const reelUpload = (await (await upload(ctx, 'social_c', MP4, 'video/mp4')).json() as { media: { id: string } }).media.id;
    const reel = await (await postJson(ctx, 'social_c', '/social/posts', { kind: 'reel', mediaIds: [reelUpload] })).json() as { post: { id: string } };
    assert.deepEqual((await feed(ctx, 'social_a')).posts.map((p) => p.id), [reel.post.id, second.id, first.id]);
    assert.deepEqual((await feed(ctx, 'social_a', 'scope=following')).posts.map((p) => p.id), [first.id]);
    assert.deepEqual((await feed(ctx, 'social_a', 'scope=reels')).posts.map((p) => p.id), [reel.post.id]);
    const page = await feed(ctx, 'social_a', 'scope=for-you&limit=2');
    assert.equal(page.posts.length, 2);
    const next = await feed(ctx, 'social_a', `scope=for-you&limit=2&cursor=${page.nextCursor}`);
    assert.deepEqual(next.posts.map((p) => p.id), [first.id]);
    assert.equal(next.nextCursor, null);
    const byRider = await (await authenticatedFetch(ctx, 'social_a', '/social/riders/social_c/posts')).json() as { posts: Array<{ id: string }>; total: number };
    assert.deepEqual(byRider.posts.map((p) => p.id), [reel.post.id, second.id]);
    assert.equal(byRider.total, 2, 'the first page of a rider\'s posts carries their post count');
    const firstOfTwo = await (await authenticatedFetch(ctx, 'social_a', '/social/riders/social_c/posts?limit=1')).json() as { nextCursor: string; total: number };
    assert.equal(firstOfTwo.total, 2, 'counted in the database when there is more than one page');
    const secondOfTwo = await (await authenticatedFetch(ctx, 'social_a', `/social/riders/social_c/posts?limit=1&cursor=${firstOfTwo.nextCursor}`)).json() as { total?: number };
    assert.equal(secondOfTwo.total, undefined, 'later pages leave the count out');
    assert.equal(((await feed(ctx, 'social_a')) as { total?: number }).total, undefined, 'feeds carry no count');
    for (const query of ['scope=author', 'scope=everything', 'limit=0', 'limit=31', 'cursor=bad', `cursor=${Buffer.from('1:not-a-uuid').toString('base64url')}`]) {
      assert.equal((await authenticatedFetch(ctx, 'social_a', `/social/feed?${query}`)).status, 400, query);
    }
    assert.ok(encodeSocialCursor({ createdAt: 1, id: first.id }));
  });

  it('reads, and lets only the author delete, a post, queueing its files for deletion', async () => {
    const post = await photoPost(ctx, 'social_a');
    assert.equal((await authenticatedFetch(ctx, 'social_b', `/social/posts/${post.id}`)).status, 200);
    assert.equal((await authenticatedFetch(ctx, 'social_b', '/social/posts/not-a-uuid')).status, 404);
    assert.equal((await authenticatedFetch(ctx, 'social_b', `/social/posts/${post.id}`, { method: 'DELETE' })).status, 404);
    assert.equal((await authenticatedFetch(ctx, 'social_a', `/social/posts/${post.id}`, { method: 'DELETE' })).status, 204);
    assert.equal((await authenticatedFetch(ctx, 'social_b', `/social/posts/${post.id}`)).status, 404);
    const queued = await getPool().query('SELECT object_key FROM social_media_delete_outbox');
    assert.equal(queued.rows.length, 1);
  });

  it('hides blocked riders both ways and posts a rider reported, and hides a post after enough reports', async () => {
    const post = await photoPost(ctx, 'social_a');
    await getPool().query(`INSERT INTO rider_blocks (rider_id, blocked_rider_id, created_at) VALUES ('social_b', 'social_a', 0)`);
    assert.deepEqual((await feed(ctx, 'social_b')).posts, []);
    await getPool().query(`DELETE FROM rider_blocks; INSERT INTO rider_blocks (rider_id, blocked_rider_id, created_at) VALUES ('social_a', 'social_b', 0)`);
    assert.deepEqual((await feed(ctx, 'social_b')).posts, []);
    await getPool().query('DELETE FROM rider_blocks');

    const report = (rider: string, body: unknown = { reason: 'spam', details: 'selling things' }) =>
      postJson(ctx, rider, `/social/posts/${post.id}/report`, body);
    assert.equal((await report('social_b', { reason: 'nope' })).status, 400);
    assert.equal((await report('social_a')).status, 404, 'no reporting your own post');
    assert.equal((await report('social_b')).status, 202);
    assert.deepEqual((await feed(ctx, 'social_b')).posts, [], 'the reporter stops seeing it');
    assert.equal((await report('social_b')).status, 404);
    const queue = await getPool().query(`SELECT details FROM safety_reports WHERE reporter_id = 'social_b'`);
    assert.match(String(queue.rows[0]?.details), new RegExp(`Rider Social post ${post.id}: selling things`));
    const socialReports = await getPool().query('SELECT reporter_id, reason FROM social_post_reports WHERE post_id = $1', [post.id]);
    assert.equal(socialReports.rows.length, 1, 'post report and staff queue commit together');
    assert.equal(socialReports.rows[0]?.reporter_id, 'social_b');
    assert.equal(queue.rows.length, 1, 'one staff report for one accepted post report');
    assert.equal(await new SocialPostStore().report('social_b', post.id, 'spam'), null,
      'duplicate direct-store reports are rejected');
    const queueAfterDuplicate = await getPool().query('SELECT id FROM safety_reports WHERE reporter_id = $1', ['social_b']);
    assert.equal(queueAfterDuplicate.rows.length, 1, 'duplicate direct-store reports do not enqueue again');
    for (let i = 1; i < REPORTS_TO_HIDE; i += 1) assert.equal((await report(`social_r${i}`, { reason: 'other' })).status, 202);
    assert.deepEqual((await feed(ctx, 'social_c')).posts, [], 'hidden for everyone else');
    const own = await feed(ctx, 'social_a');
    assert.deepEqual(own.posts.map((p) => [p.id, p.hidden]), [[post.id, true]], 'its author still sees it, marked hidden');
  });

  it('rolls back both report tables when staff queue insertion fails', async () => {
    const post = await photoPost(ctx, 'social_a');
    // Force a real PostgreSQL error in the second insert.
    await getPool().query(`
      CREATE FUNCTION social_test_reject_staff_report() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.reporter_id = 'social_b' THEN
          RAISE EXCEPTION 'intentional_social_staff_queue_failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER social_test_reject_staff_report
        BEFORE INSERT ON safety_reports
        FOR EACH ROW EXECUTE FUNCTION social_test_reject_staff_report();
    `);
    try {
      await assert.rejects(
        new SocialPostStore().report('social_b', post.id, 'spam'),
        /intentional_social_staff_queue_failure/,
      );
      const reports = await getPool().query(
        'SELECT post_id FROM social_post_reports WHERE post_id = $1', [post.id],
      );
      assert.equal(reports.rows.length, 0, 'failed staff insert rolls back Social report');
      const staff = await getPool().query(
        'SELECT id FROM safety_reports WHERE reporter_id = $1', ['social_b'],
      );
      assert.equal(staff.rows.length, 0, 'failed staff insert leaves no safety report');
      assert.deepEqual((await feed(ctx, 'social_b')).posts.map((p) => p.id), [post.id],
        'failed report must not revoke viewer access');
    } finally {
      await getPool().query(`
        DROP TRIGGER IF EXISTS social_test_reject_staff_report ON safety_reports;
        DROP FUNCTION IF EXISTS social_test_reject_staff_report();
      `);
    }
    assert.ok(await new SocialPostStore().report('social_b', post.id, 'spam'),
      'a subsequent report succeeds after the staff queue recovers');
  });

  it('leaves out posts by suspended riders', async () => {
    await photoPost(ctx, 'social_a');
    await getPool().query(`INSERT INTO users (id, username, password_hash, suspended_at) VALUES ('social_a', 'social_a', 'x', 1)`);
    assert.deepEqual((await feed(ctx, 'social_b')).posts, []);
  });

  it('serves a signed file to its viewer only, with ranges, and re-checks visibility every time', async () => {
    const post = await photoPost(ctx, 'social_a');
    const link = post.media[0]!.url;
    const get = (path: string, init: RequestInit = {}) => fetch(ctx.baseUrl() + path, init);
    const ok = await get(link);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/jpeg');
    assert.equal(ok.headers.get('cache-control'), 'private, no-store');
    assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await ok.text(), 'processed-photo');
    const partial = await get(link, { headers: { Range: 'bytes=0-8' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), 'bytes 0-8/15');
    assert.equal(await partial.text(), 'processed');
    assert.equal((await get(link, { headers: { Range: 'bytes=oops' } })).status, 416);
    assert.equal((await get(link, { headers: { Range: 'bytes=0-1,3-4' } })).status, 416);
    const head = await get(link, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    // Someone else's copy of the link, a tampered one, a poster that doesn't exist.
    assert.equal((await get(link.replace('v=social_a', 'v=social_b'))).status, 403);
    assert.equal((await get(link.replace(/s=[^&]+/, 's=bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'))).status, 403, 'another session');
    assert.equal((await get(link.replace(/&s=[^&]+/, ''))).status, 403, 'no session');
    assert.equal((await get(link.replace(/sig=[^&]+/, 'sig=AAAA'))).status, 403);
    assert.equal((await get(link.replace('/file?', '/poster?'))).status, 403);
    assert.equal((await get('/social/media/not-a-uuid/file')).status, 404);
    assert.equal((await get(link.replace('/file?', '/thumb?'))).status, 404);
    assert.equal((await get(link, { method: 'POST' })).status, 401);
    media.state.failGet = true;
    assert.equal((await get(link)).status, 502);
    media.state.failGet = false;
    media.objects.clear();
    assert.equal((await get(link)).status, 404);
    // Once the post is gone, so is the file — even with a still-valid link.
    await authenticatedFetch(ctx, 'social_a', `/social/posts/${post.id}`, { method: 'DELETE' });
    assert.equal((await get(link)).status, 404);
  });

  it('rechecks current pilot admission for an existing signed media link and preserves staff review', async () => {
    const post = await photoPost(ctx, 'social_a');
    const outsider = 'rider_social_outsider';
    const pilot = 'rider_social_invited';
    const moderator = 'social_review';
    const pool = getPool();
    let restricted: TestServer | undefined;
    try {
      // Durable synthetic sessions remain active across server instances,
      // matching a policy change on redeployment rather than signing out.
      await pool.query(`INSERT INTO users (id, username, password_hash, email_verified_at, terms_version, is_admin)
        VALUES ($1,'outside_fixture','',now(),$4,false), ($2,'pilot_fixture','',now(),$4,false), ($3,'review_fixture','',now(),$4,true)`,
        [outsider, pilot, moderator, TERMS_VERSION]);
      const accounts = [outsider, pilot];
      const tokens = accounts.map(() => randomUUID());
      for (let i = 0; i < accounts.length; i++) {
        await pool.query(`INSERT INTO account_sessions (id, token_hash, user_id, expires_at) VALUES ($1, $2, $3, now() + interval '10 minutes')`,
          [randomUUID(), sessionTokenHash(tokens[i]!), accounts[i]]);
      }
      const links: string[] = [];
      for (const token of tokens) {
        const response = await fetch(ctx.baseUrl() + `/social/posts/${post.id}`, { headers: { Authorization: `Bearer ${token}` } });
        assert.equal(response.status, 200);
        links.push((await response.json() as { post: { media: Array<{ url: string }> } }).post.media[0]!.url);
      }
      // A genuinely restricted app shares the same backing records and URL
      // verifier. The previous outsider link must not survive lost admission.
      restricted = startTestServer({ socialOpenBetaEnabled: false, socialPilotRiderIds: [pilot], socialMedia: media.service, socialPostingEnabled: true });
      await restricted.ready;
      const restrictedBase = restricted.baseUrl();
      assert.equal((await fetch(restrictedBase + '/social/bootstrap', { headers: { Authorization: `Bearer ${tokens[0]}` } })).status, 403);
      assert.equal((await fetch(restrictedBase + '/social/bootstrap', { headers: { Authorization: `Bearer ${tokens[1]}` } })).status, 200);
      assert.equal((await fetch(restrictedBase + links[0])).status, 404, 'valid old link no longer confers admission');
      assert.equal((await fetch(restrictedBase + links[0], { method: 'HEAD' })).status, 404);
      const admitted = await fetch(restrictedBase + links[1]);
      assert.equal(admitted.status, 200);
      assert.equal(await admitted.text(), 'processed-photo');
      // Staff still need current moderation rights to review a hidden post.
      await pool.query('UPDATE social_posts SET hidden_at = 1 WHERE id = $1', [post.id]);
      const staff = await authenticatedFetch(restricted, moderator, '/moderation/social-posts');
      assert.equal(staff.status, 200);
      const staffLink = (await staff.json() as { posts: Array<{ post: { media: Array<{ url: string }> } }> }).posts[0]!.post.media[0]!.url;
      assert.equal((await fetch(restrictedBase + staffLink)).status, 200);
      await pool.query('UPDATE users SET is_admin = false WHERE id = $1', [moderator]);
      assert.equal((await fetch(restrictedBase + staffLink)).status, 404);
    } finally {
      await restricted?.close();
      await pool.query('DELETE FROM users WHERE id = ANY($1::text[])', [[outsider, pilot, moderator]]);
    }
  });

  it('prevents cross-account post deletion and media reuse without affecting the owner', async () => {
    const ownerPost = await photoPost(ctx, 'social_a');
    const ownerLink = ownerPost.media[0]!.url;
    const attackerDelete = await authenticatedFetch(ctx, 'social_b', `/social/posts/${ownerPost.id}`, { method: 'DELETE' });
    assert.notEqual(attackerDelete.status, 200);
    assert.notEqual(attackerDelete.status, 204);
    assert.equal((await authenticatedFetch(ctx, 'social_a', `/social/posts/${ownerPost.id}`)).status, 200);
    assert.equal((await fetch(ctx.baseUrl() + ownerLink)).status, 200, 'attacker cannot revoke the owner media');

    const ownerUpload = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.equal(ownerUpload.status, 201);
    const { media } = await ownerUpload.json() as { media: { id: string } };
    const stolen = await postJson(ctx, 'social_b', '/social/posts', {
      kind: 'photo', caption: 'attempted cross-account media reuse', mediaIds: [media.id],
    });
    assert.equal(stolen.status, 404, 'upload belongs to a different account');
    const legitimate = await postJson(ctx, 'social_a', '/social/posts', {
      kind: 'photo', caption: 'owner retains the upload', mediaIds: [media.id],
    });
    assert.equal(legitimate.status, 201);
  });

  it('rejects tampered signed media parameters while preserving the valid owner link', async () => {
    const post = await photoPost(ctx, 'social_a');
    const valid = post.media[0]!.url;
    const base = ctx.baseUrl();
    const mutate = (key: string, value: string) => {
      const url = new URL(valid, base);
      url.searchParams.set(key, value);
      return url.toString();
    };
    assert.equal((await fetch(base + valid)).status, 200);
    for (const [key, value] of [
      ['exp', 'Infinity'], ['exp', '-1'], ['exp', '1.5'],
      ['exp', String(Number.MAX_SAFE_INTEGER + 1)],
      ['sig', ''], ['sig', 'x'.repeat(1024)],
      ['s', 'aaaaaaaa--1111-4111-8111-aaaaaaaaaaa'],
    ] as const) {
      const result = await fetch(mutate(key, value));
      assert.equal(result.status, 403, `tampered ${key}=${value.slice(0, 32)}`);
    }
    assert.equal((await fetch(base + valid)).status, 200, 'tampering cannot revoke legitimate access');
  });

  it('revokes previously issued media links when either rider blocks the other', async () => {
    const post = await photoPost(ctx, 'social_a');
    const { token } = ctx.authStore.createTestSession('social_b');
    const read = async () => fetch(ctx.baseUrl() + `/social/posts/${post.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const first = await read();
    assert.equal(first.status, 200);
    const link = (await first.json() as { post: { media: Array<{ url: string }> } }).post.media[0]!.url;
    const fetchMedia = () => fetch(ctx.baseUrl() + link);
    assert.equal((await fetchMedia()).status, 200);
    for (const [blocker, blocked] of [['social_a', 'social_b'], ['social_b', 'social_a']] as const) {
      await getPool().query(
        'INSERT INTO rider_blocks (rider_id, blocked_rider_id, created_at) VALUES ($1, $2, 0)',
        [blocker, blocked],
      );
      assert.equal((await read()).status, 404, 'blocked post is no longer readable');
      assert.equal((await fetchMedia()).status, 404, 'old signed URL cannot bypass a new block; hide inaccessible objects');
      await getPool().query('DELETE FROM rider_blocks WHERE rider_id = $1 AND blocked_rider_id = $2', [blocker, blocked]);
      assert.equal((await read()).status, 200, 'access returns after block is removed');
      assert.equal((await fetchMedia()).status, 200, 'existing link respects restored authorization');
    }
  });

  it('stops a link working once the session it was issued to signs out', async () => {
    const post = await photoPost(ctx, 'social_a');
    const { token } = ctx.authStore.createTestSession('social_b');
    const read = await fetch(ctx.baseUrl() + `/social/posts/${post.id}`, { headers: { Authorization: `Bearer ${token}` } });
    const link = (await read.json() as { post: { media: Array<{ url: string }> } }).post.media[0]!.url;
    assert.equal((await fetch(ctx.baseUrl() + link)).status, 200);
    await ctx.authStore.revokeToken(token);
    assert.equal((await fetch(ctx.baseUrl() + link)).status, 403, 'signed out');
  });

  it('reserves an upload’s storage keys for deletion until its record is saved', async () => {
    const pending = async () => (await getPool().query(
      `SELECT object_key, next_attempt_at > now() + interval '50 minutes' AS later
         FROM social_media_delete_outbox WHERE completed_at IS NULL ORDER BY object_key`)).rows;
    assert.equal((await upload(ctx, 'social_a', JPEG, 'image/jpeg')).status, 201);
    assert.deepEqual(await pending(), [], 'a saved upload releases its keys');
    // The video is stored, then its poster fails: neither file may be left behind.
    media.state.failPutMime = 'image/jpeg';
    assert.equal((await upload(ctx, 'social_a', MP4, 'video/mp4')).status, 502);
    const reserved = await pending();
    assert.equal(reserved.length, 2);
    assert.ok(reserved.every((row) => row.later === true), 'deleted after an hour, not straight away');
    assert.ok(reserved.some((row) => media.objects.has(String(row.object_key))), 'the stored video is among them');
    assert.equal((await getPool().query(`SELECT count(*)::int AS n FROM social_media WHERE kind = 'video'`)).rows[0].n, 0);
  });


  it('keeps reported Social posts and safety cases consistent after restore or removal', async () => {
    await getPool().query(`INSERT INTO users (id, username, password_hash, is_admin)
      VALUES ('social_mod', 'social_mod', 'x', true)`);
    for (const action of ['restore', 'remove'] as const) {
      const post = await photoPost(ctx, 'social_a');
      for (let i = 0; i < REPORTS_TO_HIDE; i += 1) {
        const response = await postJson(ctx, `social_r${i}`, `/social/posts/${post.id}/report`,
          { reason: 'spam', details: 'Investigate this post' });
        assert.equal(response.status, 202);
      }
      const linked = await getPool().query(
        'SELECT id, status, source_post_id FROM safety_reports WHERE source_post_id = $1 ORDER BY id', [post.id]);
      assert.equal(linked.rows.length, REPORTS_TO_HIDE);
      assert.ok(linked.rows.every((row) => row.status === 'open' && String(row.source_post_id) === post.id));
      // A report merely pretending to be about this post is not a linked
      // case, even if someone copies the structured prefix into free text.
      const spoofId = `unrelated-${action}`;
      await getPool().query(
        `INSERT INTO safety_reports (id, reporter_id, reported_rider_id, reason, details, created_at)
         VALUES ($1, 'social_b', 'social_a', 'spam', $2, $3)`,
        [spoofId, `Rider Social post ${post.id}: free text`, Date.now() + 11],
      );
      const before = await (await authenticatedFetch(ctx, 'social_mod', '/admin/action-inbox')).json() as
        { items: Array<{ type: string; id: string }> };
      assert.equal(before.items.filter((item) => item.id === `social_post:${post.id}`).length, 1);
      assert.equal(before.items.filter((item) => linked.rows.some((row) => item.id === `rider_report:${row.id}`)).length, 0,
        'the hidden post is one work item, not one per linked safety report');
      assert.equal((await postJson(ctx, 'social_mod', `/moderation/reports/${linked.rows[0].id}/claim`, {})).status, 200);
      const decision = await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/${action}`,
        { note: `Evidence reviewed: ${action}` });
      assert.equal(decision.status, 200);
      const after = await getPool().query(
        'SELECT status, resolved_by, resolved_at, claimed_by FROM safety_reports WHERE source_post_id = $1', [post.id]);
      assert.equal(after.rows.length, REPORTS_TO_HIDE);
      for (const row of after.rows) {
        assert.equal(row.status, action === 'restore' ? 'dismissed' : 'actioned');
        assert.equal(row.resolved_by, 'social_mod');
        assert.ok(Number(row.resolved_at) > 0);
        assert.equal(row.claimed_by, null);
      }
      const unrelated = await getPool().query('SELECT status, source_post_id FROM safety_reports WHERE id = $1', [spoofId]);
      assert.deepEqual(unrelated.rows, [{ status: 'open', source_post_id: null }]);
      const afterInbox = await (await authenticatedFetch(ctx, 'social_mod', '/admin/action-inbox')).json() as
        { items: Array<{ id: string }> };
      assert.equal(afterInbox.items.some((item) => item.id === `social_post:${post.id}` ||
        linked.rows.some((row) => item.id === `rider_report:${row.id}`)), false);
    }
  });


  it('fetches an exact hidden Social post beyond the first 100, enforcing staff permissions', async () => {
    const post = await photoPost(ctx, 'social_a', 'Selected item requiring direct review');
    for (let i = 0; i < REPORTS_TO_HIDE; i += 1) {
      assert.equal((await postJson(ctx, `social_r${i}`, `/social/posts/${post.id}/report`,
        { reason: 'spam' })).status, 202);
    }
    await getPool().query(`INSERT INTO users (id, username, password_hash, is_admin)
      VALUES ('social_mod', 'social_mod', 'x', true)`);
    // The general hidden-post queue prioritises these 110 (four reports)
    // ahead of the chosen post (three reports), regardless of its age.
    await getPool().query(
      `INSERT INTO social_posts (id, author_id, kind, caption, created_at, hidden_at)
       SELECT gen_random_uuid(), 'social_a', 'photo', 'bulk-hidden', n, n
       FROM generate_series(1, 110) AS n`);
    await getPool().query(
      `INSERT INTO social_post_reports (post_id, reporter_id, reason, created_at)
       SELECT p.id, reporters.id, 'spam', p.created_at FROM social_posts p
         CROSS JOIN (VALUES ('social_b'), ('social_c'), ('social_r0'), ('social_r1')) AS reporters(id)
       WHERE p.caption = 'bulk-hidden'`);
    const queue = await (await authenticatedFetch(ctx, 'social_mod', '/moderation/social-posts?limit=100')).json() as
      { posts: Array<{ post: { id: string } }> };
    assert.equal(queue.posts.length, 100);
    assert.equal(queue.posts.some((item) => item.post.id === post.id), false);

    const url = `/moderation/social-posts/${post.id}`;
    assert.equal((await fetch(ctx.baseUrl() + url)).status, 401);
    assert.equal((await authenticatedFetch(ctx, 'social_b', url)).status, 403);
    const response = await authenticatedFetch(ctx, 'social_mod', url);
    assert.equal(response.status, 200);
    const detail = await response.json() as { entry: { post: { id: string; media: Array<{ url: string }> }; reports: number } };
    assert.equal(detail.entry.post.id, post.id);
    assert.equal(detail.entry.reports, REPORTS_TO_HIDE);
    assert.ok(detail.entry.post.media[0]?.url, 'signed staff media link is preserved');
    assert.equal((await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/restore`,
      { note: 'No violation after review' })).status, 200);
    assert.equal((await authenticatedFetch(ctx, 'social_mod', url)).status, 404,
      'a restored post cannot be presented as still hidden');
    assert.equal((await authenticatedFetch(ctx, 'social_mod', '/moderation/social-posts/invalid-uuid')).status, 404);
  });

  it('lets moderators review hidden posts, see their files, and restore or remove them', async () => {
    const post = await photoPost(ctx, 'social_a');
    for (let i = 0; i < REPORTS_TO_HIDE; i += 1) await postJson(ctx, `social_r${i}`, `/social/posts/${post.id}/report`, { reason: 'sexual' });
    await getPool().query(`INSERT INTO users (id, username, password_hash, is_admin) VALUES ('social_mod', 'social_mod', 'x', true)`);
    assert.equal((await authenticatedFetch(ctx, 'social_b', '/moderation/social-posts')).status, 403);
    assert.equal((await authenticatedFetch(ctx, 'social_mod', '/moderation/social-posts?limit=0')).status, 400);
    const list = await (await authenticatedFetch(ctx, 'social_mod', '/moderation/social-posts')).json() as { posts: Array<{ post: { id: string; media: Array<{ url: string }> }; reports: number; reasons: string[] }> };
    assert.deepEqual(list.posts.map((entry) => [entry.post.id, entry.reports, entry.reasons]), [[post.id, REPORTS_TO_HIDE, ['sexual']]]);
    const staffLink = list.posts[0]!.post.media[0]!.url;
    assert.equal((await fetch(ctx.baseUrl() + staffLink)).status, 200, 'staff can open the hidden file');
    await getPool().query(`UPDATE users SET is_admin = false WHERE id = 'social_mod'`);
    assert.equal((await fetch(ctx.baseUrl() + staffLink)).status, 404, 'not once their staff access is removed');
    await getPool().query(`UPDATE users SET is_admin = true WHERE id = 'social_mod'`);
    assert.equal((await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/restore`, {})).status, 400, 'a note is required');
    assert.equal((await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/restore`, { note: 'x'.repeat(1001) })).status, 400);
    assert.equal((await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/restore`, { note: 'Fine: a bike, not spam' })).status, 200);
    assert.deepEqual((await feed(ctx, 'social_c')).posts.map((p) => p.id), [post.id]);
    const previousDecisionFlag = process.env.RIDER_DECISIONS_ENABLED;
    process.env.RIDER_DECISIONS_ENABLED = 'true';
    try {
      const missingReason = await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/remove`, { note: 'Fixture review' });
      assert.equal(missingReason.status, 400);
      assert.deepEqual(await missingReason.json(), { error: 'rider_decision_required' });
      assert.deepEqual((await feed(ctx, 'social_c')).posts.map(p => p.id), [post.id]);
    } finally {
      if (previousDecisionFlag === undefined) delete process.env.RIDER_DECISIONS_ENABLED;
      else process.env.RIDER_DECISIONS_ENABLED = previousDecisionFlag;
    }
    assert.equal((await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/remove`, { note: 'Removed on review' })).status, 200);
    assert.deepEqual((await feed(ctx, 'social_a')).posts, []);
    assert.equal((await postJson(ctx, 'social_mod', `/moderation/social-posts/${post.id}/remove`, { note: 'again' })).status, 404);
    const log = await getPool().query(`SELECT action, note, target_rider_id FROM moderation_actions WHERE moderator_id = 'social_mod' ORDER BY created_at`);
    assert.deepEqual(log.rows.map((row) => [row.action, row.target_rider_id]), [['social_post_restore', 'social_a'], ['social_post_remove', 'social_a']]);
    assert.match(String(log.rows[1]?.note), new RegExp(`^Rider Social post ${post.id}: Removed on review$`));
    assert.equal((await postJson(ctx, 'social_mod', '/moderation/social-posts/x/frobnicate', {})).status, 404);
  });

  it('clears unused uploads and a deleted rider’s posts, queueing every file', async () => {
    const store = new SocialPostStore();
    await photoPost(ctx, 'social_a');
    await upload(ctx, 'social_a', MP4, 'video/mp4');
    assert.equal(await store.sweepUnattachedMedia(Date.now()), 0, 'too recent to sweep');
    assert.equal(await store.sweepUnattachedMedia(Date.now() + UNATTACHED_MEDIA_TTL_MS + 1000), 1);
    assert.equal((await getPool().query('SELECT 1 FROM social_media_delete_outbox')).rows.length, 2, 'the video and its poster');
    await new AccountDeletionStore().deleteRider('social_a');
    assert.equal((await getPool().query('SELECT 1 FROM social_posts')).rows.length, 0);
    assert.equal((await getPool().query('SELECT 1 FROM social_media_delete_outbox')).rows.length, 3);
    assert.equal(await store.moderate('00000000-0000-4000-8000-000000000000', 'restore', 'social_mod', 'n'), false);
  });
});

describe('Rider Social without media storage', { skip: !hasDatabase && 'DATABASE_URL not set' }, () => {
  let ctx: TestServer;
  before(async () => {
    ctx = startTestServer({ socialOpenBetaEnabled: true, socialMedia: null });
    await ctx.ready;
  });
  after(() => ctx.close());

  it('stays read-only: no uploads, posts, feeds or files, and other paths fall through', async () => {
    assert.equal((await upload(ctx, 'social_a', JPEG, 'image/jpeg')).status, 503);
    assert.equal((await authenticatedFetch(ctx, 'social_a', '/social/feed')).status, 503);
    assert.equal((await authenticatedFetch(ctx, 'social_a', '/social/elsewhere')).status, 404);
    assert.equal((await fetch(ctx.baseUrl() + '/social/media/12345678-1234-4234-8234-123456789abc/file')).status, 404);
    await getPool().query(`INSERT INTO users (id, username, password_hash, is_admin) VALUES ('social_mod2', 'social_mod2', 'x', true) ON CONFLICT DO NOTHING`);
    assert.equal((await authenticatedFetch(ctx, 'social_mod2', '/moderation/social-posts')).status, 200);
  });
});

describe('Rider Social posting switch', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed Social post tests' }, () => {
  let ctx: TestServer;
  before(async () => {
    ctx = startTestServer({ socialOpenBetaEnabled: true, socialMedia: fakeMedia().service });
    await ctx.ready;
  });
  after(() => ctx.close());
  beforeEach(resetSocial);

  it('keeps uploads and posting off, even with storage, unless posting is switched on', async () => {
    const boot = await (await authenticatedFetch(ctx, 'social_a', '/social/bootstrap')).json() as { capabilities: Record<string, boolean> };
    assert.equal(boot.capabilities.mediaUpload, false);
    assert.equal(boot.capabilities.publicPosting, false);
    const refused = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.deepEqual([refused.status, await refused.json()], [503, { error: 'social_posting_disabled' }]);
    assert.equal((await postJson(ctx, 'social_a', '/social/posts', { kind: 'photo', mediaIds: [] })).status, 503);
    assert.equal((await authenticatedFetch(ctx, 'social_a', '/social/feed')).status, 200, 'feeds still read');
  });
});

describe('Rider Social without the content check', { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed Social post tests' }, () => {
  let ctx: TestServer;
  let service: ReturnType<typeof fakeMedia>['service'];
  before(async () => {
    service = { ...fakeMedia().service, scan: undefined };
    ctx = startTestServer({ socialOpenBetaEnabled: true, socialMedia: service, socialPostingEnabled: true });
    await ctx.ready;
  });
  after(() => ctx.close());
  beforeEach(resetSocial);

  it('keeps posting off, even when switched on, until uploads can be checked', async () => {
    const boot = await (await authenticatedFetch(ctx, 'social_a', '/social/bootstrap')).json() as { capabilities: Record<string, boolean> };
    assert.equal(boot.capabilities.mediaUpload, false);
    const refused = await upload(ctx, 'social_a', JPEG, 'image/jpeg');
    assert.deepEqual([refused.status, await refused.json()], [503, { error: 'social_posting_disabled' }]);
  });
});
