import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const source = resolve('docs');
const flags = process.argv.slice(2);
if (flags.length > 1 || flags.some((flag) => flag !== '--legacy-rider-fixture')) {
  throw new Error('Unknown web build option');
}
const legacyRiderFixture = flags.includes('--legacy-rider-fixture');
// The deployment artifact can never contain the legacy visual-test shell.
const destination = resolve(legacyRiderFixture ? 'dist/pwa-test' : 'dist/pwa');

await rm(destination, { recursive: true, force: true });
await mkdir(destination, { recursive: true });

// Deploy only the public application shell. Copying the entire docs folder
// previously published internal product specifications alongside the PWA.
const publicFiles = [
  'admin.html', 'admin.css', 'admin.js', 'moderation.html',
  'privacy.html', 'terms.html', 'guidelines.html', 'support.html', 'legal.css',
];
const riderFixtureFiles = [
  'index.html', 'app.css', 'app.js', 'avatar-system.js', 'navigation-road-events.js',
  'navigation-guidance.js', 'navigation-camera.js', 'navigation-puck.js', 'voice-activity.js',
  'position-interpolation.js', 'movement-safety.js', 'message-state.js', 'config.js',
  'routes.css', 'routes.js', 'manifest.json', 'sw.js',
];
const files = legacyRiderFixture ? [...publicFiles, ...riderFixtureFiles] : publicFiles;
await Promise.all(files.map((file) => cp(resolve(source, file), resolve(destination, file))));
if (legacyRiderFixture) {
  const configPath = resolve(destination, 'config.js');
  const config = await readFile(configPath, 'utf8');
  await writeFile(configPath, `${config}window.RIDER_COMMS_CONFIG.riderWebApp = window.RIDER_COMMS_CONFIG.riderWebApp ?? true;\n`);
  await cp(resolve(source, 'assets', 'routes', 'cards'), resolve(destination, 'assets', 'routes', 'cards'), { recursive: true });
  await cp(resolve(source, 'assets', 'hero'), resolve(destination, 'assets', 'hero'), { recursive: true });
} else {
  await cp(resolve(source, 'rider-web-retired.html'), resolve(destination, 'index.html'));
  await cp(resolve(source, 'rider-web-retirement-sw.js'), resolve(destination, 'sw.js'));
}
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

if (legacyRiderFixture) {
  // Cache-busting the deployed app.css/app.js used to be a manually-bumped
  // `?v=NN` number in both index.html and sw.js -- easy to forget, and
  // forgetting it means a browser (or the service worker's own Cache
  // Storage) can keep serving stale CSS/JS indefinitely after a deploy,
  // since the request URL never changes. Deriving it from the actual file
  // contents instead means every real content change gets a fresh version
  // automatically; nothing to remember, nothing to get wrong.
  const [rawCss, rawJs, rawAvatarSystem, rawNavigationRoadEvents, rawNavigationGuidance, rawNavigationCamera, rawNavigationPuck, rawVoiceActivity, rawPositionInterpolation, rawMovementSafety, rawMessageState, rawRoutesCss, rawRoutesJs] = await Promise.all([
    readFile(resolve(destination, 'app.css'), 'utf8'),
    readFile(resolve(destination, 'app.js'), 'utf8'),
    readFile(resolve(destination, 'avatar-system.js'), 'utf8'),
    readFile(resolve(destination, 'navigation-road-events.js'), 'utf8'),
    readFile(resolve(destination, 'navigation-guidance.js'), 'utf8'),
    readFile(resolve(destination, 'navigation-camera.js'), 'utf8'),
    readFile(resolve(destination, 'navigation-puck.js'), 'utf8'),
    readFile(resolve(destination, 'voice-activity.js'), 'utf8'),
    readFile(resolve(destination, 'position-interpolation.js'), 'utf8'),
    readFile(resolve(destination, 'movement-safety.js'), 'utf8'),
    readFile(resolve(destination, 'message-state.js'), 'utf8'),
    readFile(resolve(destination, 'routes.css'), 'utf8'),
    readFile(resolve(destination, 'routes.js'), 'utf8'),
  ]);
  const version = createHash('sha256')
    .update(rawCss)
    .update(rawJs)
    .update(rawAvatarSystem)
    .update(rawNavigationRoadEvents)
    .update(rawNavigationGuidance)
    .update(rawNavigationCamera)
    .update(rawNavigationPuck)
    .update(rawVoiceActivity)
    .update(rawPositionInterpolation)
    .update(rawMovementSafety)
    .update(rawMessageState)
    .update(rawRoutesCss)
    .update(rawRoutesJs)
    .digest('hex')
    .slice(0, 10);

  for (const file of ['index.html', 'sw.js']) {
    const path = resolve(destination, file);
    const original = await readFile(path, 'utf8');
    const rewritten = original
      .replace(/\?v=[\w-]+/g, `?v=${version}`)
      .replace(/rider-comms-pwa-v[\w-]+/g, `rider-comms-pwa-v${version}`);
    if (rewritten !== original) await writeFile(path, rewritten);
  }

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
if (legacyRiderFixture) {
  const html = await readFile(resolve(destination, 'index.html'), 'utf8');
  for (const asset of ['app.css', 'config.js', 'avatar-system.js', 'navigation-road-events.js', 'navigation-guidance.js', 'navigation-camera.js', 'navigation-puck.js', 'voice-activity.js', 'position-interpolation.js', 'app.js', 'movement-safety.js', 'message-state.js', 'manifest.json', 'routes.css', 'routes.js']) {
    if (!html.includes(asset)) throw new Error(`PWA shell does not reference ${asset}`);
  }

  // These values control different pieces of real-device system chrome. A
  // mismatch is visible around the status bar/home indicator even though a
  // desktop browser screenshot cannot reproduce it.
  const css = await readFile(resolve(destination, 'app.css'), 'utf8');
  const manifest = JSON.parse(await readFile(resolve(destination, 'manifest.json'), 'utf8'));
  const darkChrome = '#080d10';
  if (manifest.background_color !== darkChrome || manifest.theme_color !== darkChrome) {
    throw new Error(`PWA manifest background_color and theme_color must remain ${darkChrome}`);
  }
  if (!html.includes(`<meta name="theme-color" content="${darkChrome}"`)) {
    throw new Error(`PWA HTML must include the ${darkChrome} dark theme colour`);
  }
  if (!css.includes(`--bg:${darkChrome}`) || !css.includes(`--system-chrome:${darkChrome}`)) {
    throw new Error(`PWA CSS dark page and system-chrome colours must remain ${darkChrome}`);
  }
  // Must match --bg's own light-theme value, not an independent "light
  // mode is white" assumption — that mismatch (chrome white, page content
  // cream) is exactly what left a visible seam in any native browser-chrome
  // gap around the page (status bar, the strip below the safe area) in
  // light mode, on every screen, not just the ones that happened to expose
  // it. See the same reasoning for darkChrome above.
  const lightChrome = '#e9eef0';
  if (!html.includes(`<meta name="theme-color" content="${lightChrome}" media="(prefers-color-scheme: light)">`) ||
      !css.includes(`@media(prefers-color-scheme:light){:root{--system-chrome:${lightChrome}}}`)) {
    throw new Error(`PWA light theme colour and system-chrome surface must remain ${lightChrome}`);
  }
}

// Minify last: the checks above match the readable source text. Riders load
// this over mobile data, and minifying roughly halves app.js. No target is
// set, so syntax is never lowered, and these are classic scripts sharing
// globals, so esbuild keeps their top-level names.
const { transform, build } = await import('esbuild');
const minified = ['admin.js', 'admin.css', 'legal.css', ...(legacyRiderFixture ? [
  'app.js', 'avatar-system.js', 'navigation-road-events.js', 'navigation-guidance.js', 'navigation-camera.js', 'navigation-puck.js', 'voice-activity.js',
  'position-interpolation.js', 'movement-safety.js', 'message-state.js', 'routes.js', 'app.css', 'routes.css',
] : [])];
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
// origin. Both direct-browser (native) and PWA-embedded previews use it.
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
console.log(`Built ${legacyRiderFixture ? 'internal Rider web fixture' : 'staff and public Pages'} at ${destination}`);
