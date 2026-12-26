import { expect, test } from '@playwright/test';

test('the retired Rider browser root, assets and service worker are absent', async ({ request }) => {
  for (const path of ['/', '/index.html', '/app.js', '/manifest.json', '/sw.js', '/map-beta/', '/map-beta/index.html', '/?verifyToken=fixture', '/?resetToken=fixture']) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(404);
    expect(response.headers().location, path).toBeUndefined();
  }
});

test('retained public rehearsal links and Staff install manifest still work', async ({ page, request }) => {
  await page.goto('/support.html');
  await expect(page.getByRole('link', { name: 'Rider Comms', exact: true }).first())
    .toHaveAttribute('href', 'https://btslabs.co.uk/apps/rider-comms/');
  for (const path of ['/privacy.html', '/terms.html', '/guidelines.html', '/staff/', '/staff/manifest.json', '/staff/sw.js']) {
    expect((await request.get(path)).ok(), path).toBe(true);
  }
});
