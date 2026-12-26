import assert from 'node:assert/strict';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const path = process.argv[2];

const retiredSourcePaths = [
  'app', 'app.css', 'app.js', 'index.html', 'manifest.json', 'sw.js', 'rider-web-retirement-sw.js', 'map-beta',
  'config.js', 'routes.css', 'routes.js', 'avatar-system.js', 'navigation-road-events.js',
  'navigation-guidance.js', 'navigation-camera.js', 'navigation-puck.js',
  'voice-activity.js', 'position-interpolation.js', 'movement-safety.js', 'message-state.js',
  'assets/hero', 'assets/routes/cards',
];
for (const name of retiredSourcePaths) {
  await assert.rejects(lstat(new URL(`../docs/${name}`, import.meta.url)), { code: 'ENOENT' },
    `Retired Rider web source must be absent: ${name}`);
}

if (path) {
  const allowed = ['admin.css', 'admin.html', 'admin.js', 'fonts', 'guidelines.html', 'icons',
    'legal.css', 'moderation.html', 'partners', 'privacy.html', 'staff', 'support.html', 'terms.html'];
  assert.deepEqual((await readdir(path)).sort(), allowed, 'Only explicitly allowed Staff/public fixtures may be built');
  const required = [
    'staff/index.html', 'staff/manifest.json', 'staff/sw.js', 'partners/index.html',
    'fonts/InterVariable.woff2', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  ];
  for (const file of required) assert.ok((await readFile(resolve(path, file))).length > 0, `Missing or empty public asset: ${file}`);
  for (const file of ['privacy.html', 'terms.html', 'guidelines.html', 'support.html']) {
    const page = await readFile(resolve(path, file), 'utf8');
    assert.match(page, /class="brand" href="https:\/\/btslabs\.co\.uk\/apps\/rider-comms\/"/,
      `The brand link in ${file} must point to the public product page`);
    assert.doesNotMatch(page, /href="(?:\.\/|index\.html|https:\/\/alidd11\.github\.io\/rider-comms\/)(?:[?#][^"]*)?"/,
      `${file} must not link to the retired root`);
  }
  const staff = JSON.parse(await readFile(resolve(path, 'staff', 'manifest.json'), 'utf8'));
  assert.equal(staff.scope, './', 'Staff retains a dedicated install scope');
  const staffWorker = await readFile(resolve(path, 'staff', 'sw.js'), 'utf8');
  assert.match(staffWorker, /rider-comms-staff-v[a-f0-9]{10}/, 'Staff keeps versioned cache isolation');
  await assert.rejects(readFile(resolve(path, 'map-beta', 'index.html')), { code: 'ENOENT' },
    'The retired browser Map launcher must not be published');
}
console.log('Rider web retirement and retained Staff/public fixture checks passed');
