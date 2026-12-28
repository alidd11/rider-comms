import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const native = readFileSync(new URL('../src/screens/MenuScreen.tsx', import.meta.url), 'utf8');

test('Menu stays fixed when content fits but never traps short-screen accessibility users', () => {
  assert.match(native, /scrollEnabled=\{menuNeedsScroll\}/);
  assert.match(native, /menuContentHeight > menuHeight \+ StyleSheet\.hairlineWidth/);
  assert.match(native, /onContentSizeChange=/);
  assert.match(native, /minHeight: 50/);
});

test('Ride stats report the bounded account recent-ride scope on native', () => {
  assert.match(native, /Recent rides/);
    assert.match(native, /Recent ride totals/);
  assert.doesNotMatch(native, /Last 10 · this device|>Saved on this device<|recent rides, saved on this device/);
  assert.match(native, /accessibilityLabel="Recent rides, latest ten"/);
  assert.doesNotMatch(native, /historyExpanded|Show recent rides|Hide recent rides/);
});
