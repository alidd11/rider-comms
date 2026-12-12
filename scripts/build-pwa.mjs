import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve('docs');
if (process.argv.length !== 2) throw new Error('Unknown Pages build option');
const destination = resolve('dist/pwa');

await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });

// Deploy only the public application shell. Copying the entire docs folder
// previously published internal product specifications alongside the PWA.
const publicFiles = [
  'admin.html', 'admin.css', 'admin.js', 'moderation.html',
  'privacy.html', 'terms.html', 'guidelines.html', 'support.html', 'legal.css',
];
await Promise.all(publicFiles.map((file) => cp(resolve(source, file), resolve(destination, file))));
await cp(resolve(source, 'rider-web-retirement-sw.js'), resolve(destination, 'sw.js'));
// Dedicated Staff PWA, independent worker and manifest. Public Pages also
// keeps legal, support, partners and the trusted (native) map-beta launcher.
await cp(resolve(source, 'staff'), resolve(destination, 'staff'), { recursive: true });
for (const dir of ['partners', 'icons', 'fonts']) {
  await cp(resolve(source, dir), resolve(destination, dir), { recursive: true });
}
// Publish only a trusted launcher. Do not publish an executable third-party
// map document as a top-level page on the authenticated Rider Comms origin.
await mkdir(resolve(destination, 'map-beta'), { recursive: true });
await cp(resolve(source, 'map-beta', 'index.html'), resolve(destination, 'map-beta', 'index.html'));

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
const { transform, build } = await import('esbuild');
const minified = ['admin.js', 'admin.css', 'legal.css'];
await Promise.all(minified.map(async (file) => {
  const path = resolve(destination, file);
  const { code } = await transform(await readFile(path, 'utf8'), {
    loader: file.endsWith('.css') ? 'css' : 'js',
    minify: true,
    legalComments: 'none',
  });
  await writeFile(path, code);
}));

// The standalone /map-beta/ document is a trusted, inert launcher. It does
// not load MapLibre or any third-party JS into its own top-level execution
// context. Instead, it renders a SECOND sandboxed iframe with an opaque
// origin. The native beta uses this retained launcher.
const { outputFiles } = await build({
  entryPoints: [resolve(source, 'map-beta', 'preview.mjs')],
  write: false, bundle: true, format: 'iife', platform: 'browser',
  target: 'es2022', minify: true, legalComments: 'none',
});
const previewScript = outputFiles?.[0]?.text;
if (!previewScript || previewScript.toLowerCase().includes('</script')) {
  throw new Error('Unsafe or empty map preview bundle');
}
const previewTemplate = await readFile(resolve('map-lab/index.html'), 'utf8');
const previewCss = await readFile(resolve('map-lab/preview.css'), 'utf8');
// Source map-lab stays developer-only. Strip its local CSP: the srcdoc inherits
// the verified launcher's CSP, including the exact inline-script SHA-256 hash.
const cspMeta = previewTemplate.split('\n').find((line) => line.includes('<meta http-equiv="Content-Security-Policy"'));
if (!cspMeta) throw new Error('Missing map-lab CSP marker');
let payload = previewTemplate
  .replace(cspMeta + '\n', '')
  .replace('<link rel="stylesheet" href="./preview.css">', `<style>${previewCss}</style>`)
  // Unlike a module, an inline classic script executes as soon as the
  // parser reaches it. Move it after the controls/status DOM so an aborted
  // MapLibre CDN request is handled rather than leaving infinite loading.
  .replace('<script type="module" src="./preview.mjs"></script>', '')
  .replace('</body>', `<script>${previewScript}</script>\n</body>`);
if (payload.includes('./preview.mjs') || payload.includes('http-equiv="Content-Security-Policy"')) {
  throw new Error('Unconverted map preview template');
}
const statusMarkup = payload.indexOf('<output id="status"');
const scriptMarkup = payload.lastIndexOf('<script>');
if (statusMarkup < 0 || scriptMarkup <= statusMarkup) {
  throw new Error('Map beta renderer must execute after the status DOM');
}
// HTML attribute encoding lets the nested srcdoc reconstruct the exact
// bytes; do not let third-party HTML or any user input enter this template.
const escapeAttr = (str) => str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const betaPath = resolve(destination, 'map-beta', 'index.html');
const betaTemplate = await readFile(betaPath, 'utf8');
const wrapperOpen = betaTemplate.indexOf('<script>');
const wrapperClose = betaTemplate.indexOf('</script>', wrapperOpen);
const wrapperScript = wrapperOpen !== -1 && wrapperClose > wrapperOpen
  ? betaTemplate.slice(wrapperOpen + '<script>'.length, wrapperClose) : '';
if (!wrapperScript || !betaTemplate.includes('__RIDER_MAPS_SRCDOC__')) {
  throw new Error('Map beta launcher is missing its controlled script or sandbox placeholder');
}
const hash = (value) => createHash('sha256').update(value).digest('base64');
const betaHtml = betaTemplate
  .replace('__RIDER_MAPS_LAUNCHER_HASH__', hash(wrapperScript))
  .replace('__RIDER_MAPS_PAYLOAD_HASH__', hash(previewScript))
  .replace('__RIDER_MAPS_SRCDOC__', escapeAttr(payload));
if (betaHtml.includes('__RIDER_MAPS_') || !betaHtml.includes('sandbox="allow-scripts"')) {
  throw new Error('Map beta launcher is incompletely isolated');
}
await writeFile(betaPath, betaHtml);
console.log(`Built staff and public Pages at ${destination}`);
