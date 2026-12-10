/* global window */
import { test, expect } from '@playwright/test';
import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { mkdir } from 'node:fs/promises';

/**
 * Rider Social with posting switched on, in the production build: a real
 * feed from the (mocked) API, reporting someone's post, sharing a photo and
 * deleting your own post. No fixtures; the API is mocked, never called.
 */
const backend = 'https://backend-production-7fa0.up.railway.app';
const me = 'rider_abcd1234';
const other = 'rider_other5678';
const creator = { riderId: other, displayName: 'Sam Rider', handle: 'sam_rides', bio: 'Weekend rides around London.' };
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
};
// A 1×1 PNG, served for every signed media link.
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');

function post(id, authorId, caption, extra = {}) {
  return {
    id, authorId, kind: 'photo', caption, createdAt: Date.now() - 5 * 60_000, hidden: false,
    media: [{ id: id + '-m', kind: 'image', width: 1600, height: 1200, durationMs: null,
      url: `/social/media/${id}-m/file?v=${me}&exp=1&sig=x`, posterUrl: null }],
    engagement: { liked: false, saved: false, likes: 0 },
    ...extra,
  };
}

async function mockApi(page, state) {
  await page.route(backend + '/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: cors, body: JSON.stringify(body) });
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    state.calls.push(method + ' ' + pathname + (searchParams.toString() ? '?' + searchParams : ''));
    if (pathname.startsWith('/social/media/') && method === 'GET') {
      return route.fulfill({ status: 200, contentType: 'image/png', headers: cors, body: PIXEL });
    }
    if (pathname === '/auth/me') return json(200, { riderId: me, username: 'live-smoke', emailVerified: true, termsAccepted: true, termsVersion: 't' });
    if (pathname === '/social/bootstrap') return json(200, { entitlement: 'beta', policyVersion: 'social-open-beta-v1', capabilities: {
      mediaUpload: true, privatePosting: false, publicPosting: true, liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false } });
    if (pathname === `/riders/${me}/friends`) return json(200, { friends: [], nextCursor: null });
    if (pathname === '/conversations') return json(200, { conversations: state.conversations ?? [], nextCursor: null });
    if (pathname === `/riders/${me}/profile`) return json(200, { riderId: me, displayName: 'Live Smoke', handle: 'live_smoke' });
    if (pathname === '/profiles/' + other) {
      return state.profileBlocked ? json(403, { error: 'blocked' }) : json(200, creator);
    }
    if (pathname === '/profiles/batch') return json(200, { profiles: {
      [me]: { riderId: me, displayName: 'Live Smoke', handle: 'live_smoke' },
      [other]: creator,
    } });
    if (pathname === '/blocks' && method === 'POST') {
      state.blocks?.push(request.postDataJSON());
      // Keep returning stale cached feed and inbox pages to exercise the UI's immediate filtering.
      return json(201, { blocked: true });
    }
    const followed = state.follows ?? (state.following ? [other] : []);
    if (pathname === '/social/follows') {
      const riders = searchParams.get('direction') === 'followers' ? [] : followed.map(riderId =>
        ({ riderId, displayName: 'Sam Rider', handle: 'sam_rides' }));
      return json(200, { riders, nextCursor: null });
    }
    if (pathname === '/social/follows/' + other) {
      state.follows = method === 'POST' ? [other] : [];
      return route.fulfill({ status: 204, headers: cors });
    }
    if (pathname === '/social/feed') {
      const scope = searchParams.get('scope');
      const posts = state.posts.filter(item => {
        if (scope === 'saved') return item.engagement.saved;
        if (state.outsideFeed?.includes(item.id)) return false;
        if (scope === 'following-reels') return item.kind === 'reel' && followed.includes(item.authorId);
        return scope !== 'reels' || item.kind === 'reel';
      });
      return json(200, { posts, nextCursor: null });
    }
    const authorPosts = /^\/social\/riders\/([^/]+)\/posts$/.exec(pathname);
    if (authorPosts) return json(200, { posts: state.posts.filter(item => item.authorId === authorPosts[1]), nextCursor: null });
    if (pathname === '/social/media' && method === 'POST') {
      state.uploads.push(request.headers()['content-type']);
      return json(201, { media: { id: 'up-1', kind: 'image', width: 800, height: 600, durationMs: null } });
    }
    if (pathname === '/social/posts' && method === 'POST') {
      const body = request.postDataJSON();
      state.created.push(body);
      const created = post('mine-1', me, body.caption);
      state.posts.unshift(created);
      return json(201, { post: created });
    }
    const report = /^\/social\/posts\/([^/]+)\/report$/.exec(pathname);
    if (report && method === 'POST') {
      state.reports.push({ id: report[1], ...request.postDataJSON() });
      state.posts = state.posts.filter((item) => item.id !== report[1]);
      return json(202, { reported: true });
    }
    const reaction = /^\/social\/posts\/([^/]+)\/(like|save)$/.exec(pathname);
    if (reaction) {
      const selected = state.posts.find(item => item.id === reaction[1]);
      if (!selected) return json(404, { error: 'not_found' });
      if (reaction[2] === 'like') {
        selected.engagement.liked = method === 'POST';
        selected.engagement.likes = selected.engagement.liked ? 1 : 0;
      } else selected.engagement.saved = method === 'POST';
      return route.fulfill({ status: 204, headers: cors });
    }
    const remove = /^\/social\/posts\/([^/]+)$/.exec(pathname);
    if (remove && method === 'GET') {
      const selected = state.posts.find(item => item.id === remove[1]);
      return selected ? json(200, { post: selected }) : json(404, { error: 'not_found' });
    }
    if (remove && method === 'DELETE') {
      state.posts = state.posts.filter((item) => item.id !== remove[1]);
      return route.fulfill({ status: 204, headers: cors });
    }
    return json(404, { error: 'not_found' });
  });
  await page.addInitScript((riderId) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-live-smoke');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
  }, me);
}

test('shows the real feed, reports a post, shares a photo and deletes it', async ({ page }, testInfo) => {
  const state = { posts: [post('theirs-1', other, 'Sunday run to the coast')], calls: [], uploads: [], created: [], reports: [] };
  await mockApi(page, state);
  await page.goto('/');

  const card = page.getByTestId('live-post-theirs-1');
  await expect(card).toBeVisible();
  await expect(card.getByText('Sam Rider')).toBeVisible();
  await expect(page.getByTestId('home-starter-feed')).toHaveCount(0);
  await expect(card.getByText(/@sam_rides · 5 min/)).toBeVisible();
  await expect(card.getByText('Sunday run to the coast')).toBeVisible();
  await expect(card.getByRole('img').first()).toBeVisible();
  // Home is one feed: no For you / Following switch.
  await expect(page.getByRole('tablist', { name: 'Home feed' })).toHaveCount(0);
  await expect(card).toBeVisible();
  await mkdir('test-results/screenshots', { recursive: true });
  await page.screenshot({ path: `test-results/screenshots/${testInfo.project.name}-live-feed.png` });

  // Report: the reasons, then it's gone from this rider's feed.
  await card.getByRole('button', { name: 'Post options for @sam_rides' }).click();
  await expect(card.getByRole('button', { name: 'Delete post' })).toHaveCount(0);
  await card.getByRole('button', { name: 'Report post' }).click();
  await card.getByRole('button', { name: 'Spam or scam' }).click();
  await expect(card).toHaveCount(0);
  expect(state.reports).toEqual([{ id: 'theirs-1', reason: 'spam', details: '' }]);
  await expect(page.getByText('Nobody in the Social test has posted yet.', { exact: false })).toBeVisible();

  // Share a photo: gallery, review, Share.
  await page.getByRole('tab', { name: 'Create' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Open Gallery').click();
  await (await chooser).setFiles({ name: 'ride.png', mimeType: 'image/png', buffer: PIXEL });
  await page.getByRole('button', { name: 'Review post' }).click();
  await expect(page.getByText('Everyone in the Rider Social test')).toBeVisible();
  await expect(page.getByText('Other invited testers can see this post.', { exact: false })).toBeVisible();
  await expect(page.getByText('GPS metadata is removed, but route maps', { exact: false })).toBeVisible();
  expect(state.created).toEqual([]);
  await expect(page.getByRole('radio', { name: /Audience/ })).toHaveCount(0);
  await page.getByLabel('Create caption').fill('First photo from the test');
  await page.getByRole('button', { name: 'Share post' }).click();
  await expect(page.getByText('Your post is live.')).toBeVisible();
  expect(state.uploads).toEqual(['image/jpeg']);
  expect(state.created).toEqual([{ kind: 'photo', caption: 'First photo from the test', mediaIds: ['up-1'] }]);
  const mine = page.getByTestId('live-post-mine-1');
  await expect(mine).toBeVisible();

  // Delete your own post: options offer Delete, not Report.
  await mine.getByRole('button', { name: 'Post options for @live_smoke' }).click();
  await expect(mine.getByRole('button', { name: 'Report post' })).toHaveCount(0);
  await mine.getByRole('button', { name: 'Delete post' }).click();
  await mine.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(mine).toHaveCount(0);
  await expect(page.getByText('Post deleted.')).toBeVisible();
});

test('can preview manually entered ride statistics without saving or publishing', async ({ page }) => {
  const state = { posts: [], calls: [], uploads: [], created: [], reports: [] };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Create' }).click();
  await page.getByRole('button', { name: 'Preview a ride recap' }).click();
  await expect(page.getByText(/does not import rides from Rider Comms/)).toBeVisible();
  await page.getByRole('button', { name: 'Preview recap' }).click();
  await expect(page.getByRole('alert')).toHaveText(/Enter ride time/);
  await page.getByLabel('Ride time (minutes)').fill('65');
  await page.getByRole('button', { name: 'Preview recap' }).click();
  const preview = page.getByTestId('manual-recap-card');
  await expect(preview.getByText('1 h 5 min')).toBeVisible();
  await expect(preview.getByText('Distance', { exact: true })).toHaveCount(0);
  await expect(preview.getByText('Riders', { exact: true })).toHaveCount(0);

  await page.getByLabel('Distance (miles, optional)').fill('0');
  await page.getByLabel('Riders including you (optional)').fill('3');
  await page.getByRole('button', { name: 'Preview recap' }).click();
  await expect(preview.getByText('0 mi')).toBeVisible();
  await expect(preview.getByText('3', { exact: true })).toBeVisible();
  await expect(preview.getByText('Preview only. No map. Nothing is shared.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share post' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Close ride recap preview' }).click();
  await page.getByRole('button', { name: 'Preview a ride recap' }).click();
  await expect(page.getByLabel('Ride time (minutes)')).toHaveValue('');
  await expect(page.getByLabel('Distance (miles, optional)')).toHaveValue('');
  await expect(page.getByLabel('Riders including you (optional)')).toHaveValue('');
  expect(state.uploads).toEqual([]);
  expect(state.created).toEqual([]);
});

test('says so when the feed can’t load, and retries', async ({ page }) => {
  const state = { posts: [], calls: [], uploads: [], created: [], reports: [] };
  let fail = true;
  await mockApi(page, state);
  // Registered last, so it runs first.
  await page.route(backend + '/social/feed**', async (route) => {
    if (fail && route.request().method() === 'GET') return route.fulfill({ status: 500, contentType: 'application/json', headers: cors, body: JSON.stringify({ error: 'internal_error' }) });
    return route.fallback();
  });
  await page.goto('/');
  await expect(page.getByText('That didn’t work. Try again.')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Try loading posts again' }).click();
  await expect(page.getByText('Nobody in the Social test has posted yet.', { exact: false })).toBeVisible();
});

test('a server without media storage shows Rider Comms’ posts, not an error', async ({ page }) => {
  const state = { posts: [], calls: [], uploads: [], created: [], reports: [] };
  await mockApi(page, state);
  await page.route(backend + '/social/feed**', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ status: 503, contentType: 'application/json', headers: cors, body: JSON.stringify({ error: 'social_media_not_configured' }) });
    return route.fallback();
  });
  await page.goto('/');
  await expect(page.getByTestId('home-starter-feed')).toBeVisible();
  await expect(page.getByText('Posting isn’t switched on yet.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Try loading posts again' })).toHaveCount(0);
});

test('does not keep refreshing signed links for an unavailable photo', async ({ page }) => {
  const initial = post('unavailable', other, 'A photo that cannot load');
  const state = { posts: [initial], calls: [], uploads: [], created: [], reports: [] };
  let refreshes = 0;
  await mockApi(page, state);
  await page.route(backend + '/social/posts/unavailable', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    refreshes += 1;
    const media = initial.media.map(item => ({ ...item, url: item.url + '&revision=' + refreshes }));
    return route.fulfill({ status: 200, headers: cors, json: { post: { ...initial, media } } });
  });
  await page.route(backend + '/social/media/unavailable-m/file**', async (route) => {
    return route.fulfill({ status: 503, headers: cors });
  });

  const refreshedImage = page.waitForResponse(response => response.url().includes('/unavailable-m/file') &&
    new URL(response.url()).searchParams.get('revision') === '1');
  await page.goto('/');
  expect((await refreshedImage).status()).toBe(503);
  await expect(page.getByTestId('live-post-unavailable')).toBeVisible();
  await expect(page.waitForRequest(request => request.url() === backend + '/social/posts/unavailable' &&
    request.method() === 'GET', { timeout: 750 })).rejects.toThrow(/Timeout/);
  expect(refreshes).toBe(1);
});

test('shows and manages published profile content while uploading is disabled', async ({ page }) => {
  const published = post('published-reel', me, 'A published ride', { kind: 'reel' });
  published.media[0].kind = 'video';
  const state = { posts: [published], calls: [], uploads: [], created: [], reports: [] };
  await mockApi(page, state);
  await page.route(backend + '/social/bootstrap', route => route.fulfill({
    status: 200, headers: cors, json: {
      entitlement: 'beta', policyVersion: 'social-open-beta-v1', capabilities: {
        mediaUpload: false, privatePosting: false, publicPosting: false,
        liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false,
      },
    },
  }));
  await page.goto('/');
  await expect(page.getByTestId('live-post-published-reel')).toBeVisible();
  await page.getByRole('tab', { name: 'Reels' }).click();
  await expect(page.getByTestId('reel-caption-published-reel')).toBeVisible();
  await expect(page.locator('video')).toHaveAttribute('src', /\/social\/media\/published-reel-m\/file/);
  expect(state.uploads).toEqual([]);
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await expect(page.getByTestId('own-posts').getByTestId('profile-tile-published-reel')).toBeVisible();
  await page.getByRole('tab', { name: 'Reels profile tab' }).click();
  await page.getByTestId('profile-tile-published-reel').click();
  const ownReel = page.getByTestId('own-reels').getByTestId('live-post-published-reel');
  await expect(ownReel).toBeVisible();
  await ownReel.getByRole('button', { name: 'Post options for @live_smoke' }).click();
  await ownReel.getByRole('button', { name: 'Delete post' }).click();
  await ownReel.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(ownReel).toHaveCount(0);
  await expect(page.getByText('Publishing is currently paused.')).toBeVisible();
});


test('a saved rider Reel appears in the profile and opens the right video', async ({ page }) => {
  const published = post('saved-rider-reel', other, 'A rider Reel to keep', { kind: 'reel' });
  published.media[0].kind = 'video';
  const state = { posts: [published], calls: [], uploads: [], created: [], reports: [] };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Reels' }).click();
  await page.getByRole('button', { name: 'Save Reel saved-rider-reel' }).click();
  await expect(page.getByRole('button', { name: 'Save Reel saved-rider-reel' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await page.getByRole('tab', { name: 'Saved profile tab' }).click();
  await page.getByRole('button', { name: 'Watch saved Reel saved-rider-reel' }).click();
  await expect(page.getByTestId('reel-caption-saved-rider-reel')).toBeVisible();
  await expect(page.locator('video')).toHaveAttribute('src', /saved-rider-reel-m/);
});


test('opens an older profile Reel by ID and handles it being removed', async ({ page }) => {
  const older = post('older-reel', me, 'The exact older ride', { kind: 'reel' });
  const newer = post('newer-reel', other, 'Unrelated feed video', { kind: 'reel' });
  older.media[0].kind = newer.media[0].kind = 'video';
  const state = { posts: [newer, older], outsideFeed: [older.id], calls: [] };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await page.getByRole('tab', { name: 'Reels profile tab' }).click();
  await page.getByTestId('profile-tile-older-reel').click();
  await page.getByTestId('live-post-older-reel').getByRole('button', { name: 'Watch Reel' }).click();
  await expect(page.getByTestId('reel-caption-older-reel')).toBeInViewport();
  await expect(page.locator('video')).toHaveAttribute('src', /older-reel-m/);
  expect(state.calls).toContain('GET /social/posts/older-reel');

  await page.getByRole('button', { name: 'Save Reel older-reel' }).click();
  await expect(page.getByRole('button', { name: 'Save Reel older-reel' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back from Reel' }).click();
  await expect(page.getByTestId('profile-tile-older-reel')).toBeVisible();
  await page.getByRole('tab', { name: 'Saved profile tab' }).click();
  const saved = page.getByRole('button', { name: 'Watch saved Reel older-reel' });
  await saved.click();
  await expect(page.locator('video')).toHaveAttribute('src', /older-reel-m/);
  await page.getByRole('button', { name: 'Back from Reel' }).click();
  state.posts = [newer];
  await saved.click();
  await expect(page.getByText('This Reel is unavailable.')).toBeVisible();
  await expect(page.getByTestId('reel-caption-newer-reel')).toHaveCount(0);
  await expect(page.locator('video')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back from Reel' }).click();
  await expect(saved).toHaveCount(0);
});

test('opens a rider profile from their post and Reel and changes the real follow', async ({ page }) => {
  const reel = post('creator-reel', other, 'A short weekend ride', { kind: 'reel' });
  reel.media[0].kind = 'video';
  const state = { posts: [post('creator-photo', other, 'A photo from the ride'), reel], calls: [], follows: [] };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByTestId('live-post-creator-photo').getByRole('button', { name: 'View profile for @sam_rides' }).click();
  const profile = page.getByTestId('creator-profile');
  await expect(profile.getByRole('heading', { name: 'Sam Rider' })).toBeVisible();
  await expect(profile.getByText(creator.bio)).toBeVisible();
  await expect(profile.getByTestId('profile-tile-creator-photo')).toBeVisible();
  await profile.getByRole('button', { name: 'Follow @sam_rides' }).click();
  await expect(profile.getByRole('button', { name: 'Unfollow @sam_rides' })).toBeVisible();
  expect(state.calls).toContain('POST /social/follows/' + other);
  await profile.getByRole('tab', { name: 'Reels by this rider' }).click();
  await expect(profile.getByTestId('profile-tile-creator-photo')).toHaveCount(0);
  await profile.getByRole('button', { name: /^Open Reel / }).click();
  await profile.getByRole('button', { name: 'Watch Reel by @sam_rides' }).click();
  await expect(page.getByTestId('reel-caption-creator-reel')).toBeInViewport();

  await page.getByRole('button', { name: 'View profile for @sam_rides' }).click();
  await profile.getByRole('button', { name: 'Unfollow @sam_rides' }).click();
  await expect(profile.getByRole('button', { name: 'Follow @sam_rides' })).toBeVisible();
  expect(state.calls).toContain('DELETE /social/follows/' + other);
  await profile.getByRole('button', { name: 'Back from rider profile' }).click();
  await expect(page.getByRole('tab', { name: 'For you videos' })).toBeVisible();
});

test('a blocked rider profile shows no identity, posts or follow action', async ({ page }) => {
  const state = { posts: [post('blocked-photo', other, 'Cached photo')], calls: [], profileBlocked: true };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('button', { name: 'View profile for @sam_rides' }).click();
  const profile = page.getByTestId('creator-profile');
  await expect(profile.getByText('This rider profile is unavailable.')).toBeVisible();
  await expect(profile.getByText('Sam Rider')).toHaveCount(0);
  await expect(profile.getByRole('button', { name: 'Follow @sam_rides' })).toHaveCount(0);
  expect(state.calls).not.toContain('GET /social/riders/' + other + '/posts');
});

test('reports a Reel and omits it from both feeds and Saved', async ({ page }) => {
  const reel = post('reportable-reel', other, 'Reportable ride', { kind: 'reel' });
  reel.media[0].kind = 'video';
  const state = { posts: [reel], calls: [], uploads: [], created: [], reports: [], following: true };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByTestId('reel-caption-reportable-reel')).toBeVisible();
  await page.getByRole('tab', { name: 'For you videos' }).click();
  await page.getByRole('button', { name: 'Save Reel reportable-reel' }).click();
  await page.getByRole('button', { name: 'Reel options reportable-reel' }).click();
  await page.getByRole('button', { name: 'Report Reel' }).click();
  await page.getByRole('button', { name: 'Spam or scam' }).click();
  await expect(page.getByText('Thanks. We’ll review this Reel.')).toBeVisible();
  expect(state.reports).toEqual([{ id: 'reportable-reel', reason: 'spam', details: '' }]);
  await expect(page.getByTestId('reel-caption-reportable-reel')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByTestId('reel-caption-reportable-reel')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await page.getByRole('tab', { name: 'Saved profile tab' }).click();
  await expect(page.getByText('No saved posts yet')).toBeVisible();
});

test('blocking a Reel author also hides their other posts and shared inbox preview', async ({ page }) => {
  const reel = post('blockable-reel', other, 'Blockable ride', { kind: 'reel' });
  reel.media[0].kind = 'video';
  const state = { posts: [reel, post('other-photo', other, 'Another post')], calls: [], blocks: [], following: true,
    conversations: [{ friend: { riderId: other, displayName: 'Sam Rider', handle: 'sam_rides' },
      lastMessage: { id: 'test-message', fromRiderId: other, toRiderId: me, text: 'Previous chat', createdAt: 1731000000 }, unreadCount: 1 }] };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Messages' }).click();
  await expect(page.getByText('Previous chat')).toBeVisible();
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await page.getByRole('button', { name: 'Reel options blockable-reel' }).click();
  await page.getByRole('button', { name: 'Block @sam_rides' }).click();
  await page.getByRole('button', { name: 'Block', exact: true }).click();
  await expect(page.getByText('Blocked.')).toBeVisible();
  expect(state.blocks).toEqual([{ riderId: other }]);
  await expect(page.getByTestId('reel-caption-blockable-reel')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await expect(page.getByTestId('home-starter-feed')).toBeVisible();
  await expect(page.getByTestId('live-post-other-photo')).toHaveCount(0);
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Messages' }).click();
  await expect(page.getByText('No conversations yet')).toBeVisible();
  await expect(page.getByText('Previous chat')).toHaveCount(0);
});


test('follow survives reload, drives Following and can be undone from Profile', async ({ page }) => {
  const reel = post('follow-reel', other, 'A ride worth following', { kind: 'reel' });
  reel.media[0].kind = 'video';
  const state = { posts: [reel], calls: [], follows: [] };
  await mockApi(page, state);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByText('No followed Reels yet')).toBeVisible();
  await page.getByRole('tab', { name: 'For you videos' }).click();
  await page.getByRole('button', { name: 'Follow @sam_rides', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unfollow @sam_rides' })).toBeVisible();
  expect(state.follows).toEqual([other]);

  await page.reload();
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unfollow @sam_rides' })).toBeVisible();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByTestId('reel-caption-follow-reel')).toBeVisible();

  await page.getByRole('tab', { name: 'Profile', exact: true }).click();
  await page.getByRole('button', { name: 'View following' }).click();
  await page.getByRole('button', { name: 'Unfollow @sam_rides' }).click();
  await expect(page.getByText('You aren’t following anyone yet.')).toBeVisible();
  expect(state.follows).toEqual([]);
  await page.getByRole('button', { name: 'Close connections' }).click();
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByText('No followed Reels yet')).toBeVisible();
});


test('Following retries its own request and can load the next page', async ({ page }) => {
  const first = post('follow-first', other, 'First followed Reel', { kind: 'reel' });
  const second = post('follow-next', other, 'Next followed Reel', { kind: 'reel' });
  first.media[0].kind = 'video';
  second.media[0].kind = 'video';
  await mockApi(page, { posts: [first], calls: [], follows: [other] });
  let fail = true;
  await page.route(backend + '/social/feed?scope=following-reels**', route => {
    if (fail) return route.fulfill({ status: 503, headers: cors, json: { error: 'internal_error' } });
    const next = new URL(route.request().url()).searchParams.has('cursor');
    return route.fulfill({ status: 200, headers: cors,
      json: { posts: [next ? second : first], nextCursor: next ? null : 'page-two' } });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await expect(page.getByTestId('reel-caption-follow-first')).toBeVisible();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByText('Couldn’t load Following')).toBeVisible();
  fail = false;
  await page.getByRole('button', { name: 'Retry Following' }).click();
  await expect(page.getByTestId('reel-caption-follow-first')).toBeVisible();
  await page.getByRole('button', { name: 'Load more Reels' }).click();
  await expect(page.getByTestId('reel-caption-follow-next')).toHaveCount(1);
});


test('likes and saved posts survive a fresh app session', async ({ page }) => {
  const state = { posts: [post('persisted-photo', other, 'Keep this ride')], calls: [] };
  await mockApi(page, state);
  await page.goto('/');
  const card = page.getByTestId('live-post-persisted-photo');
  await card.getByRole('button', { name: 'Like post persisted-photo' }).click();
  await expect(card.getByRole('button', { name: 'Like post persisted-photo' })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Save post persisted-photo' }).click();
  await expect(card.getByRole('button', { name: 'Save post persisted-photo' })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(card.getByRole('button', { name: 'Like post persisted-photo' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Profile', exact: true }).click();
  await page.getByRole('tab', { name: 'Saved profile tab' }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Save post persisted-photo' }).click();
  await expect(page.getByText('No saved posts yet')).toBeVisible();
  expect(state.calls).toContain('DELETE /social/posts/persisted-photo/save');
});

test('For you retries independently and appends older Reel pages', async ({ page }) => {
  // The retry, feed switching and pagination are separate browser waits.
  test.setTimeout(60_000);
  const first = post('for-you-first', other, 'First discovery Reel', { kind: 'reel' });
  const second = post('for-you-next', other, 'Older discovery Reel', { kind: 'reel' });
  first.media[0].kind = second.media[0].kind = 'video';
  await mockApi(page, { posts: [], calls: [], follows: [] });
  let fail = true;
  const cursors = [];
  await page.route(backend + '/social/feed?scope=reels**', route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    cursors.push(cursor);
    if (fail) return route.fulfill({ status: 503, headers: cors, json: { error: 'internal_error' } });
    return route.fulfill({ status: 200, headers: cors,
      json: { posts: cursor ? [first, second] : [first], nextCursor: cursor ? null : 'older' } });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Reels', exact: true }).click();
  await expect(page.getByText('Couldn’t load For you')).toBeVisible();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByText('No followed Reels yet')).toBeVisible();
  await page.getByRole('tab', { name: 'For you videos' }).click();
  fail = false;
  await page.getByRole('button', { name: 'Retry For you' }).click();
  await expect(page.getByTestId('reel-caption-for-you-first')).toBeVisible();
  await page.getByRole('button', { name: 'Next Reel', exact: true }).click();
  await page.getByRole('button', { name: 'Next Reel', exact: true }).click();
  await page.getByRole('button', { name: 'Load more Reels' }).click();
  await expect(page.getByTestId('reel-caption-for-you-next')).toHaveCount(1);
  await expect(page.getByTestId('reel-caption-for-you-first')).toHaveCount(1);
  expect(cursors).toEqual([null, null, 'older']);
});
