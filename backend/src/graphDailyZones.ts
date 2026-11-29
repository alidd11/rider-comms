/** Offline-only daily-zone edge candidate screen. A passage ETA is NOT an
 * in-zone driving interval. Never convert these candidates into verified
 * occupancy, charge assessments, exemptions or a toll-free verdict. */
import { reviewGraphChargeTraversal, type GraphChargeTraversal, type GraphTraversalRejection,
  type GraphChargeGate } from './graphChargeGates.ts';
import type { ChargeRouteSnapshotIdentity } from './chargeRouteSnapshot.ts';
import { parseChargeInstant } from './chargeInstant.ts';
import { londonChargingDate, validChargingZoneId, type ChargingSchemeId } from './chargingRules.ts';
import { reviewChargeEvidenceFreshness } from './chargeSourceFreshness.ts';

export interface GraphDailyZoneEdge extends Omit<GraphChargeGate,'gateId'> {
  mappingId: string;
  relation: 'inside' | 'boundary' | 'outside';
}
export interface GraphDailyZoneCatalogue {
  graphBuildSha256: string;
  mappings: readonly GraphDailyZoneEdge[];
}
export interface GraphDailyZoneCandidate {
  occurrenceId: string;
  mappingId: string;
  directedEdgeId: string;
  direction: 'forward' | 'reverse';
  schemeId: ChargingSchemeId;
  zoneId?: string;
  earliestPassageAt: string;
  predictedPassageAt: string;
  latestPassageAt: string;
  roadEvidence: 'unknown';
}
export interface GraphDailyZoneReview {
  status: 'screened' | 'blocked';
  reason?: GraphTraversalRejection | 'invalid_catalogue' | 'too_many_candidates';
  candidates: GraphDailyZoneCandidate[];
  unmatchedOrUncertainEdgeCount: number;
  requiresRoadReview: true;
  routeCoverageComplete: false;
  productionApproved: false;
}
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const token = (v: unknown): v is string => typeof v === 'string' && TOKEN.test(v);
const daily = new Set<ChargingSchemeId>(['london_congestion','london_ulez','london_lez','uk_caz','oxford_zez']);
const edgeKey = (id: string, direction: string) => JSON.stringify([id,direction]);
function validDay(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && Number.isFinite(Date.parse(v+'T00:00:00Z')) && new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
}
function validSource(v: unknown): boolean {
  if (typeof v !== 'string' || v.length>2048) return false;
  try { const u=new URL(v); return u.protocol==='https:' && !!u.hostname && !u.username && !u.password; } catch { return false; }
}
export function screenGraphDailyZones(expected: ChargeRouteSnapshotIdentity, traversal: GraphChargeTraversal,
  catalogue: GraphDailyZoneCatalogue): GraphDailyZoneReview {
  const blocked = (reason: GraphDailyZoneReview['reason']): GraphDailyZoneReview =>
    ({status:'blocked',reason,candidates:[],unmatchedOrUncertainEdgeCount:0,requiresRoadReview:true,
      routeCoverageComplete:false,productionApproved:false});
  const invalid=reviewGraphChargeTraversal(expected,traversal,catalogue?.graphBuildSha256);
  if(invalid) return blocked(invalid);
  if(!Array.isArray(catalogue.mappings) || catalogue.mappings.length<1 || catalogue.mappings.length>32768)
    return blocked('invalid_catalogue');
  const ids=new Set<string>(), keys=new Set<string>(), index=new Map<string,GraphDailyZoneEdge[]>();
  for(const row of catalogue.mappings) {
    if(!row || !token(row.mappingId) || !token(row.directedEdgeId)
      || !['forward','reverse'].includes(row.direction) || !daily.has(row.schemeId)
      || !validChargingZoneId(row.schemeId,row.zoneId) || !['inside','boundary','outside'].includes(row.relation)
      || !validSource(row.sourceUrl) || parseChargeInstant(row.checkedAt)===null
      || !validDay(row.effectiveFrom) || !validDay(row.effectiveThrough) || row.effectiveFrom>row.effectiveThrough
      || ids.has(row.mappingId)) return blocked('invalid_catalogue');
    const key=edgeKey(row.directedEdgeId,row.direction);
    const schemeKey=JSON.stringify([key,row.schemeId,row.zoneId??'']);
    if(keys.has(schemeKey)) return blocked('invalid_catalogue');
    keys.add(schemeKey); ids.add(row.mappingId);
    const rows=index.get(key)??[]; rows.push(row); index.set(key,rows);
  }
  const candidates: GraphDailyZoneCandidate[]=[];
  let unmatchedOrUncertainEdgeCount=0;
  for(const edge of traversal.edges) {
    const rows=index.get(edgeKey(edge.directedEdgeId,edge.direction))??[];
    let uncertain=edge.traversal!=='full' || rows.length===0;
    if(edge.traversal==='full') for(const row of rows) {
      const first=londonChargingDate(edge.earliestPassageAt), last=londonChargingDate(edge.latestPassageAt);
      if(!first || !last || first<row.effectiveFrom || last>row.effectiveThrough
        || reviewChargeEvidenceFreshness('geometry',row.checkedAt,edge.earliestPassageAt).status!=='fresh'
        || reviewChargeEvidenceFreshness('geometry',row.checkedAt,edge.latestPassageAt).status!=='fresh'
        || row.relation==='boundary') { uncertain=true; continue; }
      // Outside is merely a declared mapping, never a no-charge result.
      if(row.relation!=='inside') continue;
      if(candidates.length>=256) return blocked('too_many_candidates');
      candidates.push({occurrenceId:edge.occurrenceId,mappingId:row.mappingId,directedEdgeId:edge.directedEdgeId,
        direction:edge.direction,schemeId:row.schemeId,...(row.zoneId===undefined?{}:{zoneId:row.zoneId}),
        earliestPassageAt:edge.earliestPassageAt,predictedPassageAt:edge.predictedPassageAt,
        latestPassageAt:edge.latestPassageAt,roadEvidence:'unknown'});
    }
    if(uncertain) unmatchedOrUncertainEdgeCount++;
  }
  return {status:'screened',candidates,unmatchedOrUncertainEdgeCount,requiresRoadReview:true,
    routeCoverageComplete:false,productionApproved:false};
}
