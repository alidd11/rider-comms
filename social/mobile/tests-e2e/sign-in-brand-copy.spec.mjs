import { expect, test } from '@playwright/test';
import { URL } from 'node:url';

test('Social. sign-in keeps one descriptive line and readable account actions at 320px', async ({ page, baseURL }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 720 });
  const origin = new URL(baseURL).origin;
  await page.route('**/*', (route) => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.goto('/');

  const hero = page.getByTestId('social-auth-hero');
  const wordmark = hero.getByTestId('social-auth-wordmark');
  const description = hero.getByText('Share your ride photos and videos.', { exact: true });
  await expect(wordmark).toHaveText('Social.');
  await expect(description).toBeVisible();
  await expect(hero.getByText('Made for the ride.', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New to Rider Social?', { exact: true })).toHaveCount(0);
  await expect(page.getByText('New here?', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeVisible();

  const [heroBox, wordmarkBox, descriptionBox] = await Promise.all([
    hero.boundingBox(), wordmark.boundingBox(), description.boundingBox(),
  ]);
  expect(descriptionBox.y).toBeGreaterThan(wordmarkBox.y + wordmarkBox.height);
  expect(descriptionBox.y + descriptionBox.height).toBeLessThanOrEqual(heroBox.y + heroBox.height);
  expect(descriptionBox.x + descriptionBox.width).toBeLessThanOrEqual(heroBox.x + heroBox.width);

  const lineCount = await description.evaluate((node) =>
    node.getBoundingClientRect().height / Number.parseFloat(node.ownerDocument.defaultView.getComputedStyle(node).lineHeight));
  expect(lineCount).toBeLessThanOrEqual(1.05);

  const path = testInfo.outputPath('social-sign-in-320.png');
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach('Social. sign-in at 320 CSS px', { path, contentType: 'image/png' });
});
