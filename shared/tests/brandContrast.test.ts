import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const palette = JSON.parse(readFileSync(new URL('../src/brandPalette.json', import.meta.url), 'utf8')) as Record<string, Record<string, string>>;

function luminance(hex: string): number {
  assert.match(hex, /^#[\da-f]{6}$/i);
  const rgb = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  return rgb.reduce((sum, value, i) => sum + [0.2126, 0.7152, 0.0722][i]! *
    (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4), 0);
}

it('keeps normal-size semantic foregrounds readable across the shared theme surfaces', () => {
  const foregrounds = ['textPrimary', 'textSecondary', 'textMuted', 'accentInk', 'warning', 'success', 'danger'];
  const surfaces = ['background', 'backgroundElevated', 'surface', 'surfaceRaised', 'accentSoft'];
  for (const [scheme, colours] of Object.entries(palette)) {
    for (const foreground of foregrounds) {
      for (const surface of surfaces) {
        const a = luminance(colours[foreground]!);
        const b = luminance(colours[surface]!);
        const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        assert.ok(contrast >= 4.5, `${scheme} ${foreground} on ${surface}: ${contrast.toFixed(3)}:1`);
      }
    }
  }
});
