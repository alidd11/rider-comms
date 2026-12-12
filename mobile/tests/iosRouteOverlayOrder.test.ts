import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const { patchMapKitRouteOverlays } = require('../plugins/withIosRouteOverlayOrder.cjs');
const packagePath = require.resolve('react-native-maps/package.json');

test('iOS prebuild applies MapKit ordering on both insert and reinsert', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'rider-overlay-order-'));
  try {
    const airMaps = join(scratch, 'AirMaps');
    await cp(join(dirname(packagePath), 'ios', 'AirMaps'), airMaps, { recursive: true });
    patchMapKitRouteOverlays(airMaps);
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
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
