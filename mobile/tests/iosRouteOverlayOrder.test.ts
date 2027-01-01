import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const overlayPlugin = require('../plugins/withIosRouteOverlayOrder.cjs');
const { patchMapKitRouteOverlays } = overlayPlugin;
const packagePath = require.resolve('react-native-maps/package.json');

test('iOS prebuild applies MapKit ordering on both insert and reinsert', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'rider-overlay-order-'));
  try {
    const fixturePackage = join(scratch, 'node_modules', 'react-native-maps');
    const airMaps = join(fixturePackage, 'ios', 'AirMaps');
    await mkdir(join(fixturePackage, 'ios'), { recursive: true });
    await writeFile(join(fixturePackage, 'package.json'), '{"name":"react-native-maps","version":"0.0.0"}');
    await cp(join(dirname(packagePath), 'ios', 'AirMaps'), airMaps, { recursive: true });
    const configResult = overlayPlugin({ name: 'fixture', slug: 'fixture' });
    assert.equal(typeof configResult.mods.ios.dangerous, 'function');
    const result = await configResult.mods.ios.dangerous({
      ...configResult, modRequest: { projectRoot: scratch },
    });
    assert.equal(result.name, 'fixture');
    const source = await readFile(join(airMaps, 'AIRMapPolyline.m'), 'utf8');
    patchMapKitRouteOverlays(airMaps);
    assert.equal(await readFile(join(airMaps, 'AIRMapPolyline.m'), 'utf8'), source);
    const mount = await readFile(join(airMaps, 'AIRMap.mm'), 'utf8');
    const manager = await readFile(join(airMaps, 'AIRMapPolylineManager.m'), 'utf8');
    assert.match(manager, /RCT_EXPORT_VIEW_PROPERTY\(mapKitRouteOrder, NSInteger\)/);
    assert.match(mount, /\[\(AIRMapPolyline \*\)subview addToMap:self\]/);
    assert.match(source, /\[_map removeOverlay:self\];\s*\[self addToMap:_map\];/);
    assert.match(source, /\.mapKitRouteOrder > self\.mapKitRouteOrder\) \{\s*\[map insertOverlay:self belowOverlay:overlay\];/);
    assert.match(source, /\[map overlaysInLevel:MKOverlayLevelAboveLabels\]/);
    assert.match(source, /\[map addOverlay:self level:MKOverlayLevelAboveLabels\]/);
    const config = JSON.parse(await readFile(new URL('../app.json', import.meta.url), 'utf8'));
    assert.ok(config.expo.plugins.includes('./plugins/withIosRouteOverlayOrder.cjs'));
    // An incompatible upstream template must halt prebuild, not silently lose ordering.
    const headerPath = join(airMaps, 'AIRMapPolyline.h');
    await writeFile(headerPath, '// incompatible template');
    assert.throws(() => patchMapKitRouteOverlays(airMaps), /Review the iOS route overlay patch/);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
