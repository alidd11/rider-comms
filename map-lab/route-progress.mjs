// Research only. Geometry projection, not road/lane matching or navigation.
import { parseOpenRoute } from './open-route.mjs';

export const ROUTE_PROGRESS_RELEASED = false;
const R = 6371000;
const RAD = Math.PI / 180;
const finite = Number.isFinite;
const xy = (point, origin) => [
  (((point[0] - origin[0] + 540) % 360) - 180) * RAD * R * Math.cos(origin[1] * RAD),
  (point[1] - origin[1]) * RAD * R,
];
const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(finite)
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85;

/** One instance per route revision. Discard on reroute or vehicle/graph change.
 * No acquisition, persistence, networking, arrival or legal road verdict. */
export function createResearchRouteProgress(route) {
  const points = parseOpenRoute(route).geometry.coordinates;
  if (!points.every(validPoint)) throw new Error('Unsupported projection latitude');
  const segments = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const length = Math.hypot(...xy(points[i], points[i - 1]));
    if (!finite(length) || length > 5000) throw new Error('Unsupported route segment length');
    if (length > 0.01) {
      segments.push({ a: points[i - 1], b: points[i], start: total, length, index: i - 1 });
      total += length;
    }
  }
  if (!segments.length) throw new Error('Route has no usable segments');
  let lastTimestamp = -Infinity;
  let lastMatch = null;
  let offCount = 0;
  let offSince = null;
  let lastOffTimestamp = null;
  const result = (status, extras = {}) => ({ status, ...extras,
    roadMatchVerified: false, navigationReady: false, productionApproved: false });
  const clearOff = () => { offCount = 0; offSince = null; lastOffTimestamp = null; };
  return {
    update(fix, nowMs) {
      if (!fix || !validPoint(fix.coordinates) || !finite(fix.accuracyMeters)
        || fix.accuracyMeters < 0 || fix.accuracyMeters > 35
        || !Number.isSafeInteger(fix.timestampMs) || !Number.isSafeInteger(nowMs)
        || fix.timestampMs < 0 || nowMs < 0
        || fix.timestampMs > nowMs || nowMs - fix.timestampMs > 10000
        || fix.timestampMs <= lastTimestamp) {
        clearOff();
        return result('unreliable_fix');
      }
      lastTimestamp = fix.timestampMs;
      const candidates = [];
      for (const s of segments) {
        // Unwrap the short segment relative to its start, never through the
        // opposite meridian of the fix. This avoids false matches far away.
        const a = xy(s.a, fix.coordinates);
        const delta = xy(s.b, [s.a[0], fix.coordinates[1]]);
        const dx = delta[0], dy = (s.b[1] - s.a[1]) * RAD * R;
        const norm = dx * dx + dy * dy;
        if (!norm) continue;
        const fraction = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / norm));
        candidates.push({ distance: Math.hypot(a[0] + fraction * dx, a[1] + fraction * dy),
          progress: s.start + fraction * s.length, segmentIndex: s.index });
      }
      candidates.sort((a, b) => a.distance - b.distance);
      const best = candidates[0];
      if (!best) { clearOff(); return result('ambiguous'); }
      // Accuracy radius entirely beyond corridor; require sustained evidence.
      if (best.distance - fix.accuracyMeters > 45) {
        if (offSince === null || fix.timestampMs - offSince > 15000
          || fix.timestampMs - lastOffTimestamp > 5000) {
          offCount = 0; offSince = fix.timestampMs;
        }
        lastOffTimestamp = fix.timestampMs;
        offCount += 1;
        return result(offCount >= 3 && fix.timestampMs - offSince >= 4000 ? 'reroute_candidate' : 'off_route_pending');
      }
      clearOff();
      if (best.distance > Math.max(15, fix.accuracyMeters)) return result('ambiguous');
      if (candidates.some(c => c.distance <= best.distance + 10
        && Math.abs(c.progress - best.progress) > 60)) return result('ambiguous');
      if (lastMatch) {
        const elapsed = (fix.timestampMs - lastMatch.timestamp) / 1000;
        if (best.progress < lastMatch.progress - 20
          || best.progress - lastMatch.progress > elapsed * 55 + 40) return result('ambiguous');
      }
      const progress = Math.max(lastMatch?.progress ?? 0, best.progress);
      lastMatch = { progress, timestamp: fix.timestampMs };
      return result('projected', { progressMeters: progress,
        remainingShapeMeters: Math.max(0, total - progress), segmentIndex: best.segmentIndex });
    },
  };
}
