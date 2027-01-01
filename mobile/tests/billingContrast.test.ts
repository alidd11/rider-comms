import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const palette = JSON.parse(readFileSync(new URL('../../shared/src/brandPalette.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>;
const screen = readFileSync(new URL('../src/screens/BillingScreen.tsx', import.meta.url), 'utf8');

function luminance(hex: string): number {
  const components = hex.slice(1).match(/../g)!.map((pair) => Number.parseInt(pair, 16) / 255);
  const linear = components.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('billing pairs filled controls, Current markers and disabled states with the right colour tokens', () => {
  assert.match(screen, /primaryButtonText: \{[^}]*color: colors\.accentText/);
  assert.match(screen, /primaryButtonPressed: \{[^}]*backgroundColor: colors\.accentPressed/);
  assert.match(screen, /currentButton: \{ backgroundColor: colors\.accentSoft \}/);
  assert.match(screen, /currentButtonText: \{[^}]*color: colors\.accentInk/);
  assert.match(screen, /buttonDisabled: \{ backgroundColor: colors\.surfaceRaised \}/);
  assert.match(screen, /disabled \? styles\.secondaryButtonText : styles\.primaryButtonText/);
});

test('billing text remains legible in light and dark appearance', () => {
  for (const [appearance, colors] of Object.entries(palette)) {
    for (const [foreground, background] of [
      ['accentText', 'accent'],
      ['accentText', 'accentPressed'],
      ['accentInk', 'accentSoft'],
      ['accentInk', 'surface'],
      ['accentInk', 'surfaceRaised'],
      ['textPrimary', 'surface'],
      ['textSecondary', 'surfaceRaised'],
      ['textPrimary', 'surfaceRaised'],
      ['textMuted', 'background'],
      ['textSecondary', 'surface'],
    ]) {
      assert.ok(contrast(colors[foreground]!, colors[background]!) >= 4.5, `${appearance} ${foreground} on ${background}`);
    }
  }
});


test('profile save feedback uses the checked palette pairs without reducing label opacity', () => {
  const settings = readFileSync(new URL('../src/screens/SettingsScreen.tsx', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../src/screens/SettingsScreen.styles.ts', import.meta.url), 'utf8');
  assert.match(settings, /saveDisabled \? styles\.myProfileEditSaving : pressed && styles\.myProfileEditPressed/);
  assert.match(settings, /styles\.myProfileEditText, saveDisabled && styles\.myProfileEditSavingText/);
  assert.match(styles, /myProfileEditPressed: \{ backgroundColor: colors\.accentPressed \}/);
  assert.match(styles, /myProfileEditSaving: \{ backgroundColor: colors\.surfaceRaised \}/);
  assert.match(styles, /myProfileEditSavingText: \{ color: colors\.textSecondary \}/);
});
