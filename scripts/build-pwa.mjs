import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve('docs');
const args = process.argv.slice(2);
const brandedStaffOnly = args.length === 1 && args[0] === '--branded-staff';
const brandedPartnersOnly = args.length === 1 && args[0] === '--branded-partners';
if (args.length && !brandedStaffOnly && !brandedPartnersOnly) throw new Error('Unknown web build option');
const destination = resolve(brandedStaffOnly ? 'dist/branded-staff' : brandedPartnersOnly ? 'dist/branded-partners' : 'dist/pwa');

await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });
if (brandedPartnersOnly) {
  await cp(resolve(source, 'partners'), resolve(destination, 'partners'), { recursive: true });
  console.log('Built the existing partner application for the branded website');
  process.exit(0);
}

// Publish only the explicitly retained Staff and public support files.
const publicFiles = brandedStaffOnly ? ['admin.css', 'admin.js'] : [
  'admin.html', 'admin.css', 'admin.js', 'moderation.html',
  'privacy.html', 'terms.html', 'guidelines.html', 'support.html', 'legal.css',
];
await Promise.all(publicFiles.map((file) => cp(resolve(source, file), resolve(destination, file))));
if (!brandedStaffOnly) {
  await cp(resolve(source, 'rider-web-retirement-sw.js'), resolve(destination, 'sw.js'));
}
// Staff retains an independent worker and manifest during the Pages cutover.
await cp(resolve(source, 'staff'), resolve(destination, 'staff'), { recursive: true });
for (const dir of brandedStaffOnly ? ['icons', 'fonts'] : ['partners', 'icons', 'fonts']) {
  await cp(resolve(source, dir), resolve(destination, dir), { recursive: true });
}
// Version the Staff service worker when its shell changes. Its scope and
// cache namespace stay independent of the Rider Comms main PWA.
const staffWorkerPath = resolve(destination, 'staff', 'sw.js');
const staffVersion = createHash('sha256')
  .update(await readFile(resolve(destination, 'staff', 'index.html')))
  .update(await readFile(resolve(destination, 'staff', 'manifest.json')))
  .update(await readFile(resolve(destination, 'admin.css')))
  .update(await readFile(resolve(destination, 'admin.js')))
  .digest('hex').slice(0, 10);
await writeFile(staffWorkerPath, (await readFile(staffWorkerPath, 'utf8'))
  .replace(/rider-comms-staff-v[\w-]+/, `rider-comms-staff-v${staffVersion}`));
const staffHtml = await readFile(resolve(destination, 'staff', 'index.html'), 'utf8');
if (!staffHtml.includes('href="./manifest.json"') || !staffHtml.includes('src="../admin.js"')) {
  throw new Error('Staff install shell must reference its own manifest and the shared admin client');
}
const { transform } = await import('esbuild');
const minified = brandedStaffOnly ? ['admin.js', 'admin.css'] : ['admin.js', 'admin.css', 'legal.css'];
await Promise.all(minified.map(async (file) => {
  const path = resolve(destination, file);
  const { code } = await transform(await readFile(path, 'utf8'), {
    loader: file.endsWith('.css') ? 'css' : 'js',
    minify: true,
    legalComments: 'none',
    define: file === 'admin.js' ? { BRANDED_STAFF_ONLY: JSON.stringify(brandedStaffOnly) } : undefined,
  });
  await writeFile(path, code);
}));

console.log(`Built web bundle at ${destination}`);
