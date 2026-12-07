# Tolls ↔ Maps integration gate — proposed v1, not approved

**Status:** Draft research and test checklist only. Staged in the independent Tolls
development branch; **not** a signed-off shared interface, deployed adapter,
production routing service, legal charge feed, or permission to merge PR #566
with Maps PR #572. Both release flags remain off.

## Ownership and invariants

- **Maps #572 owns** the pinned OSM source, Valhalla build and graph identity;
  vehicle-specific path legality, directed-edge traversal, timing/alternatives,
  GPS matching, bus-lane legality and navigation UI. It may not infer legal
  charging permissions or bus-lane exemptions from ordinary OSM road tags.
- **Tolls #566 owns** charging authorities, scheme scope, source/transform
  provenance, zone-level charge road correspondence, calendar exceptions,
  entitlement verification and conservative exposure assessment.
- **Both** keep any incomplete, stale, conflicting or missing evidence as
  **unknown**. A user-declared exemption never becomes operator-verified. A
  charging waiver is never a bus-lane permission. No polygon contact, OSM
  `toll=yes` flag, generic motorway direction or a visual map tile provides
  an authoritative charging-rule or zero-fee conclusion.
- **No route-wide no-charge verdict** from the current Tolls engine. Its
  single-event `consistent` result means only that one supplied synthetic
  observation remained unchanged over a bounded ETA interval. Every aggregate
  forces `routeCoverageComplete:false`, `needsVerification:true` and
  `productionApproved:false`.

## Fields to agree before coding an adapter

These are **requirements to review**, not implemented or approved TypeScript
structures. Record explicit schema version, issuer/source, effective interval
and stable meaning for every field.

| Layer | Required evidence or identity | Must be rejected when |
| --- | --- | --- |
| Source | SHA-256 of the exact OSM regional PBF, download time, licence/attribution, region/extent | hash, rights or geographic extent missing |
| Graph | **Distinct** Valhalla build/content checksum, costing profile version, graph build settings, edge-ID namespace | edge IDs from a different build are reused |
| Route snapshot | route ID, monotonic revision, alternative/leg IDs, vehicle class, generation time | graph/vehicle/route revision changes without reassessment |
| Road observation | unique event/occurrence ID, directed edge ID and direction, layer/bridge/tunnel, operator-road match version and confidence | approximate coordinate/polygon overlap substituted for graph correspondence |
| Time | offset-bearing earliest, predicted, latest UTC instants for this **occurrence**, not journey departure; observations ordered by nondecreasing **actual UTC predicted instants** | wrong ordering (including textually misleading offsets), missing offset, bound exceeds 120 min, DST/charge-window conflict |
| Charge evidence | authority and scheme/zone ID, exact charging unit, current regulation, exceptions reviewed-through, official rule source and rights | conflicting zone/operator, missing licence/review or stale evidence |
| Entitlement | verified issuing operator, exact vehicle/registration identity where applicable, scheme/zone, validity and review time | solely user-declared, expired, wrong vehicle or wrong CAZ |
| Coverage | defined set of legally reviewed charge mechanisms and all traversed road occurrences, including unobserved sections | claimed whole-route or charge-free result from partial source coverage |

**Vehicle mapping:** Maps may distinguish `motorcycle`, `motor_scooter`, moped
and other UK classes; the current Tolls engine models only `motorcycle`,
`car`, `van`, `heavy` and `other`. Do **not** silently treat a moped,
e-scooter or provisional vehicle classification as the same legal charge class.
Agree jurisdiction-specific mapping with versioned tests first. This issue is
separate from any bus-lane legal access determination.

## Required invalidation and routing behaviour

1. A new route or reroute creates a new plan revision. Cached charging results
   from the old route are discarded, not spliced or averaged.
2. A graph rebuild invalidates all previously reviewed directed-edge/charging
   correspondences unless they are independently revalidated against the new
   graph digest, vehicle profile and direction.
3. Changing vehicle classification, route alternative, crossing occurrence,
   regulation version, entitlement or a source-review snapshot forces a new
   assessment. Do not store a mutable cached `verified_exempt` flag.
4. Exact predicted passage time is insufficient when uncertainty can span an
   operating window, UK midnight or daylight-saving change. The staged
   `assessChargePassageWindow` treats differing outcomes as unknown and never
   claims whole-route coverage.
5. A crossing with reliable operator evidence may indicate possible exposure,
   not a price quote or automatic payment. Unknown event count must remain
   visible to any future comparison UI and prevent a “free route” recommendation.
6. Lane access and charge exposure are **two independent outputs**. An
   exemption can never change road traversal permissions, and lane arrows
   cannot independently validate charge calculations.

## Verification milestones, in order

- **Offline unit layer:** real `chargingRules.ts` and freshness policies,
  bounded ETA uncertainty, both UK clock changes, charging exceptions, CAZ
  identity, out-of-scope vehicle, declaration vs verified entitlement, and
  independent crossing/day deduplication. All examples must be synthetic.
- **Offline graph fixture layer:** one immutable small graph + pinned snapshot,
  directions, bridges/tunnels, repeated edges, distinct alternatives, partial
  graph coverage, graph rebuild and mismatched schema/vehicle. No live GPS.
- **Data-rights layer:** official charging operator review and licence checks,
  reproducible source and output hashes, effective dates, graph-road match
  audit, publisher authenticity and credible freshness/monitoring process.
  A valid SHA-256 alone proves bytes match a manifest, not publisher or law.
- **Product isolation layer:** PWA and native same unknown/not-on-route/possible
  labels; no invented fee, false green “no charge”, paid endpoint or automatic
  personal-data lookup. Existing Rider Comms/Google/Waze/Apple provider choices,
  Ride Safe and classic navigation remain unchanged.
- **Release verification:** full exact-head CI, isolated security, iOS/Android,
  accessible PWA visual audit, installed iPhone and Android physical testing,
  partner team review and explicit owner authorisation. A bot-generated
  `action_required` zero-job run is not an executed test; check actual same-SHA
  `workflow_dispatch` result and treat deferred native as **not verified**.

## Development controls

During parallel main/Maps work, PR #566 stays draft, the PWA/native charging
release toggles stay false and the staged unit code can advance separately.
Do not purchase, provision or assume a production service is £0. Final native
verification should occur on the **exact integration head**, after other
shared-source changes stabilise; never report a previous head's green checks
as proof of a newer head.

## Continuous driving within daily zones

A zone entry is not enough: a vehicle driven inside a daily zone across London midnight or into operating hours may incur additional exposure without crossing the boundary. See TfL https://tfl.gov.uk/modes/driving/ultra-low-emission-zone/cars . The new disconnected research helper `dailyDrivingInterval.ts` samples an exact half-open continuous-driving interval (maximum two hours); no parking inference, ETA uncertainty claim, or verified entitlement. It is not wired to the existing crossing summary. Future route coverage must deduplicate by scheme/zone/date across interval observations and crossing events. Scooters and mopeds are withheld from the coarse charge preview until scheme-specific class evidence is available, matching the Maps identity handoff. 

### Vehicle-binding guard (offline)

Operator-waiver fixtures now require a matching opaque 32-character hexadecimal active vehicle binding supplied separately from the entitlement. Route aggregators override any event-level binding with the caller-supplied active binding. The existing route snapshot and rider preview do not yet supply this binding and therefore cannot grant an individual waiver. A matching token alone does not authenticate an operator or vehicle: the future server-side verifier must mint and resolve these tokens from independently confirmed records and invalidate them on vehicle/entitlement changes. Never use raw registration numbers, VINs, or user IDs as binding tokens. This is not an approved production identity scheme.

### Combined observation projection

`combinedChargeObservations.ts` combines existing bounded crossing observations and exact continuous driving intervals, deduplicating daily exposure by scheme, zone and London date while preserving independent crossing counts and unknown observations. Shared observation IDs must be unique. The caller must still establish route/graph identity and road-level occupancy; this is not connected to the route snapshot or live navigation. Interval waivers are intentionally withheld. Synthetic tests cover midnight, journeys starting inside a zone, separate crossing tolls, unknown intervals and separate CAZ authorities.

### Combined snapshot coherence (offline)

The new `reviewCombinedRouteSnapshot` first applies the existing crossing snapshot fence, then checks each driving interval's route/revision/graph and bounded directed-edge IDs and duration, and rejects duplicate observation IDs across kinds. This connects the combined projection to the experimental snapshot contract only. Declared edge IDs do not prove occupancy or direction, and no operator waiver is granted by this wrapper until trusted binding issuance exists. No live integration or approved cross-PR contract.

### Graph-bound crossing candidates (offline)

`graphChargeGates.ts` indexes synthetic per-crossing tunnel/bridge gates by exact graph-build SHA and directed edge, checks route/revision coherence, full traversal, bounded ordered ETA envelopes, authority evidence freshness and validity dates. Repeated traversals retain separate occurrence IDs; duplicates and ambiguous duplicate scheme-edge mappings fail closed. Partial, unmatched and stale observations remain unknown. Candidate roadEvidence is always `unknown`; never use candidate counts as charge totals. Real Valhalla traversals, independently reviewed graph-to-operator correspondence and daily-zone occupancy mappings are still missing. No live integration, pricing or released cross-PR contract.

### Vehicle/profile-bound graph screening (offline)

The graph crossing screen now requires the same schema-v1 identity fields as the crossing snapshot and Maps identity handoff: route ID/revision, exact graph build SHA, costing profile revision and charge vehicle class. An unsupported schema or vehicle, or mismatch in costing profile/vehicle, blocks screening; a screened result copies the declared identity to bind later review. No road evidence is promoted and no route coverage or entitlement is established. Maps must still supply real independently reviewed directed traversals, and scooter/moped class mapping remains unresolved.

### Graph daily-zone screening (offline)

A separate daily-zone catalogue can now screen declared directed edges for London congestion/ULEZ/LEZ, English CAZ and Oxford ZEZ. This is not an occupancy detector yet: a passage ETA does not prove a continuous driving interval, so candidates carry unknown road evidence and cannot feed verified interval assessments. Boundary, partial, unmatched and stale mappings stay uncertain; outside mappings do not clear a route. Synthetic fixtures only. Shared graph/route/vehicle/profile validation also guards the existing crossing screen. The bounds of 32,768 mappings and 256 candidates are research limits, not production sizing.
