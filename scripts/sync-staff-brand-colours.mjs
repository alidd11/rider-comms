import { readFile, writeFile } from 'node:fs/promises';

const BRAND_START = '/* BRAND COLOURS: generated from shared/src/brandPalette.json by `node scripts/sync-staff-brand-colours.mjs`. Do not edit here. */';
const BRAND_END = '/* END BRAND COLOURS */';
const palette = JSON.parse(await readFile(new URL('../shared/src/brandPalette.json', import.meta.url), 'utf8'));

// The staff dashboard (docs/admin.css) uses the same palette under its own
// variable names; status tints like --danger-soft stay in admin.css.
const ADMIN_VARS = {
  '--bg': 'background', '--surface': 'surface', '--surface-2': 'surfaceRaised', '--border': 'border',
  '--border-strong': 'border', '--fg': 'textPrimary', '--fg-2': 'textSecondary', '--muted-fg': 'textMuted',
  '--accent': 'accentInk', '--accent-soft': 'accentSoft', '--chart-1': 'accent', '--success': 'success',
  '--danger': 'danger', '--warning': 'warning',
};
const adminDeclarations = (scheme) => Object.entries(ADMIN_VARS)
  .map(([name, token]) => `${name}:${palette[scheme][token].toLowerCase()}`).join(';');
const adminBrandBlock = `${BRAND_START}\n:root{${adminDeclarations('light')}}\n` +
  `@media(prefers-color-scheme:dark){:root{${adminDeclarations('dark')}}}\n${BRAND_END}`;
const adminTarget = new URL('../docs/admin.css', import.meta.url);
const adminCss = await readFile(adminTarget, 'utf8');
const adminStart = adminCss.indexOf(BRAND_START);
const adminEnd = adminCss.indexOf(BRAND_END);
if (adminStart < 0 || adminEnd < adminStart) throw new Error('docs/admin.css is missing its brand colour block');
const brandedAdminCss = adminCss.slice(0, adminStart) + adminBrandBlock + adminCss.slice(adminEnd + BRAND_END.length);

if (process.argv.includes('--check')) {
  if (adminCss !== brandedAdminCss) {
    throw new Error('Run node scripts/sync-staff-brand-colours.mjs to update Staff Hub brand colours');
  }
} else {
  await writeFile(adminTarget, brandedAdminCss);
}
