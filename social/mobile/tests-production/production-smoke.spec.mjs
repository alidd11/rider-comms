/* global window, navigator, document, Event */
import { test, expect } from '@playwright/test';
import { URL } from 'node:url';
import { mkdir, readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';

/**
 * Production app checks must use the real export with NO synthetic content.
 * Backend calls are strictly mocked; no personal accounts or credentials
 * enter the screenshot artifacts. Covers the exact dark/empty-state path that
 * fixture-heavy CI failed to verify before the reported blank Create screen.
 */
const backend = 'https://backend-production-7fa0.up.railway.app';
// Real account ID shape from backend/src/authStore.ts (generated, never a customer ID).
const testRiderId = 'rider_abcd1234';
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
};

test.beforeEach(async ({ page }) => {
  // The rider's shared Rider Comms profile, kept for the test like the server would.
  let profile = { riderId: testRiderId, displayName: 'production-smoke', handle: 'production-smoke',
    avatarId: 'ember', bio: '' };
  await page.route(backend + '/**', async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    if (pathname === '/riders/' + testRiderId + '/profile') {
      if (route.request().method() === 'PUT') profile = { ...profile, ...route.request().postDataJSON() };
      await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(profile) });
      return;
    }
    const isMe = pathname === '/auth/me';
    const isPilot = pathname === '/social/bootstrap';
    const isFriends = pathname === '/riders/' + testRiderId + '/friends';
    const isConversations = pathname === '/conversations';
    const isFollows = pathname === '/social/follows';
    const isFeed = pathname === '/social/feed' || pathname === '/social/riders/' + testRiderId + '/posts';
    const status = isMe || isPilot || isFriends || isConversations || isFollows || isFeed ? 200 : 404;
    const body = isPilot ? { entitlement: 'pilot', policyVersion: 'social-pilot-v1', capabilities: {
  mediaUpload: false, privatePosting: false, publicPosting: false,
  liveStreaming: false, marketplaceCheckout: false, creatorPayouts: false } }
      : isMe
      ? { riderId: testRiderId, username: 'production-smoke', emailVerified: true,
          termsAccepted: true, termsVersion: 'terms-test-only' }
      : isFriends ? { friends: [], nextCursor: null }
        : isConversations ? { conversations: [], nextCursor: null }
        : isFollows ? { riders: [], nextCursor: null }
          : isFeed ? { posts: [], nextCursor: null }
            : { error: 'not_found' };
    await route.fulfill({
      status, contentType: 'application/json', headers: cors,
      body: JSON.stringify(body),
    });
  });
  await page.addInitScript((riderId) => {
    window.sessionStorage.setItem('rider_social_account_session_v1', 'synthetic-production-smoke');
    window.sessionStorage.setItem('rider_social_age_ack_v1', riderId);
    // Deterministic denied/re-prompted permission: no real hardware access.
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => { throw Error('permission denied fixture'); } },
    });
  }, testRiderId);
});

async function verifyScreen(page, testInfo, name) {
  await expect(page.getByTestId('social-app-recovery')).toHaveCount(0);
  await expect(page.getByTestId('create-recovery')).toHaveCount(0);
  await expect(page.locator('#social-screen')).toBeVisible();
  const size = await page.locator('#social-screen').evaluate(node => {
    const rect = node.getBoundingClientRect();
    return { width: rect.width, height: rect.height,
      text: (node.textContent || '').trim().length };
  });
  expect(size.width, name + ' should occupy a usable screen width').toBeGreaterThan(250);
  expect(size.height, name + ' should occupy a usable viewport height').toBeGreaterThan(300);
  expect(size.text, name + ' must never be an empty dark surface').toBeGreaterThan(12);
  await mkdir('test-results/screenshots/production', { recursive: true });
  await page.screenshot({
    path: 'test-results/screenshots/production/' + testInfo.project.name + '-' + name + '.png',
    animations: 'disabled',
  });
}

test('production: every major route and empty state is visible, navigable and error-free', async ({ page }, testInfo) => {
  // WebKit renders and captures every major screen in this journey.
  // Bound the whole run separately from the individual assertions.
  test.setTimeout(90_000);
  const uncaught = [];
  page.on('pageerror', e => uncaught.push(e.message));
  const response = await page.goto('/');
  // Featured media ships with the app: no third-party image or video host.
  expect(response?.headers()['content-security-policy']).not.toMatch(/pexels\.com|unsplash\.com/);
  expect(response?.headers()['content-security-policy']).not.toContain('img-src *');
  await expect(page.getByRole('button', { name: 'Go to home', exact: true })).toHaveText('Social.');
  await expect(page.getByText('Share your first ride')).toBeVisible();
  await expect(page.getByTestId('home-starter-feed').getByText('@ridercomms', { exact: true })).toHaveCount(2);
  const photo = page.getByLabel('Classic motorcycle near a coastal road at sunset');
  await expect(photo).toBeInViewport();
  await expect(page.getByTestId('home-empty-onboarding')).toBeVisible();
  await expect(page.getByTestId('home-empty-onboarding')).not.toBeInViewport();
  await expect(page.getByTestId('home-starter-feed')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Rider Comms logo' }).first()).toBeVisible();
  await expect(page.getByTestId('home-editorial-heading')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Browse Reels from Home' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go to inbox from Home' })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Home feed' })).toHaveCount(0);
  await expect(page.getByText('Sample feed')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open studio' })).toBeVisible();
  // The main Compose CTA is visually prominent without changing the tab API.
  await expect(page.getByTestId('social-create-tab-symbol')).toBeVisible();
  await verifyScreen(page, testInfo, 'home-empty');
  await page.getByRole('button', { name: 'Open studio' }).click();
  await expect(page.getByTestId('camera-first-studio')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Post format' })).toBeVisible();
  await page.getByRole('button', { name: 'Close Create' }).click();
  await expect(page.getByText('Share your first ride')).toBeVisible();

  // For You / Following now belong exclusively to Reels, not this Home feed.
  await expect(page.getByTestId('home-editorial-heading')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create story' })).toBeVisible();

  await page.getByRole('tab', { name: 'Create' }).click();
  await expect(page.getByTestId('camera-first-studio')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enable camera' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose from library' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Gallery' })).toHaveCount(0);
  await verifyScreen(page, testInfo, 'create-camera');
  await page.getByRole('button', { name: 'Enable camera' }).click();
  await expect(page.getByText(/Camera access was blocked or could not start/)).toBeVisible();
  await verifyScreen(page, testInfo, 'create-permission-refused');
  await page.getByRole('button', { name: 'Story format' }).click();
  await expect(page.getByText('New story')).toBeVisible();
  await page.getByRole('button', { name: 'Reel format' }).click();
  await expect(page.getByRole('button', { name: 'Choose Reel video' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Choose Reel video' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Flip camera' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Take photo' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Choose from library' })).toHaveCount(0);
  // Browser Reel mode must not activate an unusable camera or microphone.
  await expect(page.getByRole('button', { name: 'Enable camera' })).toHaveCount(0);
  await verifyScreen(page, testInfo, 'create-reel');
  await page.getByRole('button', { name: 'Close Create' }).click();
  await expect(page.getByText('Share your first ride')).toBeVisible();

  const mainNavigation = page.getByRole('tablist', { name: 'Main navigation' });
  await expect(mainNavigation.getByRole('tab', { name: 'Home' })).toHaveAttribute('aria-selected', 'true');
  const reelsTab = mainNavigation.getByRole('tab', { name: 'Reels' });
  await reelsTab.click();
  await expect(reelsTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tablist', { name: 'Reels feeds' }).getByRole('tab', { name: 'For you videos' }))
    .toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('reels-viewport')).toBeVisible();
  await expect(page.getByText('Ahmet Mert / Pexels')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'For you videos' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Following videos' })).toBeVisible();
  await page.getByRole('tab', { name: 'Following videos' }).click();
  await expect(page.getByText('No followed Reels yet')).toBeVisible();
  await verifyScreen(page, testInfo, 'following-empty');
  await page.getByRole('button', { name: 'Explore For you Reels' }).click();
  await expect(page.getByTestId('reels-viewport')).toBeVisible();
  await verifyScreen(page, testInfo, 'reels-editorial');
  await page.getByRole('button', { name: 'Create Reel' }).click();
  await expect(page.getByRole('button', { name: 'Choose Reel video' })).toBeVisible();
  await page.getByRole('button', { name: 'Close Create' }).click();

  // Clubs and Shop have no backend yet: the live app's last two tabs are Messages and Profile.
  await expect(mainNavigation.getByRole('tab', { name: 'Clubs' })).toHaveCount(0);
  await expect(mainNavigation.getByRole('tab', { name: 'Shop' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Open profile' })).toHaveCount(0);
  await mainNavigation.getByRole('tab', { name: 'Messages' }).click();
  await expect(page.getByTestId('shared-message-inbox')).toBeVisible();
  await expect(mainNavigation.getByRole('tab', { name: 'Messages' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await expect(page.getByTestId('social-profile-summary')).toBeVisible();
  await expect(page.getByText('Profile preview')).toHaveCount(0);
  await expect(page.getByText('Your posts will appear here')).toBeVisible();
  await verifyScreen(page, testInfo, 'profile-posts');
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await expect(page.getByTestId('profile-editor')).toBeVisible();
  await expect(page.getByTestId('social-profile-summary')).toHaveCount(0);
  await expect(page.locator('#social-bottom-tabs')).toHaveCount(0);
  await verifyScreen(page, testInfo, 'profile-editor');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('social-profile-summary')).toBeVisible();
  await page.getByRole('tab', { name: 'Reels profile tab' }).click();
  await expect(page.getByText('Your Reels will appear here')).toBeVisible();
  await verifyScreen(page, testInfo, 'profile-reels');
  await page.getByRole('tab', { name: 'Saved profile tab' }).click();
  await expect(page.getByTestId('profile-saved-posts')).toBeVisible();
  await expect(page.getByText('No saved posts yet')).toBeVisible();
  const exploreSaved = page.getByRole('button', { name: 'Explore Reels from Saved' });
  await expect(exploreSaved).toBeVisible();
  const savedBounds = await exploreSaved.boundingBox();
  const tabBarBounds = await page.getByRole('tab', { name: 'Profile', exact: true }).boundingBox();
  expect(savedBounds).not.toBeNull();
  expect(tabBarBounds).not.toBeNull();
  // On iPhone WebKit the empty-state CTA must fit above the fixed bottom bar.
  expect((savedBounds?.y ?? 9999) + (savedBounds?.height ?? 9999))
    .toBeLessThanOrEqual((tabBarBounds?.y ?? 0) + 2);
  await verifyScreen(page, testInfo, 'profile-saved');
  await exploreSaved.click();
  await expect(page.getByTestId('reels-viewport')).toBeVisible();
  // Immersive Reels intentionally hides the global header; Home restores it.
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await expect(page.getByRole('tab', { name: 'Garage profile tab' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await expect(page.getByTestId('social-settings')).toBeVisible();
  await expect(page.getByText('Settings & privacy', { exact: true })).toBeVisible();
  await verifyScreen(page, testInfo, 'settings');
  await page.getByRole('button', { name: 'Back to profile' }).click();
  await expect(page.getByTestId('social-profile-summary')).toBeVisible();

  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Messages' }).click();
  await expect(page.getByTestId('shared-message-inbox')).toBeVisible();
  await expect(page.getByTestId('messages-empty-visual')).toBeVisible();
  await verifyScreen(page, testInfo, 'messages-empty');
  await page.getByRole('button', { name: 'Refresh shared messages' }).click();
  await expect(page.getByTestId('shared-message-inbox')).toBeVisible();
  await verifyScreen(page, testInfo, 'messages-refreshed');

  expect(uncaught, 'No route should throw an uncaught browser exception').toEqual([]);
});

test('production: signed-out sign-in, signup and recovery remain accessible', async ({ page }, testInfo) => {
  const uncaught = [];
  page.on('pageerror', e => uncaught.push(e.message));
  // Override the synthetic session used for the authenticated journey.
  await page.addInitScript(() => {
    window.sessionStorage.removeItem('rider_social_account_session_v1');
    window.sessionStorage.removeItem('rider_social_age_ack_v1');
  });
  await page.goto('/');
  await expect(page.getByTestId('social-account-gate')).toBeVisible();
  await expect(page.getByTestId('social-auth-wordmark')).toBeVisible();
  await expect(page.getByTestId('social-auth-wordmark')).toHaveText('Social.');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await mkdir('test-results/screenshots/production', { recursive: true });
  await page.screenshot({
    path: 'test-results/screenshots/production/' + testInfo.project.name + '-signin.png',
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Accept Terms and Guidelines' })).toBeVisible();
  await page.screenshot({
    path: 'test-results/screenshots/production/' + testInfo.project.name + '-signup.png',
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.getByRole('button', { name: 'Forgot password' }).click();
  await expect(page.getByRole('textbox', { name: 'Email' })).toBeVisible();
  await page.screenshot({
    path: 'test-results/screenshots/production/' + testInfo.project.name + '-recover.png',
    animations: 'disabled',
  });
  await expect(page.getByTestId('social-app-recovery')).toHaveCount(0);
  expect(uncaught).toEqual([]);
});

test('production: profile edits go to the rider\'s Rider Comms account', async ({ page }) => {
  const uncaught = [];
  page.on('pageerror', e => uncaught.push(e.message));
  await page.goto('/');
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await page.getByRole('textbox', { name: 'Bio' }).fill('Production identity persistence check');
  const saved = page.waitForRequest(request => request.method() === 'PUT' &&
    new URL(request.url()).pathname === '/riders/' + testRiderId + '/profile');
  await page.getByRole('button', { name: 'Save profile' }).click();
  expect((await saved).postDataJSON()).toEqual({ bio: 'Production identity persistence check' });
  await expect(page.getByTestId('profile-bio')).toHaveText('Production identity persistence check');

  // Clearing device drafts leaves the account profile alone.
  await page.getByRole('button', { name: 'Open settings and privacy' }).click();
  await page.getByRole('button', { name: 'Clear local Social drafts' }).click();
  await page.getByRole('button', { name: 'Confirm clear local drafts' }).click();
  await expect(page.getByText('Drafts cleared.')).toBeVisible();

  await page.reload();
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Profile' }).click();
  await expect(page.getByTestId('profile-bio')).toHaveText('Production identity persistence check');
  await expect(page.getByTestId('social-app-recovery')).toHaveCount(0);
  expect(uncaught).toEqual([]);
});


test('production: existing Create editor remains usable with an iPhone keyboard-sized viewport', async ({ page }) => {
  const uncaught = [];
  page.on('pageerror', e => uncaught.push(e.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Create' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose from library' }).click();
  await (await chooser).setFiles({
    name: 'viewport-test.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO/jVf8AAAAASUVORK5CYII=', 'base64'),
  });
  await expect(page.getByTestId('media-edit-canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Review post' }).click();
  await expect(page.getByRole('textbox', { name: 'Create caption' })).toBeVisible();

  // Playwright cannot show the actual iOS keyboard; shrinking the visual
  // viewport models the constrained available height without using hardware.
  await page.setViewportSize({ width: 390, height: 505 });
  await page.getByRole('textbox', { name: 'Create caption' })
    .fill('Preview note with the keyboard open');
  const save = page.getByRole('button', { name: 'Save draft' });
  await expect(save).toBeVisible();
  const bottom = await save.boundingBox();
  expect(bottom, 'Save draft must remain laid out with the keyboard').not.toBeNull();
  expect((bottom?.y ?? 0) + (bottom?.height ?? 1000)).toBeLessThanOrEqual(508);
  await page.getByRole('radio', { name: 'Audience Only me' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('radio', { name: 'Audience Only me' })).toBeVisible();
  await save.click();
  await expect(page.getByText('Draft saved with your media on this device.')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  // Exercise real durable storage, not merely the saved confirmation, on
  // WebKit as well as Chromium (including the installed-app viewport case).
  await page.reload();
  await page.getByRole('tab', { name: 'Create' }).click();
  await expect(page.getByText('Draft restored with your media.')).toBeVisible();
  await expect(page.getByLabel('Selected photo: viewport-test.png')).toBeVisible();
  await page.getByRole('button', { name: 'Review post' }).click();
  await expect(page.getByRole('textbox', { name: 'Create caption' })).toHaveValue('Preview note with the keyboard open');
  await expect(page.getByTestId('create-recovery')).toHaveCount(0);
  await expect(page.getByTestId('social-app-recovery')).toHaveCount(0);
  expect(uncaught).toEqual([]);
});

test('production: offline message refresh recovers on the same screen without leaking data', async ({ page }) => {
  const uncaught = [];
  page.on('pageerror', e => uncaught.push(e.message));
  let attempts = 0;
  await page.route(backend + '/conversations?*', async route => {
    attempts += 1;
    if (attempts === 1) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: 200, headers: cors,
      contentType: 'application/json',
      body: JSON.stringify({ conversations: [], nextCursor: null }) });
  });
  await page.goto('/');
  await page.getByRole('tablist', { name: 'Main navigation' }).getByRole('tab', { name: 'Messages' }).click();
  await expect(page.getByText('Can’t load your Rider Comms conversations. Try again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh shared messages' })).toBeEnabled();
  await page.getByRole('button', { name: 'Refresh shared messages' }).click();
  await expect(page.getByText('No conversations yet')).toBeVisible();
  await expect(page.getByText('Can’t load your Rider Comms conversations. Try again.')).toHaveCount(0);
  await expect(page.getByTestId('shared-message-inbox')).toBeVisible();
  await expect(page.getByTestId('social-app-recovery')).toHaveCount(0);
  expect(attempts).toBe(2);
  expect(uncaught).toEqual([]);
});

test('production: empty Home offers real navigation without implying posts are live', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('home-empty-onboarding')).toBeVisible();
  await page.getByRole('button', { name: 'Browse Reels from Home' }).click();
  await expect(page.getByTestId('fixed-reels-screen')).toBeVisible();
  await page.getByRole('tab', { name: 'Home' }).click();
  await expect(page.getByTestId('home-empty-onboarding')).toBeVisible();
  await page.getByRole('button', { name: 'Go to inbox from Home' }).click();
  await expect(page.getByTestId('shared-message-inbox')).toBeVisible();
  await page.getByRole('tab', { name: 'Home' }).click();
  await expect(page.getByTestId('home-empty-onboarding')).toBeVisible();
});


test('production: first-party Rider Comms editorial page, Stories and Reels show no fictional engagement', async ({ page }) => {
  const clip = await readFile(new URL('./fixtures/reel-playback.mp4', import.meta.url));
  let rejectCyclingClip = true;
  // The clips ship with the app; serve a tiny one in their place.
  await page.route(/\/mountain-(motorcycle|cycling)[^/]*\.mp4/, async route => {
    if (rejectCyclingClip && route.request().url().includes('mountain-cycling')) {
      return route.fulfill({ status: 503 });
    }
    const headers = { 'accept-ranges': 'bytes' };
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
    if (!range) return route.fulfill({ status: 200, contentType: 'video/mp4', headers, body: clip });
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
    if (start > end) return route.fulfill({ status: 416, headers: { 'content-range': 'bytes */' + clip.length } });
    return route.fulfill({
      status: 206, contentType: 'video/mp4',
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${clip.length}` },
      body: clip.subarray(start, end + 1),
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^Visit Rider Comms for / }).first().click();
  await expect(page.getByTestId('rider-comms-brand-page')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Rider Comms Posts' })).toBeVisible();
  await page.getByRole('button', { name: 'View editorial photo For the road ahead' }).click();
  await expect(page.getByTestId('brand-post-detail')).toBeVisible();
  await page.getByRole('button', { name: 'Back to Rider Comms page' }).click();
  await page.getByRole('tab', { name: 'Rider Comms Stories' }).click();
  await page.getByRole('button', { name: 'View Rider Comms stories' }).click();
  await expect(page.getByTestId('story-viewport')).toBeVisible();
  await expect(page.getByText('Rider Comms · Motorcycles')).toBeVisible();
  await page.getByRole('button', { name: 'Close story' }).click();
  await page.getByRole('button', { name: 'View Rider Comms Reels' }).click();
  await expect(page.getByTestId('reels-viewport')).toBeVisible();
  await expect(page.getByRole('button', { name: 'View source footage brand-mountain-reel' })).toBeVisible();
  const video = page.locator('video');
  await expect(video).toHaveCount(1);
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0);
  const visibility = async (state) => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await visibility('hidden');
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true);
  await visibility('visible');
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false);
  await page.getByRole('button', { name: 'Pause Reel', exact: true }).click();
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(true);
  await visibility('hidden');
  await visibility('visible');
  await expect(page.getByRole('button', { name: 'Play Reel', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play Reel', exact: true }).click();
  await expect.poll(() => video.evaluate(element => element.paused)).toBe(false);
  await expect(page.getByRole('button', { name: 'Unmute Reel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Like Reel brand-mountain-reel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Follow @ridercomms' })).toHaveCount(0);

  const feed = page.getByTestId('reels-swipe-feed');
  await feed.evaluate(element => { element.scrollTop = element.clientHeight; });
  const retry = page.getByRole('button', { name: 'Retry Reel playback' });
  await expect(retry).toBeVisible();
  rejectCyclingClip = false;
  await retry.click();
  await expect(video).toHaveCount(1);
  await expect(video).toHaveAttribute('src', /mountain-cycling/);
  await expect.poll(() => video.evaluate(element => element.currentTime)).toBeGreaterThan(0);
});
