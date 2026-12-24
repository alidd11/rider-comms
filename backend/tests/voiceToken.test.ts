import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authenticatedFetch, clearSharedTestState, startTestServer, postJson } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { getPool } from '../src/db.ts';

const FAKE_CREDS = { apiKey: 'fake-key', apiSecret: 'fake-secret-at-least-32-bytes-long!!', url: 'wss://example.livekit.cloud' };

// rideStore and presenceStore/profileStore are Postgres-backed (see db.ts)
// — every test below that creates a ride or touches presence needs
// DATABASE_URL pointing at a reachable Postgres instance and is skipped
// otherwise, rather than failing every run in a sandbox with no database.
const hasDatabase = Boolean(process.env.DATABASE_URL);
const needsDb = { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed test' };

describe('POST /voice/token', () => {
  beforeEach(async () => {
    if (hasDatabase) await getPool().query('TRUNCATE presence_zone_pairs, rider_presence, presence_movement_anchors');
  });

  it('returns 503 when LiveKit credentials are not configured', async () => {
    const ctx = startTestServer({ liveKitCredentials: null });
    await ctx.ready;
    const res = await postJson(ctx, 'alice', '/voice/token', { target: 'ride', rideId: 'whatever' });
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { error: 'voice_not_configured' });
    await ctx.close();
  });

  describe('with LiveKit configured', () => {
    let ctx: TestServer;
    // Start from a clean slate: a run cut short can leave blocks or presence
    // behind (alice blocked bob), which silently empties later Nearby results.
    before(async () => { await clearSharedTestState(); ctx = startTestServer({ liveKitCredentials: FAKE_CREDS, liveKitRoomAdmin: {} }); await ctx.ready; });
    after(() => ctx.close());

    it('mints a ride token only for an actual member of that ride', needsDb, async () => {
      const created = await (await postJson(ctx, 'host', '/rides', {})).json() as { rideId: string };

      const memberRes = await postJson(ctx, 'host', '/voice/token', { target: 'ride', rideId: created.rideId });
      assert.equal(memberRes.status, 200);
      const memberBody = await memberRes.json() as { token: string; url: string };
      assert.equal(memberBody.url, FAKE_CREDS.url);
      assert.equal(memberBody.token.split('.').length, 3);
      const ridePayload = JSON.parse(Buffer.from(memberBody.token.split('.')[1], 'base64url').toString('utf8'));
      assert.ok(ridePayload.exp - ridePayload.nbf <= 61, 'private ride tokens must be short-lived');

      const strangerRes = await postJson(ctx, 'stranger', '/voice/token', { target: 'ride', rideId: created.rideId });
      assert.equal(strangerRes.status, 403);

      const missingRes = await postJson(ctx, 'host', '/voice/token', { target: 'ride', rideId: 'no-such-ride' });
      assert.equal(missingRes.status, 404);
    });

    it('returns no public voice rooms when the rider has no current proximity pairs', needsDb, async () => {
      const res = await postJson(ctx, 'alice', '/voice/token', { target: 'channel' });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { connections: [], refreshAfterMs: 20_000, authorizationLeaseMs: 60_000 });
    });

    it('mints one pair-isolated public room for each current unblocked peer', needsDb, async () => {
      await ctx.profileStore.update('alice', { shareLocation: true });
      await ctx.profileStore.update('bob', { shareLocation: true });
      const now = Date.now();
      assert.equal((await postJson(ctx, 'alice', '/presence', { lat: 51.5, lon: -0.1, accuracyMeters: 5, recordedAt: now })).status, 200);
      assert.equal((await postJson(ctx, 'bob', '/presence', { lat: 51.5001, lon: -0.1, accuracyMeters: 5, recordedAt: now + 1 })).status, 200);

      const res = await postJson(ctx, 'alice', '/voice/token', { target: 'channel' });
      assert.equal(res.status, 200);
      const body = await res.json() as {
        connections: Array<{ peerId: string; token: string; url: string }>;
        refreshAfterMs: number;
        authorizationLeaseMs: number;
      };
      assert.equal(body.refreshAfterMs, 20_000);
      assert.equal(body.authorizationLeaseMs, 60_000);
      assert.equal(body.connections.length, 1);
      assert.equal(body.connections[0].peerId, 'bob');
      assert.equal(body.connections[0].url, FAKE_CREDS.url);
      const payload = JSON.parse(Buffer.from(body.connections[0].token.split('.')[1], 'base64url').toString('utf8'));
      assert.match(payload.video.room, /^proximity:[a-f0-9]{32}$/);
      assert.equal(payload.video.canSubscribe, true);
      assert.equal(payload.video.canPublish, true);
      assert.deepEqual(payload.video.canPublishSources, ['microphone']);
      assert.equal(payload.video.canPublishData, false);

      // Both real devices must be authorised into the exact same pair room.
      // A one-sided token test can pass while the reverse token accidentally
      // targets a different room, which would look connected but stay silent.
      const reverseRes = await postJson(ctx, 'bob', '/voice/token', { target: 'channel' });
      assert.equal(reverseRes.status, 200);
      const reverseBody = await reverseRes.json() as {
        connections: Array<{ peerId: string; token: string; url: string }>;
        refreshAfterMs: number;
        authorizationLeaseMs: number;
      };
      assert.equal(reverseBody.refreshAfterMs, 20_000);
      assert.equal(reverseBody.authorizationLeaseMs, 60_000);
      assert.equal(reverseBody.connections.length, 1);
      assert.equal(reverseBody.connections[0].peerId, 'alice');
      assert.equal(reverseBody.connections[0].url, FAKE_CREDS.url);
      const reversePayload = JSON.parse(Buffer.from(reverseBody.connections[0].token.split('.')[1], 'base64url').toString('utf8'));
      assert.equal(reversePayload.video.room, payload.video.room);

      assert.equal((await postJson(ctx, 'alice', '/blocks', { riderId: 'bob' })).status, 200);
      const blocked = await postJson(ctx, 'alice', '/voice/token', { target: 'channel' });
      assert.deepEqual(await blocked.json(), { connections: [], refreshAfterMs: 20_000, authorizationLeaseMs: 60_000 });
    });

    it('rechecks a narrower or expired range in both directions even while a pair row is cached', needsDb, async () => {
      const a = 'range-rider-a';
      const b = 'range-rider-b';
      for (const id of [a, b]) await ctx.profileStore.update(id, { shareLocation: true });
      const now = Date.now();
      await getPool().query("UPDATE rider_profiles SET zone_tier = 'premium', zone_tier_expires_at = $1 WHERE rider_id = ANY($2)", [now + 60_000, [a, b]]);
      for (const [i, id] of [a, b].entries()) {
        const fix = await postJson(ctx, id, '/presence', { lat: 51.5 + i * 2 / 69, lon: -0.1, accuracyMeters: 5, recordedAt: now });
        assert.equal(fix.status, 200);
        assert.equal((await fix.json() as { radiusMiles: number }).radiusMiles, 6);
      }
      const peers = async (id: string) => {
        const response = await postJson(ctx, id, '/voice/token', { target: 'channel' });
        assert.equal(response.status, 200);
        return (await response.json() as { connections: Array<{ peerId: string }> }).connections.map(x => x.peerId);
      };
      assert.deepEqual(await peers(a), [b]);
      assert.deepEqual(await peers(b), [a]);
      // Directly update the stored preference, deliberately leaving the old pair in place.
      const updated = await ctx.profileStore.update(a, { nearbyRangeMiles: 1 });
      assert.equal(updated.ok, true);
      assert.deepEqual(await peers(a), []);
      assert.deepEqual(await peers(b), []);
      await getPool().query('UPDATE rider_profiles SET nearby_range_miles = NULL, zone_tier_expires_at = $1 WHERE rider_id = $2', [now - 1, a]);
      assert.deepEqual(await peers(a), []);
      assert.deepEqual(await peers(b), []);
    });

    it('persists the chosen range privately, rejects over-plan input and drops wider pairs on a confirmed save', needsDb, async () => {
      const a = 'range-free-a';
      const b = 'range-free-b';
      const profileUrl = `/riders/${a}/profile`;
      for (const id of [a, b]) await ctx.profileStore.update(id, { shareLocation: true });
      const now = Date.now();
      const save = (nearbyRangeMiles: number) => authenticatedFetch(ctx, a, profileUrl, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nearbyRangeMiles }),
      });
      assert.equal((await save(6)).status, 400);
      assert.equal((await save(0.2)).status, 400);
      assert.equal((await save(0.5)).status, 200);
      const self = await authenticatedFetch(ctx, a, profileUrl);
      assert.equal((await self.json() as { nearbyRangeMiles: number }).nearbyRangeMiles, 0.5);
      const stranger = await authenticatedFetch(ctx, b, `/profiles/${a}`);
      assert.equal(stranger.status, 200);
      assert.equal('nearbyRangeMiles' in (await stranger.json() as object), false);
      const sendFix = (id: string, shift: number, time: number) => postJson(ctx, id, '/presence', {
        lat: 51.5 + shift / 69, lon: -0.1, accuracyMeters: 5, recordedAt: time,
      });
      assert.equal((await sendFix(a, 0, now)).status, 200);
      const far = await sendFix(b, 0.75, now);
      assert.deepEqual((await far.json() as { inZoneWith: string[] }).inZoneWith, []);
      assert.equal((await save(1)).status, 200);
      const pair = await sendFix(a, 0, now + 1);
      assert.deepEqual((await pair.json() as { inZoneWith: string[] }).inZoneWith, [b]);
      assert.equal((await save(0.5)).status, 200);
      const removed = await postJson(ctx, b, '/voice/token', { target: 'channel' });
      assert.deepEqual((await removed.json() as { connections: unknown[] }).connections, []);
    });

    it('ejects both riders from an authorised public pair room when either rider blocks', needsDb, async () => {
      const revocations: Array<{ riderA: string; riderB: string; riderId: string; revokedAt: number | undefined }> = [];
      const isolated = startTestServer({
        liveKitCredentials: FAKE_CREDS,
        liveKitRoomAdmin: {
          revokeProximityParticipant: async (riderA, riderB, riderId, revokedAt) => {
            revocations.push({ riderA, riderB, riderId, revokedAt });
          },
        },
      });
      await isolated.ready;
      try {
        await isolated.profileStore.update('public-block-alice', { shareLocation: true });
        await isolated.profileStore.update('public-block-bob', { shareLocation: true });
        const now = Date.now();
        assert.equal((await postJson(isolated, 'public-block-alice', '/presence', {
          lat: 51.5, lon: -0.1, accuracyMeters: 5, recordedAt: now,
        })).status, 200);
        assert.equal((await postJson(isolated, 'public-block-bob', '/presence', {
          lat: 51.5001, lon: -0.1, accuracyMeters: 5, recordedAt: now + 1,
        })).status, 200);

        const beforeBlock = await postJson(isolated, 'public-block-alice', '/voice/token', { target: 'channel' });
        assert.equal(beforeBlock.status, 200);
        const beforeBlockBody = await beforeBlock.json() as { connections: Array<{ peerId: string }> };
        assert.deepEqual(beforeBlockBody.connections.map((connection) => connection.peerId), ['public-block-bob']);

        assert.equal((await postJson(isolated, 'public-block-alice', '/blocks', { riderId: 'public-block-bob' })).status, 200);
        assert.equal(revocations.length, 2);
        assert.deepEqual(revocations.map((entry) => entry.riderId), ['public-block-alice', 'public-block-bob']);
        assert.ok(revocations.every((entry) => entry.riderA === 'public-block-alice' && entry.riderB === 'public-block-bob'));
        assert.equal(revocations[0].revokedAt, revocations[1].revokedAt);
        assert.equal(typeof revocations[0].revokedAt, 'number');

        const actorAfterBlock = await postJson(isolated, 'public-block-alice', '/voice/token', { target: 'channel' });
        assert.equal(actorAfterBlock.status, 200);
        assert.deepEqual((await actorAfterBlock.json() as { connections: unknown[] }).connections, []);

        const peerAfterBlock = await postJson(isolated, 'public-block-bob', '/voice/token', { target: 'channel' });
        assert.equal(peerAfterBlock.status, 200);
        assert.deepEqual((await peerAfterBlock.json() as { connections: unknown[] }).connections, []);
      } finally {
        await isolated.close();
      }
    });

    it('hangs up a Nearby pair when they part, go offline, or stop sharing location', needsDb, async () => {
      const revocations: Array<{ riderA: string; riderB: string; riderId: string }> = [];
      const isolated = startTestServer({
        liveKitCredentials: FAKE_CREDS,
        liveKitRoomAdmin: {
          revokeProximityParticipant: async (riderA, riderB, riderId) => { revocations.push({ riderA, riderB, riderId }); },
        },
      });
      await isolated.ready;
      const hungUp = async (a: string, b: string) => {
        for (let attempt = 0; attempt < 40 && !revocations.some((entry) => [entry.riderA, entry.riderB].sort().join() === [a, b].sort().join()); attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        const pair = revocations.filter((entry) => [entry.riderA, entry.riderB].sort().join() === [a, b].sort().join());
        assert.deepEqual(pair.map((entry) => entry.riderId).sort(), [a, b].sort());
        revocations.length = 0;
      };
      const fix = (rider: string, lat: number, fixAgeMs = 0) =>
        postJson(isolated, rider, '/presence', { lat, lon: -0.1, accuracyMeters: 5, fixAgeMs });
      try {
        for (const rider of ['part-alice', 'part-bob', 'part-cara']) await isolated.profileStore.update(rider, { shareLocation: true });

        // Out of range: about 1.2 miles apart on the free 1-mile radius.
        assert.equal((await fix('part-alice', 51.5)).status, 200);
        assert.equal((await fix('part-bob', 51.5001, 25_000)).status, 200);
        assert.equal((await fix('part-bob', 51.518)).status, 200);
        await hungUp('part-alice', 'part-bob');

        // Go live off (DELETE /presence) hangs up every pair.
        assert.equal((await fix('part-cara', 51.5002)).status, 200);
        const offline = await authenticatedFetch(isolated, 'part-cara', '/presence', { method: 'DELETE' });
        assert.equal(offline.status, 200);
        await hungUp('part-alice', 'part-cara');

        // Switching location sharing off does the same.
        assert.equal((await fix('part-cara', 51.5002)).status, 200);
        revocations.length = 0;
        const put = await authenticatedFetch(isolated, 'part-cara', '/riders/part-cara/profile', { method: 'PUT', body: JSON.stringify({ shareLocation: false }) });
        assert.equal(put.status, 200);
        await hungUp('part-alice', 'part-cara');
      } finally {
        await isolated.close();
      }
    });

    it('selects reciprocal closest Nearby Voice peers, at most eight even in a crowd', needsDb, async () => {
      const riders = Array.from({ length: 10 }, (_, index) => `crowd-${String(index).padStart(2, '0')}`);
      await ctx.profileStore.update('crowd-me', { shareLocation: true });
      assert.equal((await postJson(ctx, 'crowd-me', '/presence', { lat: 51.5, lon: -0.1, accuracyMeters: 5, fixAgeMs: 0 })).status, 200);
      // Listed out of order on purpose; the farthest is about 0.6 miles away.
      for (const [index, rider] of [...riders].reverse().entries()) {
        await ctx.profileStore.update(rider, { shareLocation: true });
        const step = riders.length - index;
        assert.equal((await postJson(ctx, rider, '/presence', { lat: 51.5 + step * 0.0009, lon: -0.1, accuracyMeters: 5, fixAgeMs: 0 })).status, 200);
      }
      const response = await postJson(ctx, 'crowd-me', '/voice/token', { target: 'channel' });
      assert.equal(response.status, 200);
      const { connections } = await response.json() as { connections: Array<{ peerId: string }> };
      const actorPeers = connections.map((connection) => connection.peerId);
      assert.ok(actorPeers.length > 0, 'the cap must not suppress all calls');
      assert.ok(actorPeers.length <= 8);
      assert.ok(actorPeers.includes(riders[0]), 'the closest mutually eligible rider is selected');
      assert.ok(actorPeers.every((id) => riders.slice(0, 8).includes(id)));

      // Inspect the entire crowded graph: independent top-eight selection
      // used to authorise some of these edges on only one endpoint.
      const graph = new Map<string, string[]>([['crowd-me', actorPeers]]);
      for (const id of riders) {
        const peerResponse = await postJson(ctx, id, '/voice/token', { target: 'channel' });
        assert.equal(peerResponse.status, 200);
        const peerBody = await peerResponse.json() as { connections: Array<{ peerId: string }> };
        const peerIds = peerBody.connections.map((connection) => connection.peerId);
        assert.ok(peerIds.length <= 8);
        graph.set(id, peerIds);
      }
      for (const [id, peers] of graph) {
        for (const peer of peers) {
          assert.ok(graph.get(peer)?.includes(id), `one-sided voice edge: ${id} -> ${peer}`);
        }
      }
      // A rider who is close enough for discovery but falls outside a
      // reciprocal top-eight ranking must not get an unusable token.
      assert.ok(!actorPeers.includes(riders[7]), 'eighth closest is not reciprocal in this cluster');
    });

    it('ejects a blocked rider from shared private voice and denies a fresh token', needsDb, async () => {
      const revocations: Array<{ rideId: string; riderId: string }> = [];
      const isolated = startTestServer({
        liveKitCredentials: FAKE_CREDS,
        liveKitRoomAdmin: {
          revokeRideParticipant: async (rideId, riderId) => { revocations.push({ rideId, riderId }); },
        },
      });
      await isolated.ready;
      try {
        const created = await (await postJson(isolated, 'voice-block-host', '/rides', {})).json() as { rideId: string; code: string };
        assert.equal((await postJson(isolated, 'voice-block-member', '/rides/join', { code: created.code })).status, 200);
        assert.equal((await postJson(isolated, 'voice-block-member', '/voice/token', { target: 'ride', rideId: created.rideId })).status, 200);

        assert.equal((await postJson(isolated, 'voice-block-host', '/blocks', { riderId: 'voice-block-member' })).status, 200);
        assert.deepEqual(revocations, [{ rideId: created.rideId, riderId: 'voice-block-member' }]);

        const blockedToken = await postJson(isolated, 'voice-block-member', '/voice/token', { target: 'ride', rideId: created.rideId });
        assert.equal(blockedToken.status, 403);
        assert.deepEqual(await blockedToken.json(), { error: 'blocked' });

        // Blocking is directional for room admission: the blocker remains
        // authorised after the blocked participant has been ejected.
        assert.equal((await postJson(isolated, 'voice-block-host', '/voice/token', { target: 'ride', rideId: created.rideId })).status, 200);
      } finally {
        await isolated.close();
      }
    });

    it('revokes private voice on leave, host removal, and ride end', needsDb, async () => {
      const revocations: Array<{ rideId: string; riderId: string }> = [];
      const isolated = startTestServer({
        liveKitCredentials: FAKE_CREDS,
        liveKitRoomAdmin: {
          revokeRideParticipant: async (rideId, riderId) => { revocations.push({ rideId, riderId }); },
        },
      });
      await isolated.ready;
      try {
        const leaveRide = await (await postJson(isolated, 'voice-leave-host', '/rides', {})).json() as { rideId: string; code: string };
        await postJson(isolated, 'voice-leave-member', '/rides/join', { code: leaveRide.code });
        assert.equal((await postJson(isolated, 'voice-leave-member', `/rides/${leaveRide.rideId}/leave`, {})).status, 200);

        const removeRide = await (await postJson(isolated, 'voice-remove-host', '/rides', {})).json() as { rideId: string; code: string };
        await postJson(isolated, 'voice-remove-member', '/rides/join', { code: removeRide.code });
        assert.equal((await fetch(`${isolated.baseUrl()}/rides/${removeRide.rideId}/members/voice-remove-member`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${isolated.authStore.createTestSession('voice-remove-host').token}` },
        })).status, 200);

        const endRide = await (await postJson(isolated, 'voice-end-host', '/rides', {})).json() as { rideId: string; code: string };
        await postJson(isolated, 'voice-end-member', '/rides/join', { code: endRide.code });
        assert.equal((await fetch(`${isolated.baseUrl()}/rides/${endRide.rideId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${isolated.authStore.createTestSession('voice-end-host').token}` },
        })).status, 200);

        assert.deepEqual(revocations, [
          { rideId: leaveRide.rideId, riderId: 'voice-leave-member' },
          { rideId: removeRide.rideId, riderId: 'voice-remove-member' },
          { rideId: endRide.rideId, riderId: 'voice-end-host' },
          { rideId: endRide.rideId, riderId: 'voice-end-member' },
        ]);
      } finally {
        await isolated.close();
      }
    });

    it('ejects a deleted account from every ride it belongs to', needsDb, async () => {
      const revocations: Array<{ rideId: string; riderId: string }> = [];
      const isolated = startTestServer({
        liveKitCredentials: FAKE_CREDS,
        liveKitRoomAdmin: {
          revokeRideParticipant: async (rideId, riderId) => { revocations.push({ rideId, riderId }); },
        },
      });
      await isolated.ready;
      try {
        const first = await (await postJson(isolated, 'voice-delete-host-a', '/rides', {})).json() as { rideId: string; code: string };
        const second = await (await postJson(isolated, 'voice-delete-host-b', '/rides', {})).json() as { rideId: string; code: string };
        assert.equal((await postJson(isolated, 'voice-delete-member', '/rides/join', { code: first.code })).status, 200);
        assert.equal((await postJson(isolated, 'voice-delete-member', '/rides/join', { code: second.code })).status, 200);

        const deleted = await fetch(`${isolated.baseUrl()}/auth/me`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${isolated.authStore.createTestSession('voice-delete-member').token}` },
        });
        assert.equal(deleted.status, 200);
        assert.deepEqual(
          revocations.filter((entry) => entry.riderId === 'voice-delete-member').map((entry) => entry.rideId).sort(),
          [first.rideId, second.rideId].sort(),
        );
      } finally {
        await isolated.close();
      }
    });

    it('rejects an unknown target', async () => {
      const res = await postJson(ctx, 'bob', '/voice/token', { target: 'bogus' });
      assert.equal(res.status, 400);
    });
  });
});
