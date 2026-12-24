import { isCoordinate, readJsonBody, sendJson } from '../serverHttp.ts';
import { MAX_SHARED_RIDE_ROUTE_POINTS, normalizeRegroupLabel, regroupAnnouncement } from '@rider-comms/shared';
import { containsSevereText } from '../contentFilter.ts';
import { NOT_HANDLED, countFilterRejection, rideBody } from './context.ts';
import type { RouteContext } from './context.ts';
import type { RideSession } from '../rideStore.ts';
import type { SharedRideRoute } from '@rider-comms/shared';

export async function handleRideRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, url, actorId, s, rideStore, revokeRideVoiceParticipants, visibleRideLocationsFor, moderationStore, adminStatsStore, pushNotifier } = ctx;
  const memberSnapshot = async ({ ride, shareRideLocation, code }: RideSession) => ({
    ...rideBody(ride), shareRideLocation, code,
    sharedRoute: ride.sharedRoute && (ride.createdBy === actorId
      || (await moderationStore.filterAllowedPeerIds(actorId, [ride.createdBy])).includes(ride.createdBy))
      ? ride.sharedRoute : null,
  });
  if (req.method === 'GET' && url.pathname === '/rides/hosting-allowance') {
    return sendJson(res, 200, await rideStore.getHostAllowance(actorId));
  }
  if (req.method === 'GET' && url.pathname === '/rides/current') {
    const current = await rideStore.getCurrentRideForMember(actorId);
    return sendJson(res, 200, { ride: current ? await memberSnapshot(current) : null });
  }
  if (s[0] === 'rides' && s[1]) {
    const id = decodeURIComponent(s[1]);
    if (req.method === 'GET' && s.length === 2) {
      const session = await rideStore.getMemberRideSession(id, actorId);
      return session ? sendJson(res, 200, await memberSnapshot(session)) : sendJson(res, 404, { error: 'not_found' });
    }
    if (req.method === 'POST' && s[2] === 'leave') {
      const r = await rideStore.leaveRide(id, actorId);
      if (r.ok) await revokeRideVoiceParticipants(id, [actorId]);
      return r.ok ? sendJson(res, 200, {}) : sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
    }
    if (req.method === 'DELETE' && s.length === 2) {
      const r = await rideStore.endRide(id, actorId);
      if (r.ok) await revokeRideVoiceParticipants(id, r.ride.memberIds);
      return r.ok ? sendJson(res, 200, {}) : sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
    }
    if (req.method === 'DELETE' && s[2] === 'members' && s[3]) {
      const memberId = decodeURIComponent(s[3]);
      const r = await rideStore.removeMember(id, actorId, memberId);
      if (r.ok) await revokeRideVoiceParticipants(id, [memberId]);
      return r.ok ? sendJson(res, 200, rideBody(r.ride)) : sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
    }
    if (s[2] === 'route' && s.length === 3 && (req.method === 'PUT' || req.method === 'DELETE')) {
      let route: Omit<SharedRideRoute, 'setAt'> | null = null;
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        const destination = coordinate(body.destination);
        const raw = body.destination as { label?: unknown } | undefined;
        if (!destination || !Array.isArray(body.points) || body.points.length < 2 || body.points.length > MAX_SHARED_RIDE_ROUTE_POINTS) {
          return sendJson(res, 400, { error: 'invalid_shared_route' });
        }
        const points = body.points.map(coordinate);
        if (!points.every((point) => point !== null)) return sendJson(res, 400, { error: 'invalid_shared_route' });
        const label = normalizeRegroupLabel(raw?.label);
        if (containsSevereText(label)) {
          countFilterRejection(adminStatsStore);
          return sendJson(res, 400, { error: 'objectionable_content' });
        }
        route = { points, destination: { ...destination, label } };
      }
      const result = await rideStore.setSharedRoute(id, actorId, route);
      return result.ok ? sendJson(res, 200, { sharedRoute: result.ride.sharedRoute ?? null })
        : sendJson(res, result.reason === 'not_found' ? 404 : 403, { error: result.reason });
    }
    // The host's regroup point: a place every member sees on the map.
    if (s[2] === 'regroup' && s.length === 3 && (req.method === 'PUT' || req.method === 'DELETE')) {
      let point = null;
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (!isCoordinate(body.lat, body.lon)) return sendJson(res, 400, { error: 'valid lat and lon are required' });
        const label = normalizeRegroupLabel(body.label);
        if (containsSevereText(label)) {
          countFilterRejection(adminStatsStore);
          return sendJson(res, 400, { error: 'objectionable_content' });
        }
        point = { lat: body.lat as number, lon: body.lon as number, label };
      }
      const r = await rideStore.setRegroupPoint(id, actorId, point);
      // Riders with the app in a pocket hear about it too: the same words
      // the app speaks, on every other member's devices. One per ride, so a
      // moved point replaces the last one.
      const regroup = r.ok ? r.ride.regroup : null;
      const body = regroup ? regroupAnnouncement(null, regroup, false) : null;
      if (r.ok && body) {
        for (const memberId of r.ride.memberIds) {
          if (memberId === actorId) continue;
          void pushNotifier.notify(memberId, 'regroup', { title: 'Regroup point', body, route: '#map', tag: `regroup:${id}` });
        }
      }
      return r.ok ? sendJson(res, 200, { regroup: r.ride.regroup }) : sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
    }
    if (req.method === 'PUT' && s[2] === 'location-sharing') {
      const body = await readJsonBody(req);
      if (typeof body.enabled !== 'boolean') return sendJson(res, 400, { error: 'enabled must be a boolean' });
      const r = await rideStore.setMemberLocationSharing(id, actorId, body.enabled);
      return r.ok ? sendJson(res, 200, { enabled: body.enabled }) : sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
    }
    if (req.method === 'POST' && s[2] === 'location') {
      const receivedAt = Date.now();
      const body = await readJsonBody(req);
      if (!isCoordinate(body.lat, body.lon)) return sendJson(res, 400, { error: 'valid lat and lon are required' });
      if (body.batteryLow !== undefined && typeof body.batteryLow !== 'boolean') return sendJson(res, 400, { error: 'batteryLow must be a boolean' });
      const r = await rideStore.updateMemberLocation(id, actorId, body.lat as number, body.lon as number, body.batteryLow === true, receivedAt);
      if (!r.ok) return sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
      return sendJson(res, 200, { locations: await visibleRideLocationsFor(actorId, r.locations) });
    }
    if (req.method === 'GET' && s[2] === 'locations') {
      const r = await rideStore.getMemberLocations(id, actorId);
      if (!r.ok) return sendJson(res, r.reason === 'not_found' ? 404 : 403, { error: r.reason });
      // A private-ride membership is not permission to bypass an explicit
      // block. Preserve the actor's own shared fix, but never disclose a
      // blocked peer's precise coordinates in either direction.
      return sendJson(res, 200, { locations: await visibleRideLocationsFor(actorId, r.locations) });
    }
  }
  return NOT_HANDLED;
}

function coordinate(value: unknown): { lat: number; lon: number } | null {
  if (!value || typeof value !== 'object' || !('lat' in value) || !('lon' in value) || !isCoordinate(value.lat, value.lon)) return null;
  return { lat: value.lat as number, lon: value.lon as number };
}
