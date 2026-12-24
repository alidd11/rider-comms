import { appSwitches } from '../appSwitches.ts';
import { RIDE_VOICE_TOKEN_TTL_SECONDS, mintVoiceToken, proximityRoomName, rideRoomName } from '../liveKitToken.ts';
import { RideHostAllowanceError } from '../rideStore.ts';
import { PresenceStore, ImplausibleLocationJumpError, StaleLocationFixError } from '../presenceStore.ts';
import { consumeRateLimit, isCoordinate, rateLimitSubject, readJsonBody, sendJson } from '../serverHttp.ts';
import { effectiveNearbyRange } from '@rider-comms/shared';
import type { Rider } from '@rider-comms/shared';
import { MAX_NEARBY_VOICE_PEERS, MAX_PRESENCE_ACCURACY_METERS, MAX_PRESENCE_FIX_AGE_MS, MAX_PRESENCE_FUTURE_SKEW_MS, NOT_HANDLED, PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS, PROXIMITY_VOICE_REFRESH_MS, PROXIMITY_VOICE_TOKEN_TTL_SECONDS, rideBody } from './context.ts';
import type { RouteContext } from './context.ts';

/** Takes a rider off Nearby and hangs up every Nearby Voice call they were in. */
export async function goOffline(ctx: Pick<RouteContext, 'presenceStore' | 'revokeProximityVoiceParticipants'>, riderId: string): Promise<void> {
  // Pairs cascade away with the presence row, so read them first.
  const peerIds = await ctx.presenceStore.getPairedRiderIds(riderId);
  await ctx.presenceStore.removeRider(riderId);
  for (const peerId of peerIds) void ctx.revokeProximityVoiceParticipants(riderId, peerId);
}

/** Dashboard funnel bookkeeping; a failure here must never fail the rider's request. */
function recordMilestone(stats: RouteContext['adminStatsStore'], riderId: string, milestone: 'ride' | 'nearby'): void {
  void stats.recordMilestone(riderId, milestone).catch(() => {});
}

export async function handleLiveRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, url, address, actorId, rideStore, presenceStore, profileStore, moderationStore, rateLimitStore, liveKitCredentials, adminStatsStore, revokeProximityVoiceParticipants } = ctx;
  if (req.method === 'POST' && url.pathname === '/rides') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'ride_create'))) return;
    const created = await rideStore.createRide(actorId).catch((error: unknown) => {
      if (error instanceof RideHostAllowanceError) return error;
      throw error;
    });
    if (created instanceof RideHostAllowanceError) return sendJson(res, 403, { error: created.code });
    const { ride, codeRecord } = created;
    void adminStatsStore.increment('rides_started').catch(() => { /* A missed dashboard count must never fail a ride. */ });
    recordMilestone(adminStatsStore, actorId, 'ride');
    return sendJson(res, 201, { ...rideBody(ride), code: codeRecord.code, expiresAt: codeRecord.expiresAt });
  }
  if (req.method === 'POST' && url.pathname === '/rides/join') {
    const body = await readJsonBody(req);
    if (typeof body.code !== 'string' || !/^[A-Z2-9]{6}$/i.test(body.code)) return sendJson(res, 400, { error: 'a valid 6-character code is required' });
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'ride_join_rider'))) return;
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'ride_join_ip'))) return;
    const result = await rideStore.joinRide(body.code, actorId);
    if (!result.ok) {
      // A removed rider gets the same answer as a wrong code: nothing to retry.
      const status = result.reason === 'ride_full' ? 409 : 404;
      if (result.reason === 'removed_by_host') return sendJson(res, 404, { error: 'invalid_or_expired' });
      return sendJson(res, status, { error: result.reason });
    }
    recordMilestone(adminStatsStore, actorId, 'ride');
    return sendJson(res, 200, { rideId: result.rideId });
  }
  if (req.method === 'POST' && url.pathname === '/presence') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'presence'))) return;
    const body = await readJsonBody(req);
    if (!isCoordinate(body.lat, body.lon)) return sendJson(res, 400, { error: 'valid lat and lon are required' });
    if (typeof body.accuracyMeters !== 'number' || !Number.isFinite(body.accuracyMeters) || body.accuracyMeters < 0 || body.accuracyMeters > MAX_PRESENCE_ACCURACY_METERS) {
      return sendJson(res, 400, { error: 'location accuracy must be between 0 and 100 metres' });
    }
    const now = Date.now();
    // Clients send the fix's age measured on the device (fixAgeMs), because a
    // phone clock a few seconds off ours made fresh fixes look stale or from
    // the future. Older clients send only the absolute recordedAt.
    let recordedAt: number;
    if (typeof body.fixAgeMs === 'number' && Number.isFinite(body.fixAgeMs)) {
      if (body.fixAgeMs < -MAX_PRESENCE_FUTURE_SKEW_MS || body.fixAgeMs > MAX_PRESENCE_FIX_AGE_MS) {
        return sendJson(res, 400, { error: 'location fix timestamp is stale or invalid' });
      }
      recordedAt = now - Math.max(0, body.fixAgeMs);
    } else if (typeof body.recordedAt === 'number' && Number.isFinite(body.recordedAt) && body.recordedAt >= now - MAX_PRESENCE_FIX_AGE_MS && body.recordedAt <= now + MAX_PRESENCE_FUTURE_SKEW_MS) {
      recordedAt = body.recordedAt;
    } else {
      return sendJson(res, 400, { error: 'location fix timestamp is stale or invalid' });
    }
    const profile = await profileStore.getOrCreate(actorId);
    if (!profile.shareLocation) {
      await goOffline(ctx, actorId);
      return sendJson(res, 403, { error: 'location_sharing_disabled' });
    }
    // Native fixes can have sub-millisecond precision; PostgreSQL stores whole milliseconds.
    const rider: Rider = { id: actorId, location: { lat: body.lat as number, lon: body.lon as number }, radiusMiles: effectiveNearbyRange(profile.zoneTier, profile.nearbyRangeMiles), radiusIsExplicit: profile.nearbyRangeMiles != null, updatedAt: Math.trunc(recordedAt) };
    let presenceResult: Awaited<ReturnType<PresenceStore['updatePresence']>>;
    try {
      presenceResult = await presenceStore.updatePresence({ ...rider, accuracyMeters: body.accuracyMeters });
    } catch (error) {
      if (error instanceof StaleLocationFixError) return sendJson(res, 409, { error: 'out_of_order_location_fix' });
      if (error instanceof ImplausibleLocationJumpError) return sendJson(res, 422, { error: 'implausible_location_jump' });
      throw error;
    }
    recordMilestone(adminStatsStore, actorId, 'nearby');
    const inZonePeerIds = presenceStore.ridersInZoneWith(actorId, presenceResult.zonePairs);
    const actorTransitions = presenceResult.transitions.filter((transition) => transition.a === actorId || transition.b === actorId);
    // Out of range ends the call now, not when the apps next refresh. Both
    // apps already drop the pair on this transition; this enforces it.
    for (const { a, b } of actorTransitions.filter((transition) => transition.type === 'left')) {
      void revokeProximityVoiceParticipants(a, b);
    }
    const transitionPeerIds = actorTransitions.map((transition) => transition.a === actorId ? transition.b : transition.a);
    const allowedPeerIds = new Set(await moderationStore.filterAllowedPeerIds(actorId, [...inZonePeerIds, ...transitionPeerIds]));
    return sendJson(res, 200, {
      inZoneWith: inZonePeerIds.filter((peerId) => allowedPeerIds.has(peerId)),
      // Rebuilt field by field so nothing but the pair and event type
      // (never a distance) is ever serialised to the client.
      transitions: actorTransitions
        .filter((transition) => allowedPeerIds.has(transition.a === actorId ? transition.b : transition.a))
        .map(({ a, b, type }) => ({ a, b, type })),
      radiusMiles: rider.radiusMiles,
    });
  }
  if (req.method === 'DELETE' && url.pathname === '/presence') {
    // Shares the presence budget: going offline and back on is otherwise a
    // way to re-probe who is in range faster than the fix rate allows.
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'presence'))) return;
    await goOffline(ctx, actorId);
    return sendJson(res, 200, {});
  }
  if (req.method === 'POST' && url.pathname === '/voice/token') {
    if (!liveKitCredentials) return sendJson(res, 503, { error: 'voice_not_configured' });
    const body = await readJsonBody(req);
    if (body.target === 'ride') {
      if (typeof body.rideId !== 'string') return sendJson(res, 400, { error: 'rideId is required' });
      const result = await rideStore.getRideForMember(body.rideId, actorId);
      if (!result.ok) return sendJson(res, result.reason === 'not_found' ? 404 : 403, { error: result.reason });
      const otherMemberIds = [...result.ride.memberIds].filter((riderId) => riderId !== actorId);
      if (await moderationStore.isBlockedByAny(actorId, otherMemberIds)) {
        return sendJson(res, 403, { error: 'blocked' });
      }
      await rideStore.keepRideActive(result.ride.id);
      const voiceToken = await mintVoiceToken(
        liveKitCredentials,
        actorId,
        rideRoomName(result.ride.id),
        RIDE_VOICE_TOKEN_TTL_SECONDS,
      );
      return sendJson(res, 200, voiceToken);
    }
    if (body.target === 'channel') {
      // Paused from the Staff Hub: no calls, and the app keeps waiting
      // without the microphone until the next refresh finds it on again.
      if (!(await appSwitches.isOn('nearby_voice'))) {
        return sendJson(res, 200, {
          connections: [],
          paused: true,
          refreshAfterMs: PROXIMITY_VOICE_REFRESH_MS,
          authorizationLeaseMs: PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS,
        });
      }
      const peerIds = await presenceStore.getMutualVoicePeerIds(actorId, Date.now(), MAX_PRESENCE_FIX_AGE_MS, MAX_NEARBY_VOICE_PEERS);
      // The store applies bilateral blocks before ranking. Recheck at the
      // token boundary too, in case a block arrived after the ranking query.
      const authorisedPeerIds = await moderationStore.filterAllowedPeerIds(actorId, peerIds);
      const connections = await Promise.all(authorisedPeerIds.map(async (peerId) => ({
        peerId,
        ...(await mintVoiceToken(
          liveKitCredentials,
          actorId,
          proximityRoomName(actorId, peerId),
          PROXIMITY_VOICE_TOKEN_TTL_SECONDS
        )),
      })));
      return sendJson(res, 200, {
        connections,
        refreshAfterMs: PROXIMITY_VOICE_REFRESH_MS,
        authorizationLeaseMs: PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS,
      });
    }
    return sendJson(res, 400, { error: "target must be 'ride' or 'channel'" });
  }
  return NOT_HANDLED;
}
