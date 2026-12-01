// A saved session at launch when the server can't be reached: the rider
// still gets the app, and the session is checked again in the background.
import { expect, test } from '@playwright/test';
import { RIDER_ID, mockAuthenticatedApi } from './helpers.js';

test('PWA opens with the saved session when the server is down at launch, then checks it again', async ({ page }) => {
  let identityCalls = 0;
  await mockAuthenticatedApi(page, 'stationary', async ({ url }) => {
    if (url.pathname !== '/auth/me') return null;
    identityCalls += 1;
    if (identityCalls === 1) return { status: 503, body: { error: 'unavailable' } };
    return { body: { riderId: RIDER_ID, emailVerified: false, termsAccepted: true } };
  });
  await page.goto('/');
  await expect(page.locator('#app')).toBeVisible();
  await expect(page.locator('#authScreen')).toBeHidden();

  // The background check reaches the server and saves its newer answer.
  await expect.poll(() => identityCalls, { timeout: 10_000 }).toBe(2);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('rider-comms-session-v1') || '{}').emailVerified)).toBe(false);
  await expect(page.locator('#app')).toBeVisible();
});

test('PWA asks to sign in again when the server gives a definite answer about the saved session', async ({ page }) => {
  await mockAuthenticatedApi(page, 'stationary', async ({ url }) => (
    url.pathname === '/auth/me' ? { status: 403, body: { error: 'forbidden' } } : null
  ));
  await page.goto('/');
  await expect(page.locator('#authScreen')).toBeVisible();
  await expect(page.locator('#authNotice')).toHaveText('Your saved session couldn’t be checked. Sign in again.');
});
