import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const [screen, styles] = await Promise.all([
  readFile(new URL('../src/screens/MapScreen.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/screens/MapScreen.styles.ts', import.meta.url), 'utf8'),
]);

test('the browsing map reaches behind the status bar without an opaque surface', () => {
  assert.match(styles, /map: \{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 \}/);
  assert.doesNotMatch(screen, /map-status-bar-surface|height:\s*insets\.top,\s*backgroundColor/);
  assert.match(screen, /mapFocused && mapChromeNight && !\(activeRoute && currentNavigationStep\) \? <StatusBar barStyle="light-content"/);
  assert.match(screen, /const mapChromeNight = Platform.OS === 'ios' && \(segment === 'public' \|\| lockedForSafety\) && mapIsDark;/);
});

test('map controls still start below the iPhone top inset', () => {
  assert.match(screen, /const mapHeaderTop = insets\.top \+ spacing\.sm;/);
  assert.match(screen, /pointerEvents="box-none" style=\{\[styles\.searchSlot, styles\.searchRow, inlineMapWarnings && styles\.mapHeaderAboveNotice, \{ top: mapHeaderTop \}/);
});
