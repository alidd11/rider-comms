import assert from 'node:assert/strict';
import { lstat, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';

const path = process.argv[2];
const worker = new URL('../docs/rider-web-retirement-sw.js', import.meta.url);
const workerSource = await readFile(path ? resolve(path, 'sw.js') : worker, 'utf8');

const retiredSourcePaths = [
  'app', 'app.css', 'app.js', 'index.html', 'manifest.json', 'sw.js',
  'config.js', 'routes.css', 'routes.js', 'avatar-system.js', 'navigation-road-events.js',
  'navigation-guidance.js', 'navigation-camera.js', 'navigation-puck.js',
  'voice-activity.js', 'position-interpolation.js', 'movement-safety.js', 'message-state.js',
  'assets/hero', 'assets/routes/cards',
];
for (const name of retiredSourcePaths) {
  await assert.rejects(lstat(new URL(`../docs/${name}`, import.meta.url)), { code: 'ENOENT' },
    `Retired Rider web source must be absent: ${name}`);
}

async function verifyWorker({ storageError = false } = {}) {
  const handlers = new Map();
  const deleted = [];
  const calls = [];
  runInNewContext(workerSource, {
    self: {
      addEventListener: (type, handler) => handlers.set(type, handler),
      skipWaiting: async () => { calls.push('skipWaiting'); },
      registration: { unregister: async () => { calls.push('unregister'); } },
    },
    caches: {
      keys: async () => ['rider-comms-pwa-v205', 'rider-comms-pwa-v498b29f34a', 'rider-comms-staff-v01',
        'rider-comms-pwa-foreign', 'unrelated-app-cache', 'private-response-cache'],
      delete: async (key) => {
        if (storageError) throw new Error('Cache storage unavailable');
        deleted.push(key);
      },
    },
  });
  assert.deepEqual([...handlers.keys()].sort(), ['activate', 'install'], 'The retiring worker must not intercept requests, claim windows or present push');
  const run = async (type) => {
    let work;
    handlers.get(type)({ waitUntil: (promise) => { work = promise; } });
    assert.ok(work, `${type} must extend its service-worker lifetime`);
    await work;
  };
  await run('install');
  if (storageError) {
    await assert.rejects(run('activate'), /Cache storage unavailable/);
  } else {
    await run('activate');
    assert.deepEqual(deleted, ['rider-comms-pwa-v205', 'rider-comms-pwa-v498b29f34a']);
  }
  assert.deepEqual(calls, ['skipWaiting', 'unregister'], 'Clean up the old rider registration even if cache deletion fails');
}
await verifyWorker();
await verifyWorker({ storageError: true });

if (path) {
  const allowed = ['admin.css', 'admin.html', 'admin.js', 'fonts', 'guidelines.html', 'icons',
    'legal.css', 'map-beta', 'moderation.html', 'partners', 'privacy.html', 'staff', 'support.html', 'sw.js', 'terms.html'];
  assert.deepEqual((await readdir(path)).sort(), allowed, 'Only explicitly allowed Staff/public files may deploy');
  const required = [
    'staff/index.html', 'staff/manifest.json', 'staff/sw.js', 'partners/index.html', 'map-beta/index.html',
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
  const beta = await readFile(resolve(path, 'map-beta', 'index.html'), 'utf8');
  assert.deepEqual(await readdir(resolve(path, 'map-beta')), ['index.html'], 'Map beta must publish only the trusted document');
  assert.ok(beta.includes('sandbox="allow-scripts"') && !beta.includes('__RIDER_MAPS_'), 'Retain native map-beta launcher sandbox');
}
console.log('Rider web retirement, cache isolation and Staff/public Pages checks passed');
