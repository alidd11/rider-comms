// The pinned map view implements onPoiClick for another native provider,
// but not for its MapKit view. Apply this narrowly during iOS prebuild.
const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('@expo/config-plugins');

const version = '1.29.11';
const base = 'ios/AirMaps/';
const generated = 'ios/generated/RNMapsSpecs/';
const changes = {
  'src/specs/NativeComponentMapView.ts': [
    ['  showsPointsOfInterests?: WithDefault<boolean, true>;', '  iosPlaceSelectionEnabled?: WithDefault<boolean, false>;\n  showsPointsOfInterests?: WithDefault<boolean, true>;'],
    ['export type PoiClickEventHandler = DirectEventHandler<\n  Readonly<{\n    placeId: string;\n    name: string;', 'export type PoiClickEventHandler = DirectEventHandler<\n  Readonly<{\n    placeId: string;\n    name: string;\n    address: string;\n    phone: string;'],
  ],
  [generated + 'Props.h']: [
    ['  bool showsPointsOfInterests{true};', '  bool iosPlaceSelectionEnabled{false};\n  bool showsPointsOfInterests{true};'],
  ],
  [generated + 'Props.cpp']: [
    ['    showsPointsOfInterests(convertRawProp', '    iosPlaceSelectionEnabled(convertRawProp(context, rawProps, "iosPlaceSelectionEnabled", sourceProps.iosPlaceSelectionEnabled, {false})),\n    showsPointsOfInterests(convertRawProp'],
    ['  if (showsPointsOfInterests != oldProps->showsPointsOfInterests) {', '  if (iosPlaceSelectionEnabled != oldProps->iosPlaceSelectionEnabled) {\n    result["iosPlaceSelectionEnabled"] = iosPlaceSelectionEnabled;\n  }\n  if (showsPointsOfInterests != oldProps->showsPointsOfInterests) {'],
  ],
  [generated + 'EventEmitters.h']: [
    ['    OnPoiClickCoordinate coordinate;\n    OnPoiClickPosition position;\n    };\n\n  struct OnPressCoordinate', '    std::string address;\n    std::string phone;\n    OnPoiClickCoordinate coordinate;\n    OnPoiClickPosition position;\n    };\n\n  struct OnPressCoordinate'],
  ],
  [generated + 'EventEmitters.cpp']: [
    ['void RNMapsMapViewEventEmitter::onPoiClick(OnPoiClick event) const {\n  dispatchEvent("poiClick", [event=std::move(event)](jsi::Runtime &runtime) {\n    auto payload = jsi::Object(runtime);', 'void RNMapsMapViewEventEmitter::onPoiClick(OnPoiClick event) const {\n  dispatchEvent("poiClick", [event=std::move(event)](jsi::Runtime &runtime) {\n    auto payload = jsi::Object(runtime);\n    payload.setProperty(runtime, "address", event.address);\n    payload.setProperty(runtime, "phone", event.phone);'],
  ],
  [base + 'AIRMap.h']: [
    ['@property (nonatomic, assign) BOOL showsPointsOfInterests;', '@property (nonatomic, assign) BOOL iosPlaceSelectionEnabled;\n@property (nonatomic, assign) BOOL showsPointsOfInterests;'],
    ['@property (nonatomic, copy) RCTDirectEventBlock onMapReady;', '@property (nonatomic, copy) RCTDirectEventBlock onPoiClick;\n@property (nonatomic, copy) RCTDirectEventBlock onMapReady;'],
  ],
  [base + 'AIRMap.mm']: [
    ['- (void)setShowsPointsOfInterests:(BOOL)showsPointsOfInterests {', `- (void)setIosPlaceSelectionEnabled:(BOOL)enabled {
    _iosPlaceSelectionEnabled = enabled;
    if (@available(iOS 16.0, *)) {
        self.selectableMapFeatures = enabled ? MKMapFeatureOptionPointsOfInterest : 0;
        if (!enabled) {
            for (id<MKAnnotation> annotation in [self.selectedAnnotations copy]) {
                if ([annotation isKindOfClass:[MKMapFeatureAnnotation class]]) {
                    [self deselectAnnotation:annotation animated:NO];
                }
            }
        }
    }
}

- (void)setShowsPointsOfInterests:(BOOL)showsPointsOfInterests {`],
  ],
  [base + 'AIRMapManager.m']: [
    ['RCT_EXPORT_VIEW_PROPERTY(onMapReady, RCTDirectEventBlock)', 'RCT_EXPORT_VIEW_PROPERTY(iosPlaceSelectionEnabled, BOOL)\nRCT_EXPORT_VIEW_PROPERTY(onPoiClick, RCTDirectEventBlock)\nRCT_EXPORT_VIEW_PROPERTY(onMapReady, RCTDirectEventBlock)'],
    ['- (void)mapView:(AIRMap *)mapView didSelectAnnotationView:(MKAnnotationView *)view\n{', `- (void)mapView:(AIRMap *)mapView didSelectAnnotation:(id<MKAnnotation>)annotation
{
    if (@available(iOS 16.0, *)) {
        if (mapView.iosPlaceSelectionEnabled && mapView.onPoiClick &&
            [annotation isKindOfClass:[MKMapFeatureAnnotation class]]) {
            MKMapFeatureAnnotation *feature = (MKMapFeatureAnnotation *)annotation;
            if (feature.featureType != MKMapFeatureTypePointOfInterest) return;
            __weak AIRMap *weakMap = mapView;
            MKMapItemRequest *request = [[MKMapItemRequest alloc] initWithMapFeatureAnnotation:feature];
            [request getMapItemWithCompletionHandler:^(MKMapItem *item, __unused NSError *error) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    AIRMap *currentMap = weakMap;
                    if (!currentMap.iosPlaceSelectionEnabled ||
                        ![currentMap.selectedAnnotations containsObject:feature]) return;
                    NSString *name = item.name ?: feature.title;
                    CLLocationCoordinate2D coordinate = item ? item.placemark.coordinate : feature.coordinate;
                    if (name.length > 0 && CLLocationCoordinate2DIsValid(coordinate) && currentMap.onPoiClick) {
                        currentMap.onPoiClick(@{
                            @"placeId": @"",
                            @"name": name,
                            @"address": item.placemark.title ?: @"",
                            @"phone": item.phoneNumber ?: @"",
                            @"website": item.url.absoluteString ?: @"",
                            @"coordinate": @{@"latitude": @(coordinate.latitude), @"longitude": @(coordinate.longitude)},
                            @"position": @{@"x": @0, @"y": @0}
                        });
                    }
                    [currentMap deselectAnnotation:feature animated:NO];
                });
            }];
            return;
        }
    }
}

- (void)mapView:(AIRMap *)mapView didSelectAnnotationView:(MKAnnotationView *)view
{`],
  ],
  [base + 'RNMapsMapViewManager.mm']: [
    ['RCT_EXPORT_VIEW_PROPERTY(onMapReady, RCTDirectEventBlock)', 'RCT_EXPORT_VIEW_PROPERTY(iosPlaceSelectionEnabled, BOOL)\nRCT_EXPORT_VIEW_PROPERTY(onPoiClick, RCTDirectEventBlock)\nRCT_EXPORT_VIEW_PROPERTY(onMapReady, RCTDirectEventBlock)'],
  ],
  [base + 'RNMapsMapView.mm']: [
    ['    REMAP_MAPVIEW_PROP(showsPointsOfInterests)', '    REMAP_MAPVIEW_PROP(iosPlaceSelectionEnabled)\n    REMAP_MAPVIEW_PROP(showsPointsOfInterests)'],
    ['    _view.onMapReady = [self](NSDictionary* dictionary) {', `    _view.onPoiClick = [self](NSDictionary* dictionary) {
        if (!_eventEmitter) return;
        NSDictionary *coordinate = dictionary[@"coordinate"];
        auto emitter = std::static_pointer_cast<RNMapsMapViewEventEmitter const>(_eventEmitter);
        RNMapsMapViewEventEmitter::OnPoiClick event = {
            .placeId = [dictionary[@"placeId"] UTF8String],
            .name = [dictionary[@"name"] UTF8String],
            .address = [dictionary[@"address"] UTF8String],
            .phone = [dictionary[@"phone"] UTF8String],
            .coordinate = { [coordinate[@"latitude"] doubleValue], [coordinate[@"longitude"] doubleValue] },
            .position = { 0, 0 },
        };
        emitter->onPoiClick(std::move(event));
    };
    _view.onMapReady = [self](NSDictionary* dictionary) {`],
  ],
};

function patch(packageRoot) {
  const installed = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
  if (installed !== version) throw new Error(`Recheck the MapKit place-tap patch for react-native-maps ${installed} (expected ${version})`);
  const files = Object.entries(changes).map(([relative, pairs]) => {
    const file = path.join(packageRoot, relative);
    const before = fs.readFileSync(file, 'utf8');
    const scope = relative === generated + 'EventEmitters.h' ? before.indexOf('class RNMapsMapViewEventEmitter') : 0;
    if (scope < 0) throw new Error('Missing MapKit event-emitter section');
    const after = before.slice(0, scope) + pairs.reduce((source, [from, to]) => {
      if (source.includes(to)) return source;
      if (source.split(from).length !== 2) throw new Error(`Anchor changed in ${relative}; recheck the MapKit place-tap patch`);
      return source.replace(from, to);
    }, before.slice(scope));
    return { file, before, after };
  });
  for (const { file, before, after } of files) {
    if (before !== after) fs.writeFileSync(file, after);
  }
  return files.filter(({ before, after }) => before !== after).length;
}

module.exports = function withIosPlaceSelection(config) {
  return withDangerousMod(config, ['ios', async (next) => {
    const manifest = require.resolve('react-native-maps/package.json', { paths: [next.modRequest.projectRoot] });
    patch(path.dirname(manifest));
    return next;
  }]);
};
module.exports.patch = patch;
