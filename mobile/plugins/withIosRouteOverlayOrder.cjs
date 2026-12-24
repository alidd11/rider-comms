const { withDangerousMod } = require('@expo/config-plugins');
const { readFileSync, writeFileSync } = require('node:fs');
const { dirname, join } = require('node:path');

function replaceOnce(source, anchor, replacement) {
  if (source.includes(replacement)) return source;
  if (source.indexOf(anchor) === -1 || source.indexOf(anchor) !== source.lastIndexOf(anchor)) {
    throw new Error('Review the iOS route overlay patch for this react-native-maps version');
  }
  return source.replace(anchor, replacement);
}

// MapKit's stock polyline removes and re-adds itself on every update.
// Give only opted-in active route layers a stable stacking order.
function patchMapKitRouteOverlays(airMaps) {
  const edits = [
    ['AIRMapPolyline.h', '@property (nonatomic, weak) AIRMap *map;',
      '@property (nonatomic, weak) AIRMap *map;\n@property (nonatomic, assign) NSInteger mapKitRouteOrder;\n- (void)addToMap:(AIRMap *)map;'],
    ['AIRMapPolylineManager.m', 'RCT_EXPORT_VIEW_PROPERTY(strokeWidth, CGFloat)',
      'RCT_EXPORT_VIEW_PROPERTY(strokeWidth, CGFloat)\nRCT_EXPORT_VIEW_PROPERTY(mapKitRouteOrder, NSInteger)'],
    ['AIRMap.mm', '((AIRMapPolyline *)subview).map = self;\n        [self addOverlay:(id<MKOverlay>)subview];',
      '[(AIRMapPolyline *)subview addToMap:self];'],
    ['AIRMapPolyline.m', '    [_map removeOverlay:self];\n    [_map addOverlay:self];',
      '    [_map removeOverlay:self];\n    [self addToMap:_map];'],
    ['AIRMapPolyline.m', '- (void) updateRenderer:(MKOverlayPathRenderer*)renderer {',
      `- (void)setMapKitRouteOrder:(NSInteger)mapKitRouteOrder {
    if (_mapKitRouteOrder == mapKitRouteOrder) return;
    _mapKitRouteOrder = mapKitRouteOrder;
    [self update];
}

- (void)addToMap:(AIRMap *)map {
    self.map = map;
    if (self.mapKitRouteOrder > 0) {
        // MapKit inserts below a sibling only within the AboveLabels level.
        for (id<MKOverlay> overlay in [map overlaysInLevel:MKOverlayLevelAboveLabels]) {
            if ([overlay isKindOfClass:[AIRMapPolyline class]] &&
                ((AIRMapPolyline *)overlay).mapKitRouteOrder > self.mapKitRouteOrder) {
                [map insertOverlay:self belowOverlay:overlay];
                return;
            }
        }
        [map addOverlay:self level:MKOverlayLevelAboveLabels];
        return;
    }
    [map addOverlay:self];
}

- (void) updateRenderer:(MKOverlayPathRenderer*)renderer {`],
  ];
  for (const [file, anchor, replacement] of edits) {
    const path = join(airMaps, file);
    const source = readFileSync(path, 'utf8');
    const updated = replaceOnce(source, anchor, replacement);
    if (updated !== source) writeFileSync(path, updated);
  }
}

module.exports = function withIosRouteOverlayOrder(config) {
  return withDangerousMod(config, ['ios', (nextConfig) => {
    const packagePath = require.resolve('react-native-maps/package.json', { paths: [nextConfig.modRequest.projectRoot] });
    patchMapKitRouteOverlays(join(dirname(packagePath), 'ios', 'AirMaps'));
    return nextConfig;
  }]);
};
module.exports.patchMapKitRouteOverlays = patchMapKitRouteOverlays;
