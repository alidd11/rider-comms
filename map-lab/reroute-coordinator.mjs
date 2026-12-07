// Offline orchestration only. A request is a proposed action, not an HTTP call.
// A successful response is a candidate shape, never an active guidance route.
import { createResearchRouteProgress } from './route-progress.mjs';
import { fromValhallaTrip } from './route-adapters.mjs';
import { parseOpenRoute } from './open-route.mjs';

export const REROUTE_RELEASED = false;
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const SHA = /^[a-f0-9]{64}$/;
const VEHICLES = new Set(['car','motorcycle_small','motorcycle_large','moped','scooter']);
const TIMEOUT = 20000;
const COOLDOWN = 15000;
const RAD = Math.PI / 180;
const distance = (a,b) => {
  const dlat=(b[1]-a[1])*RAD, dlon=(b[0]-a[0])*RAD;
  const h=Math.sin(dlat/2)**2+Math.cos(a[1]*RAD)*Math.cos(b[1]*RAD)*Math.sin(dlon/2)**2;
  return 6371000*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
};
const validIdentity = i => i && typeof i.routeId==='string' && TOKEN.test(i.routeId)
  && Number.isSafeInteger(i.revision) && i.revision>=0 && i.revision<Number.MAX_SAFE_INTEGER
  && typeof i.graphBuildSha256==='string' && SHA.test(i.graphBuildSha256)
  && typeof i.profileRevision==='string' && TOKEN.test(i.profileRevision)
  && VEHICLES.has(i.vehicleCategory);
const sameIdentity = (a,b) => validIdentity(a) && validIdentity(b)
  && ['routeId','revision','graphBuildSha256','profileRevision','vehicleCategory'].every(k=>a[k]===b[k]);

/** Single-destination research only. Caller owns lifecycle and must close this
 * instance before changing plan, vehicle, graph or destination. No auto commit. */
export function createResearchRerouteCoordinator(identity, route) {
  if (!validIdentity(identity)) throw new Error('Invalid active route identity');
  if (route?.provenance?.engine !== 'valhalla') throw new Error('Valhalla research route required');
  const active = Object.freeze({routeId:identity.routeId,revision:identity.revision,
    graphBuildSha256:identity.graphBuildSha256,profileRevision:identity.profileRevision,
    vehicleCategory:identity.vehicleCategory});
  const shape = parseOpenRoute(route).geometry.coordinates;
  const destination = shape.at(-1).slice();
  const tracker = createResearchRouteProgress(route);
  let lastOffRouteFix = null;
  let pending = null, lastRequest = -Infinity, lastClock = -Infinity, sequence = 0, closed = false;
  const result = (status,extras={}) => ({status,...extras,navigationReady:false,productionApproved:false});
  const clock = now => {
    if (!Number.isSafeInteger(now) || now<0 || now<lastClock) return false;
    lastClock=now; return true;
  };
  const expire = now => { if (pending && now>=pending.expiresAtMs) pending=null; };
  return {
    update(fix,now) {
      if (closed || !clock(now)) return result('inactive_or_invalid_clock');
      expire(now);
      const progress = tracker.update(fix,now);
      if (progress.status !== 'reroute_candidate') {
        // Do not accept a response if GPS became unreliable or rider returned.
        pending=null; lastOffRouteFix=null;
        return result(progress.status,{progress});
      }
      lastOffRouteFix={timestampMs:fix.timestampMs,coordinates:fix.coordinates.slice()};
      if (pending) return result('request_pending');
      if (now-lastRequest<COOLDOWN) return result('cooldown');
      lastRequest=now;
      pending={requestId:++sequence,activeRoute:{...active},origin:fix.coordinates.slice(),
        destination:destination.slice(),expiresAtMs:now+TIMEOUT};
      // Return copies: callers cannot mutate the stored identity or points.
      return result('request_ready',{request:{...pending,activeRoute:{...active},
        origin:pending.origin.slice(),destination:pending.destination.slice()}});
    },
    complete(reply,now) {
      if (closed || !clock(now)) return result('inactive_or_invalid_clock');
      expire(now);
      if (!pending || reply?.requestId!==pending.requestId
        || !sameIdentity(reply.activeRoute,pending.activeRoute)) return result('stale_response');
      const request=pending;
      pending=null;
      // The response may be valid for the old location but unusable now.
      if (!lastOffRouteFix || now-lastOffRouteFix.timestampMs>10000
        || distance(request.origin,lastOffRouteFix.coordinates)>75) return result('stale_origin');
      try {
        const feature=fromValhallaTrip(reply.response);
        const points=feature.geometry.coordinates;
        if (distance(points[0],request.origin)>75 || distance(points.at(-1),request.destination)>75)
          return result('endpoint_mismatch');
        // A displayable line is not necessarily usable for progress tracking.
        // Apply the same segment/projection limits as the active-route tracker.
        createResearchRouteProgress({provenance:{engine:'valhalla',mapData:'openstreetmap'},
          coordinates:points,distanceMeters:feature.properties.distanceMeters,
          durationSeconds:feature.properties.durationSeconds});
        return result('candidate_ready',{candidate:{routeIdentity:{...active,revision:active.revision+1},
          feature,requiresIndependentRoadAndProfileReview:true}});
      } catch { return result('invalid_response'); }
    },
    close() { closed=true; pending=null; lastOffRouteFix=null; },
  };
}
