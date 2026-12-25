import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const [screen, styles, statusBar, config] = await Promise.all([
  readFile(new URL('../src/screens/MapScreen.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../src/screens/MapScreen.styles.ts', import.meta.url), 'utf8'),
  readFile(new URL('../src/screens/useIosMapStatusBar.ts', import.meta.url), 'utf8'),
  readFile(new URL('../app.json', import.meta.url), 'utf8'),
]);

test('the browsing map reaches behind the status bar without an opaque surface', () => {
  assert.match(styles, /map: \{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 \}/);
  assert.doesNotMatch(screen, /map-status-bar-surface|height:\s*insets\.top,\s*backgroundColor/);
  assert.match(screen, /useIosMapStatusBar\(rootNavigation, mapFocused, mapChromeNight, iosGuidance\)/);
  assert.match(statusBar, /statusBarStyle: darkMap \|\| guidance \? 'light' : 'auto'/);
  assert.equal(JSON.parse(config).expo.ios.infoPlist.UIViewControllerBasedStatusBarAppearance, true);
  assert.match(screen, /const mapChromeNight = Platform.OS === 'ios' && segment === 'public' && mapIsDark;/);
});

test('map controls still start below the iPhone top inset', () => {
  assert.match(screen, /const mapHeaderTop = insets\.top \+ spacing\.sm;/);
  assert.match(screen, /pointerEvents="box-none" style=\{\[styles\.searchSlot, styles\.searchRow, inlineMapWarnings && styles\.mapHeaderAboveNotice, \{ top: mapHeaderTop \}/);
});
