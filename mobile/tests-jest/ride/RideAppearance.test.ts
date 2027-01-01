import { darkColors, lightColors } from '../../src/theme';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(offset => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}
function contrast(foreground: string, background: string): number {
  const [low, high] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
  return (high! + 0.05) / (low! + 0.05);
}
test.each([{ name: 'day', palette: lightColors }, { name: 'night', palette: darkColors }])(
  'Ride setup and shared history use readable semantic colours in $name mode',
  ({ palette }) => {
    const pairs = [
      [palette.textPrimary, palette.surface],
      [palette.textSecondary, palette.surface],
      [palette.textPrimary, palette.background],
      [palette.textMuted, palette.background],
      [palette.textSecondary, palette.surfaceRaised],
      [palette.textPrimary, palette.surfaceRaised],
      [palette.textMuted, palette.surfaceRaised],
      [palette.accentInk, palette.surfaceRaised],
      [palette.accentText, palette.accent],
      [palette.accentText, palette.accentPressed],
    ];
    for (const [foreground, background] of pairs) expect(contrast(foreground!, background!)).toBeGreaterThanOrEqual(4.5);
  },
);
