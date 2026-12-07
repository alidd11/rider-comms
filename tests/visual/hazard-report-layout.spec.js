import { expect, test } from '@playwright/test';
import { mockAuthenticatedApi } from './helpers.js';

test('parked road-report sheet shows six readable choices and a reachable close control @viewport', async ({ page }, testInfo) => {
  let reportRequests = 0;
  await mockAuthenticatedApi(page, 'stationary', ({ request, url }) => {
    if (url.pathname === '/hazards' && request.method() === 'POST') {
      reportRequests += 1;
      return { status: 409, body: { error: 'fixture_submission_not_expected' } };
    }
    return null;
  });
  await page.goto('/');
  await page.locator('#reportHazardBtn').click();
  const sheet = page.getByRole('dialog', { name: 'Report on the road' });
  await expect(sheet).toBeVisible();
  const tiles = sheet.locator('[data-hazard-type]');
  await expect(tiles).toHaveText([
    'Police', 'Hidden police', 'Police checkpoint', 'Mobile speed camera', 'Accident', 'Road closure',
  ]);
  await expect(sheet.locator('#hazardAutoClose')).toContainText('Closes in');
  const close = sheet.getByRole('button', { name: 'Close', exact: true });
  await expect(close).toBeInViewport();
  for (let index = 0; index < await tiles.count(); index++) {
    const tile = tiles.nth(index);
    await expect(tile).toBeVisible();
    if (await page.evaluate(() => innerHeight > 480)) await expect(tile).toBeInViewport({ ratio: 0.95 });
    const fits = await tile.evaluate((node) => {
      const label = node.querySelector('span');
      const box = node.getBoundingClientRect();
      return box.width >= 48 && box.height >= 48 && label.scrollWidth <= label.clientWidth + 1;
    });
    expect(fits).toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath('parked-hazard-sheet.png'), animations: 'disabled' });
  await close.click();
  await expect(sheet).toBeHidden();
  expect(reportRequests).toBe(0);
});
