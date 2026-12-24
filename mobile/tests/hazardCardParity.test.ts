import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const [nativeCard, nativeMap] = await Promise.all([
  readFile(new URL('../src/components/HazardDetailCard.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/screens/MapScreen.tsx', import.meta.url), 'utf8'),
]);

for (const label of ['Still there', 'Gone']) {
  assert.match(nativeCard, new RegExp(label), `native hazard card missing ${label}`);
}

assert.match(nativeMap, /<HazardDetailCard/, 'native map must render the focused hazard card');
assert.match(nativeMap, /selectedDestination && !selectedHazard/, 'native destination card must yield to a focused hazard');
assert.match(nativeCard, /minHeight: MIN_TOUCH_TARGET/, 'native hazard vote controls must preserve rider-friendly tap targets');
assert.match(nativeCard, /hazardAgeLabel/, 'native hazard card must expose report age');

console.log('Hazard detail card native contract valid');
