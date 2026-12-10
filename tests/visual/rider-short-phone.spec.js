// Fixture-only visual contracts for short, narrow rider phones.
import { expect, test } from '@playwright/test';
import { URL } from 'node:url';
import { mockAuthenticatedApi, openFromMenu } from './helpers.js';

test.beforeEach(async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const origin = new URL(baseURL).origin;
  // Install this first: the mock fixtures may handle requests, and any
  // unmatched off-origin request fails without reaching a real service.
  await page.route('**/*', (route) => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
});

test('short-phone Ride keeps Join and Start in the initial viewport', async ({ page }, testInfo) => {
  let allowanceChecks = 0;
  await mockAuthenticatedApi(page, 'stationary', ({ url }) => {
    if (url.pathname !== '/rides/hosting-allowance') return null;
    allowanceChecks += 1;
    return allowanceChecks === 1
      ? { status: 503, body: { error: 'temporarily_unavailable' } }
      : { body: { mode: 'limited', remaining: 1, limit: 2, resetsOn: '2027-01-01' } };
  });
  await page.goto('/');
  await openFromMenu(page, 'ride');

  const join = page.locator('#joinRideForm button[type="submit"]');
  const start = page.locator('#createRideBtn');
  await expect(page.locator('#rideHostAllowance')).toContainText('Couldn’t check hosting allowance');
  await expect(start).toHaveAccessibleDescription(/Couldn’t check hosting allowance/);
  await expect(page.locator('#rideHostAllowanceRetry')).toBeVisible();
  await expect(join).toBeVisible();
  await expect(start).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('short-phone-ride.png'), animations: 'disabled' });
  await expect(join).toBeInViewport({ ratio: 1 });
  await expect(start).toBeInViewport({ ratio: 1 });
  for (const action of [join, start]) expect((await action.boundingBox()).height).toBeGreaterThanOrEqual(44);
  await expect(join).toBeDisabled();
  await page.locator('#rideCode').fill('ABC234');
  await expect(join).toBeEnabled();
  await page.locator('#rideHostAllowanceRetry').click();
  await expect(page.locator('#rideHostAllowance')).toContainText('1 of 2 Free rides left to host');
  await expect(page.locator('#rideHostAllowanceRetry')).toBeHidden();
});

test('short-phone menu places destinations before empty ride history', async ({ page }, testInfo) => {
  await mockAuthenticatedApi(page, 'stationary');
  await page.goto('/');
  await page.locator('#mapAvatarButton').click();
  await expect(page.locator('#appMenuStatsEmpty')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('short-phone-menu.png'), animations: 'disabled' });
  const summary = page.locator('#appMenuStatsHeading');
  const destinations = page.locator('.app-menu-navigation');
  expect(await destinations.evaluate((node) => {
    const summary = node.ownerDocument.getElementById('appMenuStatsHeading');
    return Boolean(node.compareDocumentPosition(summary) & node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  const routes = page.locator('#appMenu [data-menu-nav="routes"]');
  await expect(routes).toBeInViewport({ ratio: 1 });
  expect((await routes.boundingBox()).y).toBeLessThan((await summary.boundingBox()).y);
});

function luminance(color) {
  const channels = color.match(/[0-9.]+/g).slice(0, 3).map(Number)
    .map((c) => c / 255).map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

test('sign-in action has readable contrast and account controls have finger-sized targets', async ({ page }, testInfo) => {
  await page.goto('/');
  const submit = page.locator('#loginSubmit');
  await expect(submit).toBeVisible();
  await expect(page.locator('#launchSplash, #authSplash').filter({ visible: true })).toHaveCount(0);
  await submit.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('short-phone-signin.png'), animations: 'disabled' });

  const { ink, stops } = await submit.evaluate((node) => {
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    return { ink: style.color, stops: style.backgroundImage.match(/rgb\([^)]*\)/g) ?? [style.backgroundColor] };
  });
  const ratios = stops.map((background) => {
    const [dark, light] = [luminance(ink), luminance(background)].sort((a, b) => a - b);
    return (light + 0.05) / (dark + 0.05);
  });
  expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5);
  for (const selector of ['#loginSubmit', '#forgotPasswordBtn', '#createAccountLink', '[data-password-toggle="loginPassword"]']) {
    const box = await page.locator(selector).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
});
