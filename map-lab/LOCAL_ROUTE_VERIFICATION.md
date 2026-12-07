# Rider Comms Maps — offline route acceptance

**Research-only, draft PR #572. No public server, live navigation, rider GPS,
Google route data, charging or legal-access claims.** This checks a local
Valhalla graph against car, motorcycle, moped and scooter route responses
without exposing any HTTP endpoint.

## Prepare a real graph

Follow [LOCAL_GRAPH_BUILD.md](./LOCAL_GRAPH_BUILD.md) first, using a real
dated [Geofabrik Greater London OSM extract](https://download.geofabrik.de/europe/united-kingdom/england/greater-london/index.html),
SHA-256 computed from the local PBF bytes, and independently vetted
Valhalla build binaries. Keep the PBF and graph outside Git.

The generated graph directory needs:
- `graph-manifest.json` with exact source PBF, Valhalla version, tooling,
  config and graph-tile fingerprint identities;
- `valhalla.json` with the isolated `mjolnir.tile_dir`;
- `valhalla_tiles/**/*.gph`, whose bytes this runner re-hashes;
- a locally installed and checksum-pinned `valhalla_service` executable.

Valhalla's [documented one-shot mode](https://github.com/valhalla/valhalla#valhalla_service-aka-one-shot-mode)
runs `valhalla_service valhalla.json route '{...}'` locally: logs go to stderr,
the route JSON to stdout. The runner does not download maps, start HTTP
servers, call public demo routing APIs, or handle live rider locations.
The graph configuration must use only the hashed directory: alternate tile archives, remote tile/elevation URLs, incident or traffic sources and untracked compressed graph tiles are rejected. This is not an OS network sandbox.

Binary checksum pinning does not authenticate the vendor or dynamic
libraries, and this second-stage runner does not reopen the original PBF.
The operator must verify those separately.

## Vehicle acceptance suite

Save a JSON file `/absolute/path/to/local-routes.json` **outside the repo**.
Replace all absolute paths and SHA placeholders with actual measured values.
Example coordinates are publicly known London waypoints, **not pre-validated
routing directions**. Choose genuine road test points inside the graph polygon
before interpreting a real route run.

```json
{
  "schemaVersion": 1,
  "graphDir": "/absolute/path/to/generated-graph",
  "service": {
    "path": "/absolute/path/to/valhalla_service",
    "sha256": "REPLACE_WITH_REAL_64_CHARACTER_SHA256"
  },
  "cases": [
    {"id":"car-central","vehicleCategory":"car","coordinates":[[-0.1276,51.5072],[-0.12,51.51]]},
    {"id":"motorcycle-central","vehicleCategory":"motorcycle_large","coordinates":[[-0.13,51.51],[-0.118,51.515]]},
    {"id":"moped-central","vehicleCategory":"moped","scooterTopSpeedKph":45,"avoidHighways":true,"coordinates":[[-0.12,51.52],[-0.11,51.525]]},
    {"id":"scooter-central","vehicleCategory":"scooter","scooterTopSpeedKph":65,"coordinates":[[-0.11,51.525],[-0.10,51.53]]}
  ]
}
```

First perform the safe, read-only graph/binary/checksum validation:

```bash
node scripts/verify-local-valhalla-routes.mjs --validate /absolute/path/to/local-routes.json
```

Then explicitly compute local routes via the one-shot executable:

```bash
node scripts/verify-local-valhalla-routes.mjs --run /absolute/path/to/local-routes.json
```

The input contract requires all four vehicle families, a declared top speed
for mopeds/scooters, only bounded WGS84 route points within the declared
region, and rejects unexpected traffic, Google Places or toll-exemption data.
The code rechecks tile/config/service hashes before each run, verifies route
shape with the existing polyline6 Valhalla adapter, checks distance/duration
and that start/end are within 1.5 km of their requested test points.

Results intentionally omit journey coordinates and **always** include
`navigationReady: false`, `roadRestrictionComplianceVerified: false`,
`motorwayEligibilityVerified: false`, `laneAccessVerified: false`,
`tollExemptionVerified: false` and `trafficAvailable: false`.
Valhalla's highway/toll/ferry avoidance flags are **soft preferences**,
not proof of safe or charge-free travel. A plausible response does not
prove a physical vehicle may legally use every directed road edge.

## Maneuver evidence (research only)

The runner requests Valhalla's `directions_type: instructions` and validates each leg's bounded maneuver list, finite metrics, plain instruction text and contiguous shape indexes. Local indexes are mapped onto the stitched route's global geometry indexes. Reports include only maneuver counts and shape coverage, not instruction text or coordinates. This does not verify the correctness of a spoken turn, road access, timing, GPS matching, lane guidance or navigation readiness. See https://valhalla.github.io/valhalla/api/route/api-reference/ .

## Deterministic regression and remaining proof

`node scripts/check-local-valhalla-routes.mjs` runs automatically under
`npm run lint` via the Maps checker. Its tools and graph are **synthetic
stand-ins, not real roads or authentic Valhalla binaries**. The tests check
cars/motorcycles/mopeds/scooters, wrong graph identities, corrupted tiles,
mismatched config/executable hashes, symlinks, route tampering, bad metrics
and implausible endpoints.

A production routing release still requires a genuine pinned PBF, independently
verified Valhalla build and routable test responses, region-edge buffer checks,
official UK vehicle and motorway restrictions, directed one-way/turn rules,
permitted bus-lane signage/TRO evidence, rerouting, alternatives, physical
device tests, accessibility, licence review and PWA/native parity. The
separate Tolls #566 workstream owns charging exemptions; do not infer them
here. Keep `RIDER_MAPS_RELEASED` and `RIDER_LANE_GUIDANCE_RELEASED` false.

## Route progress research

The new offline route-progress helper projects fresh, accurate synthetic GPS fixes onto validated route geometry, rejects ambiguous loop/parallel matches and implausible jumps, and emits a reroute candidate only after three off-corridor observations over at least four seconds. A gap greater than five seconds between off-corridor observations resets the evidence window; negative timestamps are rejected. The thresholds (10s freshness, 35m accuracy, 45m corridor, 5s maximum observation gap) are uncalibrated research defaults, not release-approved values. Geometric projection is not directed-edge map matching. No GPS collection, reroute request, arrival decision, voice guidance or client import. Recreate the tracker on every route revision. Synthetic regression runs in the Maps lint chain.

## Reroute coordination research

The offline single-destination coordinator consumes the geometric progress tracker and proposes a bounded single in-flight request only on sustained off-route evidence. It binds request/response to the original route, revision, graph, vehicle and costing profile, rejects stale/late/endpoint-mismatched responses, invalidates pending requests when GPS becomes unreliable or the rider rejoins, and returns only a candidate requiring independent road/profile review. The 15s cooldown, 20s timeout and 75m endpoint tolerance are uncalibrated research settings. The caller must close the coordinator on route replacement and retain the original waypoint semantics; multi-stop routing, actual backend requests, maneuver/edge acceptance, safe route activation, UI and voice remain outstanding. No live GPS, network or release.

A candidate is also rejected when the latest off-route fix is older than 10s or the rider has moved over 75m from the request origin. These are research-only tolerances.

## Maps–Tolls graph traversal transport (research only)

The Maps handoff can now serialise declared directed-edge occurrences using its existing schema-v1 route/vehicle/profile/graph identity. Canonical UTC passage windows, distinct occurrence IDs, direction, partial/full/unknown traversal, monotonic predicted instants and bounded input size are validated. No edge extraction from Valhalla, real crossing evidence, charge or permission is asserted. Scooter and moped classification remains withheld. Tolls #566 independently checks matching route identity and graph-bound candidate gates; the cross-PR interface is still offline and unreleased.

### Reroute geometry acceptance

The display adapter now rejects sparse or entirely identical points and non-numeric Valhalla summary metrics. A candidate reroute must also pass the active progress tracker's existing segment length and projection latitude bounds before it is returned for independent road/profile review. The 5 km segment bound is inherited from the offline tracker, not a legal-access criterion or a production-tuned limit. Regression fixtures include matching endpoints with invalid intermediate geometry. No candidate is automatically activated.

### Ordered break-stop acceptance

The local suite explicitly requests Valhalla break locations (see https://valhalla.github.io/valhalla/api/route/api-reference/). Every requested stop must correspond to a leg boundary, with the same existing 1.5 km research snap tolerance applied to both adjoining leg endpoints. A missing leg, wrong stop order or malformed stop fails acceptance. Reports expose only counts and a tolerance-based result, not coordinates. The tolerance is not precise arrival verification, legal-access evidence or a production default. Synthetic tests include a valid three-stop case and malformed or skipped intermediate stops. Real multi-stop graph validation remains outstanding.
