import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { navigationLiveActivityContent, rideLiveActivityContent } from '../src/navigationLiveActivity.ts';
import { formatNavigationDistance } from '../../shared/src/navigationGuidance.ts';

const require = createRequire(import.meta.url);
const compactPlugin = require('../plugins/withCompactNavigationIsland.cjs');
const { patchWidget, patchExpandedIsland, patchLockScreenView, patchGeneratedWidget } = compactPlugin as {
  patchWidget: (source: string) => string;
  patchExpandedIsland: (source: string) => string;
  patchLockScreenView: (source: string) => string;
  patchGeneratedWidget: (projectRoot: string) => Promise<void>;
};
const upstreamTemplate = join(dirname(require.resolve('expo-live-activity/package.json')), 'ios-files/LiveActivityWidget.swift');

const upstreamView = join(dirname(upstreamTemplate), 'LiveActivityView.swift');

test('compact Island adds distance and a minimal icon without replacing expanded/Lock Screen views', async () => {
  const upstream = await readFile(upstreamTemplate, 'utf8');
  const compactStart = upstream.indexOf('      } compactLeading: {');
  assert.ok(compactStart >= 0);
  const generated = patchWidget(upstream);
  assert.equal(generated.slice(0, compactStart), upstream.slice(0, compactStart));
  assert.match(generated, /compactTrailing: \{\s+if !compactLocationUnavailable\(context\), let distance = compactTurnDistance/);
  assert.match(generated, /minimal: \{\s+compactSymbol/);
  assert.doesNotMatch(generated, /state\.progress/);
  assert.match(generated, /state\.title\.firstIndex\(of: "·"\)/);
  assert.match(generated, /split\(whereSeparator: \{ \$0\.isWhitespace \}\)/);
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
    const view = await readFile(upstreamView, 'utf8');
    const viewPath = join(extension, 'LiveActivityView.swift');
    await writeFile(generatedPath, upstream);
    await writeFile(viewPath, view);
    const registered = compactPlugin({ name: 'fixture', slug: 'fixture' });
    assert.equal(typeof registered.mods.ios.finalized, 'function');
    const result = await registered.mods.ios.finalized({
      ...registered, modRequest: { platformProjectRoot: directory },
    });
    assert.equal(result.name, 'fixture');
    await patchGeneratedWidget(directory); // repeated application remains idempotent
    assert.equal(await readFile(generatedPath, 'utf8'), patchExpandedIsland(patchWidget(upstream)));
    assert.equal(await readFile(upstreamTemplate, 'utf8'), upstream);
    assert.equal(await readFile(viewPath, 'utf8'), patchLockScreenView(view));
    assert.equal(await readFile(upstreamView, 'utf8'), view);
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

test('compact distance validates actual native labels without progress or route text', async () => {
  const generated = patchWidget(await readFile(upstreamTemplate, 'utf8'));
  const patternSource = generated.match(/of: "(\^[^"\n]+)", options: \.regularExpression/)?.[1];
  assert.ok(patternSource);
  const pattern = new RegExp(patternSource);
  const parse = (title: string) => {
    const separator = title.indexOf('·');
    if (separator < 0) return null;
    const prefix = title.slice(0, separator).trim().split(/\s+/).join(' ');
    return pattern.test(prefix) ? prefix : null;
  };
  for (const [metres, unit] of [[128, 'mi'], [480, 'mi'], [128, 'km'], [1030, 'km'], [12000, 'km']] as const) {
    const distanceLabel = formatNavigationDistance(metres, unit);
    const title = `${distanceLabel} · Turn right onto Abbey Road`;
    assert.equal(parse(title), distanceLabel);
  }
  assert.equal(parse('  420\u00a0ft\t·Turn right'), '420 ft');
  assert.equal(parse(rideLiveActivityContent({ riderCount: 2 }).title), null);
  assert.equal(parse('GPS unavailable'), null);
  assert.equal(parse('12 High Street · 420 ft'), null);
  assert.equal(parse('420 ft to Abbey Road · Turn right'), null);
  assert.equal(parse('420ft · Turn right'), null);
});

test('fixed-width leading icons cannot claim extra space in the Lock Screen row', async () => {
  const upstream = await readFile(upstreamView, 'utf8');
  const generated = patchLockScreenView(upstream);
  assert.match(generated, /if let width = attributes.imageWidth, width > 0, attributes.imageWidthPercent == nil \{\s+alignedImage\(imageName: imageName\)\s+\.frame\(width: CGFloat\(width\)\)\s+\.accessibilityHidden\(true\)/);
  const titleStart = '          VStack(alignment: .leading, spacing: 2)';
  assert.equal(generated.slice(generated.indexOf(titleStart)), upstream.slice(upstream.indexOf(titleStart)));
  assert.equal(patchLockScreenView(generated), generated);
  assert.throws(() => patchLockScreenView(upstream.replace('if hasImage, isLeftImage', 'if changedLayout')), /view template changed/);
});

test('the expanded Island ring-fences its icon and never repeats a stale turn or ETA', async () => {
  const compact = patchWidget(await readFile(upstreamTemplate, 'utf8'));
  const generated = patchExpandedIsland(compact);
  assert.match(generated, /title: compactLocationUnavailable\(context\) \? "GPS unavailable" : context.state.title/);
  assert.match(generated, /subtitle: compactLocationUnavailable\(context\) \? "Open Rider Comms to check navigation" : context.state.subtitle/);
  assert.match(generated, /if !compactLocationUnavailable\(context\), let imageName = context.state.imageName \{\s+dynamicIslandExpandedTrailing\(imageName: imageName\)\s+\.frame\(width: 36, height: 36\)/);
  const marker = '      } compactLeading: {';
  assert.equal(generated.slice(generated.indexOf(marker)), compact.slice(compact.indexOf(marker)));
  assert.equal(patchExpandedIsland(generated), generated);
  assert.throws(() => patchExpandedIsland(compact.replace('if let imageName = context.state.imageName', 'if changedLayout')), /widget template changed/);
});
