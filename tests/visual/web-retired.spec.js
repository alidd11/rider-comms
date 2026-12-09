// The public rider web app is retired: riders use the native app. These run
// the page as deployed (riderWebApp off) rather than the test build's full
// app, and check each path a visitor can still arrive by.
import { expect, test } from '@playwright/test';

const API = 'https://backend-production-7fa0.up.railway.app';
const MARKETING = 'https://btslabs.co.uk/apps/rider-comms/';

test.beforeEach(async ({ page }) => {
  // As deployed: the Pages build never turns the full app on.
  await page.addInitScript(() => { window.RIDER_COMMS_CONFIG = { googleMapsApiKey: '', riderWebApp: false }; });
  await page.route('https://btslabs.co.uk/**', (route) => route.fulfill({
    status: 200, contentType: 'text/html', body: '<!doctype html><title>Rider Comms</title><h1>Get Rider Comms</h1>',
  }));
});

test('a plain visit goes to the Rider Comms page instead of loading the app', async ({ page }) => {
  const apiCalls = [];
  await page.route(`${API}/**`, (route) => { apiCalls.push(route.request().url()); return route.abort(); });
  await page.goto('/');
  await page.waitForURL(MARKETING);
  await expect(page.getByRole('heading', { name: 'Get Rider Comms' })).toBeVisible();
  expect(apiCalls).toEqual([]);
});

test('an old installed web app is unregistered and its caches cleared', async ({ page }) => {
  await page.route(`${API}/**`, (route) => route.abort());
  // Simulate a visitor who installed the PWA before retirement: a cache from
  // the old shell, and the Staff app's own cache, which must survive.
  await page.goto('/privacy.html');
  await page.evaluate(async () => {
    await caches.open('rider-comms-pwa-v150');
    await caches.open('rider-comms-staff-v12');
  });
  await page.goto('/?verifyToken=cache-check');
  await expect(page.locator('#entryVerify')).toBeVisible();
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual(['rider-comms-staff-v12']);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});

test('an email verification link verifies on its own screen and drops the token from the address', async ({ page }) => {
  const bodies = [];
  await page.route(`${API}/auth/verify-email`, (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/?verifyToken=tok-verify-123');
  await expect(page.locator('#entryVerify h1')).toHaveText('Email verified');
  await expect(page.locator('#entryVerifyMessage')).toHaveText('Open the Rider Comms app to continue.');
  expect(bodies).toEqual([{ token: 'tok-verify-123' }]);
  expect(page.url()).not.toContain('tok-verify-123');
  // Only the narrow screen: none of the app's map or sign-in.
  await expect(page.locator('#authScreen')).toBeHidden();
  await expect(page.locator('#app')).toBeHidden();
});

test('a used or expired verification link says so without showing the token', async ({ page }) => {
  await page.route(`${API}/auth/verify-email`, (route) => route.fulfill({
    status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_token' }),
  }));
  await page.goto('/?verifyToken=tok-expired-456');
  await expect(page.locator('#entryVerify h1')).toHaveText('Couldn’t verify that link');
  await expect(page.locator('#entryVerifyMessage')).not.toHaveText('');
  await expect(page.locator('#entryScreen')).not.toContainText('tok-expired-456');
});

test('a password reset link sets a new password on its own screen', async ({ page }) => {
  const bodies = [];
  await page.route(`${API}/auth/password-reset/confirm`, (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/?resetToken=tok-reset-789');
  expect(page.url()).not.toContain('tok-reset-789');
  const password = page.locator('#entryResetPassword');
  // Too short: the browser's own validation stops it before any request.
  await password.fill('Short!');
  await page.locator('#entryResetSubmit').click();
  expect(await password.evaluate((input) => input.validity.valid)).toBe(false);
  expect(bodies).toEqual([]);
  await expect(page.locator('#entryResetRequirements')).toContainText('at least one special character');
  await password.fill('noSpecial');
  await page.locator('#entryResetSubmit').click();
  await expect(page.locator('#entryResetMessage')).toContainText('at least one special character');
  expect(bodies).toEqual([]);
  await password.fill('abcd123!');
  await page.locator('#entryResetSubmit').click();
  await expect(page.locator('#entryResetMessage')).toHaveText('Password updated. Open the Rider Comms app and sign in.');
  expect(bodies).toEqual([{ token: 'tok-reset-789', password: 'abcd123!' }]);
  await expect(page.locator('#entryResetForm')).toBeHidden();
});

test('a shared ride invite hands over to the app and keeps the code visible', async ({ page }) => {
  await page.route(`${API}/**`, (route) => route.abort());
  // The page immediately tries ridercomms://, which never finishes loading
  // in a browser without the app, so don't wait for the load event.
  await page.goto('/#ride/join/ABC234', { waitUntil: 'commit' });
  // Commit happens before WebKit loads and runs the deferred startup scripts.
  await expect(page.locator('#entryHandoff')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('#entryHandoffCode')).toHaveText('Ride code: ABC234');
  await expect(page.locator('#entryHandoffOpen')).toHaveAttribute('href', 'ridercomms://join?code=ABC234');
  // Without the app installed nothing takes over, so the screen says what to do.
  await expect(page.locator('#entryHandoffTitle')).toHaveText('Open Rider Comms to continue', { timeout: 5_000 });
});

test('the page no longer offers to install as an app', async ({ page, request }) => {
  const manifest = await (await request.get('/manifest.json')).json();
  expect(manifest.display).toBe('browser');
  await page.route(`${API}/**`, (route) => route.abort());
  await page.goto('/?verifyToken=meta-check');
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'no');
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'same-origin');
});
