/* global window, navigator */
import { test, expect } from '@playwright/test';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';

const backend = 'https://backend-production-7fa0.up.railway.app';
const me = 'rider_abcd1234';
const peer = { riderId: 'rider_search1234', displayName: 'Sam Rider', handle: '@sam_rides', bio: 'Rides around London' };
const post = { id: 'shared-ride', authorId: peer.riderId, kind: 'photo', caption: 'A ride to Box Hill', createdAt: Date.now(), hidden: false,
  media: [{ id: 'shared-media', kind: 'image', width: 1600, height: 1200, durationMs: null, url: '/social/media/shared-media/file', posterUrl: null }] };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,PUT,OPTIONS' };
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');

test('rider and caption search lead to shareable profiles and posts', async ({ page }) => {
  await page.addInitScript(rider => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-discovery');
    window.sessionStorage.setItem('rider_social_age_ack_v1', rider);
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async url => { window.sharedSocialLink = url; } }, configurable: true });
  }, me);
  let discoverable = true;
  await page.route(backend + '/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const json = body => route.fulfill({ status: 200, headers: cors, json: body });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (path === '/auth/me') return json({ riderId: me, username: 'search-test', emailVerified: true, termsAccepted: true, termsVersion: 't' });
    if (path === '/social/bootstrap') return json({ entitlement: 'beta', policyVersion: 'social-open-beta-v1', capabilities: {
      mediaUpload: false, publicPosting: false, privatePosting: false, liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false } });
    if (path === '/social/discovery/join') return json({ joined: true, discoverable });
    if (path === '/social/discovery/privacy') {
      if (request.method() === 'PUT') discoverable = request.postDataJSON().discoverable;
      return json({ joined: true, discoverable });
    }
    if (path === '/social/search') return json({ riders: [peer], nextCursor: null });
    if (path === '/profiles/' + peer.riderId) return json(peer);
    if (path === '/profiles/batch') return json({ profiles: { [peer.riderId]: peer } });
    if (path === '/social/feed') return json({ posts: url.searchParams.has('q') ? [post] : [], nextCursor: null });
    if (path === '/social/riders/' + peer.riderId + '/posts') return json({ posts: [post], nextCursor: null });
    if (path === '/social/posts/' + post.id) return json({ post });
    if (path === '/social/follows') return json({ riders: [], nextCursor: null });
    if (path === '/riders/' + me + '/friends') return json({ friends: [], nextCursor: null });
    if (path === '/conversations') return json({ conversations: [], nextCursor: null });
    if (path.startsWith('/social/media/')) return route.fulfill({ status: 200, headers: cors, contentType: 'image/png', body: pixel });
    return route.fulfill({ status: 404, headers: cors, json: { error: 'not_found' } });
  });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Profile', exact: true }).click();
  const summary = page.getByTestId('social-profile-summary');
  await expect(summary).toBeVisible();
  const avatar = await summary.getByTestId('profile-avatar').boundingBox();
  const username = await summary.getByTestId('profile-username').boundingBox();
  const edit = await summary.getByRole('button', { name: 'Edit profile', exact: true }).boundingBox();
  const settings = await summary.getByRole('button', { name: 'Open settings and privacy' }).boundingBox();
  expect(avatar && username && username.y >= avatar.y + avatar.height).toBeTruthy();
  expect(edit && settings && settings.x >= edit.x + edit.width && Math.abs(settings.y - edit.y) <= 2).toBeTruthy();
  await summary.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(page.getByTestId('social-settings')).toBeVisible();
  const hide = page.getByRole('switch', { name: 'Hide me from rider search' });
  await expect(hide).toHaveAttribute('aria-checked', 'false');
  await hide.click();
  await expect(hide).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Back to profile' }).click();
  await summary.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(hide).toHaveAttribute('aria-checked', 'true');
  await hide.click();
  await expect(hide).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Back to profile' }).click();
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('button', { name: 'Find riders' }).click();
  await page.getByRole('textbox', { name: 'Search rider name or username' }).fill('sam');
  await page.getByRole('button', { name: 'Search riders', exact: true }).click();
  await page.getByRole('button', { name: 'View profile for @sam_rides' }).click();
  await expect(page.getByTestId('creator-profile').getByRole('heading', { name: 'Sam Rider' })).toBeVisible();
  await page.getByRole('button', { name: 'Share rider profile' }).click();
  await expect(page.getByText('Link copied')).toBeVisible();
  const profileLink = await page.evaluate(() => window.sharedSocialLink);
  expect(profileLink).toContain('/#/profile/' + peer.riderId);
  await page.goto(profileLink);
  await expect(page.getByTestId('creator-profile')).toBeVisible();

  await page.getByRole('button', { name: 'Find riders' }).click();
  await page.getByRole('tab', { name: 'Search posts' }).click();
  await page.getByRole('textbox', { name: 'Search post captions' }).fill('Box Hill');
  await page.getByRole('button', { name: 'Search posts', exact: true }).click();
  await expect(page.getByTestId('live-post-shared-ride')).toBeVisible();
  await page.getByRole('button', { name: 'Share post shared-ride' }).click();
  const postLink = await page.evaluate(() => window.sharedSocialLink);
  expect(postLink).toContain('/#/post/shared-ride');
  await page.goto(postLink);
  await expect(page.getByRole('heading', { name: 'Post', exact: true })).toBeVisible();
  await expect(page.getByTestId('live-post-shared-ride')).toBeVisible();
});
