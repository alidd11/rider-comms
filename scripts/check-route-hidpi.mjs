import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [routeImages, nativeBrowser] = await Promise.all([
  readFile(new URL('../mobile/src/routes/routeImages.ts', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/routes/CuratedRouteBrowser.tsx', import.meta.url), 'utf8'),
  readFile(new URL('./build-pwa.mjs', import.meta.url), 'utf8'),
]);

assert.match(routeImages, /ROUTE_CARD_IMAGE_FALLBACK_WIDTH = 640/);
assert.match(routeImages, /ROUTE_CARD_IMAGE_MAX_WIDTH = 1280/);
assert.match(routeImages, /Math\.ceil\(safeLogicalWidth \* safePixelRatio\)/);

assert.match(nativeBrowser, /PixelRatio\.get\(\)/);
assert.match(nativeBrowser, /Image\.prefetch\(highResolutionUri\)/);
assert.match(nativeBrowser, /fadeDuration=\{0\}/);
assert.match(nativeBrowser, /routeCardImageSource\(route\.id\)/);



console.log('Route HiDPI checks passed');
