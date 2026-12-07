import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { navigationLiveActivityContent, rideLiveActivityContent } from '../src/navigationLiveActivity.ts';

const require = createRequire(import.meta.url);
const { patchWidget, patchGeneratedWidget } = require('../plugins/withCompactNavigationIsland.cjs') as {
  patchWidget: (source: string) => string;
  patchGeneratedWidget: (projectRoot: string) => Promise<void>;
};
const upstreamTemplate = join(dirname(require.resolve('expo-live-activity/package.json')), 'ios-files/LiveActivityWidget.swift');

test('compact Island adds distance and a minimal icon without replacing expanded/Lock Screen views', async () => {
  const upstream = await readFile(upstreamTemplate, 'utf8');
  const compactStart = upstream.indexOf('      } compactLeading: {');
  assert.ok(compactStart >= 0);
  const generated = patchWidget(upstream);
  assert.equal(generated.slice(0, compactStart), upstream.slice(0, compactStart));
  assert.match(generated, /compactTrailing: \{\s+if !compactLocationUnavailable\(context\), let distance = compactTurnDistance/);
  assert.match(generated, /minimal: \{\s+compactSymbol/);
  assert.match(generated, /guard state\.progress != nil/);
  assert.match(generated, /context\.isStale \|\| context\.state\.title == "GPS unavailable"/);
  assert.match(generated, /location\.slash/);
  assert.equal(patchWidget(generated), generated, 'applying the config plugin twice does not duplicate code');
  assert.throws(() => patchWidget(upstream.replace('} compactTrailing: {', '} moved: {')), /widget template changed/);
});

test('generated widget is patched without altering upstream files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'rider-island-'));
  try {
    const extension = join(directory, 'LiveActivity');
    await mkdir(extension);
    const upstream = await readFile(upstreamTemplate, 'utf8');
    const generatedPath = join(extension, 'LiveActivityWidget.swift');
    await writeFile(generatedPath, upstream);
    await patchGeneratedWidget(directory);
    assert.equal(await readFile(generatedPath, 'utf8'), patchWidget(upstream));
    assert.equal(await readFile(upstreamTemplate, 'utf8'), upstream);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('navigation publishes a distance-prefixed title; a group ride supplies no progress', () => {
  const nav = navigationLiveActivityContent({
    maneuver: 'turn-right',
    distanceLabel: '0.3 mi',
    instruction: 'Turn right onto Abbey Road',
    arrivalLabel: '12:30',
    progress: 0.3,
  });
  assert.equal(nav.title.split(' · ')[0], '0.3 mi');
  assert.equal(nav.dynamicIslandImageName, 'nav_right');
  assert.ok(nav.progressBar);
  const ride = rideLiveActivityContent({ riderCount: 2 });
  assert.equal(ride.progressBar, undefined);
  assert.equal(ride.dynamicIslandImageName, 'ride_group');
});
