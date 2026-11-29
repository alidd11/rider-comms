/** Offline graph-bound charge crossing candidates. An edge ID is local to
 * one graph build; a match does not authenticate its geometry or authority. */
import { parseChargeInstant } from './chargeInstant.ts';
import { londonChargingDate, validChargingZoneId, type ChargingSchemeId } from './chargingRules.ts';
import { reviewChargeEvidenceFreshness } from './chargeSourceFreshness.ts';
import type { ChargeRouteSnapshotIdentity } from './chargeRouteSnapshot.ts';

export interface GraphChargeGate {
  gateId: string;
  schemeId: ChargingSchemeId;
  zoneId?: string;
  directedEdgeId: string;
  direction: 'forward' | 'reverse';
  sourceUrl: string;
  checkedAt: string;
  effectiveFrom: string;
  effectiveThrough: string;
}
export interface GraphChargeCatalogue {
  graphBuildSha256: string;
  gates: readonly GraphChargeGate[];
}
export interface TraversedChargeEdge {
  occurrenceId: string;
  directedEdgeId: string;
  direction: 'forward' | 'reverse';
  traversal: 'full' | 'partial' | 'unknown';
  earliestPassageAt: string;
  predictedPassageAt: string;
  latestPassageAt: string;
}
export interface GraphChargeTraversal extends ChargeRouteSnapshotIdentity {
  edges: readonly TraversedChargeEdge[];
}
export interface GraphChargeCandidate {
  occurrenceId: string;
  gateId: string;
  schemeId: ChargingSchemeId;
  zoneId?: string;
  directedEdgeId: string;
  direction: 'forward' | 'reverse';
  earliestPassageAt: string;
  predictedPassageAt: string;
  latestPassageAt: string;
  roadEvidence: 'unknown';
}
export interface GraphChargeScreening {
  status: 'screened' | 'blocked';
  reason?: 'invalid_route' | 'stale_route' | 'graph_mismatch' | 'vehicle_or_profile_mismatch' | 'invalid_catalogue' | 'invalid_traversal' | 'too_many_candidates';
  candidates: GraphChargeCandidate[];
  /** Present only on screened results; identity is declared, not authenticated. */
  routeIdentity?: ChargeRouteSnapshotIdentity;
  unknownEdgeCount: number;
  requiresRoadReview: true;
  routeCoverageComplete: false;
  productionApproved: false;
}
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const SHA = /^[a-f0-9]{64}$/;
const token = (v: unknown): v is string => typeof v === 'string' && TOKEN.test(v);
const hash = (v: unknown): v is string => typeof v === 'string' && SHA.test(v);
const direction = (v: unknown): boolean => v === 'forward' || v === 'reverse';
const day = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(Date.parse(v+'T00:00:00Z')) && new Date(v+'T00:00:00Z').toISOString().slice(0,10) === v;
function https(v: unknown): boolean {
  if (typeof v !== 'string' || v.length>2048) return false;
  try { const u=new URL(v); return u.protocol==='https:' && !!u.hostname && !u.username && !u.password; } catch { return false; }
}
const chargeVehicles = new Set(['motorcycle','car','van','heavy','other']);
const schemes = new Set<ChargingSchemeId>(['blackwall_silvertown','dart_charge']);
const edgeKey = (id: string, dir: string): string => JSON.stringify([id,dir]);

export type GraphTraversalRejection = 'invalid_route' | 'stale_route' | 'graph_mismatch'
  | 'vehicle_or_profile_mismatch' | 'invalid_traversal';

/** Shared validation for offline crossing and daily-zone screening. */
export function reviewGraphChargeTraversal(expected: ChargeRouteSnapshotIdentity,
  traversal: GraphChargeTraversal, catalogueGraphHash: unknown): GraphTraversalRejection | null {
  const validIdentity = (v: ChargeRouteSnapshotIdentity): boolean =>
    !!v && v.schemaVersion===1 && token(v.routeId) && Number.isSafeInteger(v.revision)
    && v.revision>=0 && hash(v.graphBuildSha256) && token(v.profileRevision) && chargeVehicles.has(v.vehicleClass);
  if (!validIdentity(expected) || !validIdentity(traversal)) return 'invalid_route';
  if (expected.routeId!==traversal.routeId || expected.revision!==traversal.revision) return 'stale_route';
  if (expected.graphBuildSha256!==traversal.graphBuildSha256
    || catalogueGraphHash!==traversal.graphBuildSha256) return 'graph_mismatch';
  if (expected.profileRevision!==traversal.profileRevision || expected.vehicleClass!==traversal.vehicleClass)
    return 'vehicle_or_profile_mismatch';
  if (!Array.isArray(traversal.edges) || traversal.edges.length<1 || traversal.edges.length>4096)
    return 'invalid_traversal';
  const seen = new Set<string>();
  let previous: number|null=null;
  for (const edge of traversal.edges) {
    if (!edge || !token(edge.occurrenceId) || seen.has(edge.occurrenceId)
      || !token(edge.directedEdgeId) || !direction(edge.direction)
      || !['full','partial','unknown'].includes(edge.traversal)) return 'invalid_traversal';
    const start=parseChargeInstant(edge.earliestPassageAt), middle=parseChargeInstant(edge.predictedPassageAt),
      end=parseChargeInstant(edge.latestPassageAt);
    if (start===null || middle===null || end===null || start>middle || middle>end || end-start>120*60_000
      || (previous!==null && middle<previous)) return 'invalid_traversal';
    seen.add(edge.occurrenceId); previous=middle;
  }
  return null;
}

/** Only per-crossing schemes: daily-zone occupancy needs a separate complete
 * graph/zone mapping. Unmatched, partial, or stale edges remain unknown.
 * No inferred no-charge conclusion, no pricing or verified crossing promotion. */
export function screenGraphChargeGates(
  expected: ChargeRouteSnapshotIdentity,
  traversal: GraphChargeTraversal,
  catalogue: GraphChargeCatalogue,
): GraphChargeScreening {
  const blocked = (reason: GraphChargeScreening['reason']): GraphChargeScreening => ({
    status:'blocked',reason,candidates:[],unknownEdgeCount:0,requiresRoadReview:true,
    routeCoverageComplete:false,productionApproved:false,
  });
  const invalid = reviewGraphChargeTraversal(expected,traversal,catalogue?.graphBuildSha256);
  if (invalid) return blocked(invalid);
  if (!Array.isArray(catalogue.gates) || catalogue.gates.length<1 || catalogue.gates.length>512)
    return blocked('invalid_catalogue');
  const ids = new Set<string>(), index = new Map<string,GraphChargeGate[]>();
  const gateKeys = new Set<string>();
  for (const gate of catalogue.gates) {
    if (!gate || !token(gate.gateId) || !token(gate.directedEdgeId) || !direction(gate.direction)
      || !schemes.has(gate.schemeId) || !validChargingZoneId(gate.schemeId,gate.zoneId)
      || !https(gate.sourceUrl) || parseChargeInstant(gate.checkedAt)===null
      || !day(gate.effectiveFrom) || !day(gate.effectiveThrough) || gate.effectiveFrom>gate.effectiveThrough
      || ids.has(gate.gateId)) return blocked('invalid_catalogue');
    const key=edgeKey(gate.directedEdgeId,gate.direction);
    const schemeKey=JSON.stringify([key,gate.schemeId,gate.zoneId??'']);
    // One candidate per scheme per directed edge; reject competing catalogue records.
    if (gateKeys.has(schemeKey)) return blocked('invalid_catalogue');
    ids.add(gate.gateId); gateKeys.add(schemeKey);
    const list=index.get(key)??[]; list.push(gate); index.set(key,list);
  }
  const candidates: GraphChargeCandidate[] = [];
  let unknownEdgeCount=0;
  for (const edge of traversal.edges) {
    const gates=index.get(edgeKey(edge.directedEdgeId,edge.direction))??[];
    let uncertain=edge.traversal!=='full' || gates.length===0;
    if (edge.traversal==='full') for (const gate of gates) {
      const firstDay=londonChargingDate(edge.earliestPassageAt), lastDay=londonChargingDate(edge.latestPassageAt);
      if (!firstDay || !lastDay || firstDay<gate.effectiveFrom || lastDay>gate.effectiveThrough
        || reviewChargeEvidenceFreshness('geometry',gate.checkedAt,edge.earliestPassageAt).status!=='fresh'
        || reviewChargeEvidenceFreshness('geometry',gate.checkedAt,edge.latestPassageAt).status!=='fresh') {
        uncertain=true; continue;
      }
      if (candidates.length>=256) return blocked('too_many_candidates');
      candidates.push({occurrenceId:edge.occurrenceId,gateId:gate.gateId,schemeId:gate.schemeId,
        ...(gate.zoneId===undefined?{}:{zoneId:gate.zoneId}),directedEdgeId:edge.directedEdgeId,
        direction:edge.direction,earliestPassageAt:edge.earliestPassageAt,
        predictedPassageAt:edge.predictedPassageAt,latestPassageAt:edge.latestPassageAt,roadEvidence:'unknown'});
    }
    if (uncertain) unknownEdgeCount+=1;
  }
  const routeIdentity: ChargeRouteSnapshotIdentity = {schemaVersion:1,routeId:expected.routeId,
    revision:expected.revision,graphBuildSha256:expected.graphBuildSha256,
    profileRevision:expected.profileRevision,vehicleClass:expected.vehicleClass};
  return {status:'screened',candidates,routeIdentity,unknownEdgeCount,requiresRoadReview:true,
    routeCoverageComplete:false,productionApproved:false};
}
