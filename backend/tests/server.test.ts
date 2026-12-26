import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { authenticatedFetch, clearSharedTestState, postJson, startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';
import { parseAllowedOrigins } from '../src/server.ts';
import type { ApiRequestLog } from '../src/server.ts';
import { DirectionsProviderError } from '../src/directionsProvider.ts';
import { PlacesProviderError } from '../src/placesProvider.ts';
import type { PlaceSearchRequest } from '../src/placesProvider.ts';
import { getPool } from '../src/db.ts';
import { ProfileStore } from '../src/profileStore.ts';
import { RideStore } from '../src/rideStore.ts';

// DELETE /auth/me deletes the rider's rows in one transaction
// (accountDeletionStore.ts); profileStore/rideStore/presenceStore are now Postgres-backed
// too — every test in this block that touches one of them needs
// DATABASE_URL pointing at a reachable Postgres instance and is skipped
// otherwise, rather than failing every run in a sandbox with no database.
const hasDatabase = Boolean(process.env.DATABASE_URL);
const needsDb = { skip: !hasDatabase && 'DATABASE_URL not set; skipping Postgres-backed test' };

describe('authenticated API', () => {
  let ctx: TestServer;
  before(async () => {
    await clearSharedTestState();
    ctx = startTestServer({ rideStore: new RideStore(Date.now, true) });
    await ctx.ready;
  });
  after(() => ctx.close());
  it('keeps health public and protects product endpoints', async () => { assert.equal((await fetch(`${ctx.baseUrl()}/health`)).status, 200); assert.equal((await fetch(`${ctx.baseUrl()}/rides`, { method: 'POST' })).status, 401); });
  it('does not expose disposable guest authentication', async () => {
    const unauthenticated = await fetch(`${ctx.baseUrl()}/auth/guest`, { method: 'POST' });
    assert.equal(unauthenticated.status, 401);
    assert.deepEqual(await unauthenticated.json(), { error: 'unauthorized' });

    const authenticated = await authenticatedFetch(ctx, 'legacy-client', '/auth/guest', { method: 'POST' });
    assert.equal(authenticated.status, 404);
    assert.deepEqual(await authenticated.json(), { error: 'not_found' });
  });
  it('limits login attempts per account, not just per address', needsDb, async () => {
    const username = `lockout_${Math.random().toString(36).slice(2, 10)}`;
    const attempt = () => fetch(`${ctx.baseUrl()}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'wrong-password-123' }),
    });
    for (let i = 0; i < 10; i += 1) assert.equal((await attempt()).status, 401, `attempt ${i + 1} is checked normally`);
    const limited = await attempt();
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'rate_limited' });
    // A different account from the same address is unaffected.
    const other = await fetch(`${ctx.baseUrl()}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `${username}_b`, password: 'wrong-password-123' }),
    });
    assert.equal(other.status, 401);
  });
  it('limits accounts created per address', needsDb, async () => {
    const signup = (suffix: string) => fetch(`${ctx.baseUrl()}/auth/signup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `farm_${suffix}`, email: `farm_${suffix}@example.com`, password: 'correct-horse-battery', acceptTerms: true }),
    });
    const suffix = Math.random().toString(36).slice(2, 10);
    try {
      assert.equal((await signup(suffix)).status, 201);
      // Fill the rest of this address's hourly window directly: twenty real
      // signups would hit the shared per-minute auth limit first.
      const { rows } = await getPool().query<{ subject_key: string; created_at: string }>(
        `SELECT subject_key, created_at FROM rate_limit_events WHERE action = 'signup_ip'`,
      );
      assert.equal(rows.length, 1);
      await getPool().query(
        `INSERT INTO rate_limit_events (subject_key, action, created_at)
         SELECT $1, 'signup_ip', $2::bigint FROM generate_series(1, 19)`,
        [rows[0].subject_key, rows[0].created_at],
      );
      const limited = await signup(`${suffix}b`);
      assert.equal(limited.status, 429);
      assert.deepEqual(await limited.json(), { error: 'rate_limited' });
      // Signing in from the same address is unaffected.
      const login = await fetch(`${ctx.baseUrl()}/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `farm_${suffix}`, password: 'correct-horse-battery' }),
      });
      assert.equal(login.status, 200);
    } finally {
      await getPool().query(`DELETE FROM rate_limit_events WHERE action = 'signup_ip'`);
    }
  });
  it('refuses signup without agreement to the Terms, and filters objectionable usernames', needsDb, async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const post = (body: Record<string, unknown>) => fetch(`${ctx.baseUrl()}/auth/signup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const base = { username: `terms_${suffix}`, email: `terms_${suffix}@example.com`, password: 'correct-horse-battery' };
    const refused = await post(base);
    assert.equal(refused.status, 400);
    assert.deepEqual(await refused.json(), { error: 'terms_not_accepted' });
    const rude = await post({ ...base, username: `fuck_${suffix.slice(0, 6)}`, acceptTerms: true });
    assert.equal(rude.status, 400);
    assert.deepEqual(await rude.json(), { error: 'objectionable_username' });
    const created = await post({ ...base, acceptTerms: true });
    assert.equal(created.status, 201);
    assert.equal((await created.json() as { termsAccepted: boolean }).termsAccepted, true);
  });
  it('asks existing accounts to agree to the current Terms before posting, but always allows reports', needsDb, async () => {
    const riderId = `terms-legacy-${Math.random().toString(36).slice(2, 8)}`;
    await getPool().query(
      `INSERT INTO users (id, username, password_hash, email_verified_at) VALUES ($1, $2, 'test-only', now())`,
      [riderId, `tst_${riderId.replace(/-/g, '_')}`],
    );
    try {
      const me = await authenticatedFetch(ctx, riderId, '/auth/me');
      const identity = await me.json() as { termsAccepted: boolean; termsVersion: string };
      assert.equal(identity.termsAccepted, false);
      assert.equal((await postJson(ctx, riderId, '/messages', { toRiderId: 'someone', text: 'hi' })).status, 403);
      const blocked = await postJson(ctx, riderId, '/hideouts', { name: 'x', lat: 51.5, lon: -0.1, participantIds: ['someone'] });
      assert.deepEqual(await blocked.json(), { error: 'terms_acceptance_required' });
      assert.notEqual((await postJson(ctx, riderId, '/reports', { riderId: 'someone', reason: 'spam' })).status, 403);

      const stale = await postJson(ctx, riderId, '/auth/accept-terms', { version: '2000-01-01' });
      assert.equal(stale.status, 409);
      assert.equal((await postJson(ctx, riderId, '/auth/accept-terms', { version: identity.termsVersion })).status, 200);
      assert.equal((await (await authenticatedFetch(ctx, riderId, '/auth/me')).json() as { termsAccepted: boolean }).termsAccepted, true);
    } finally {
      await getPool().query('DELETE FROM users WHERE id = $1', [riderId]);
    }
  });
  it('rejects objectionable profile names and slurs in messages', needsDb, async () => {
    const rejectionsToday = async () => Number((await getPool().query(
      "SELECT coalesce(sum(value), 0) AS n FROM daily_metrics WHERE metric = 'filter_rejections' AND day = (now() AT TIME ZONE 'UTC')::date",
    )).rows[0].n);
    const before = await rejectionsToday();
    const profile = await authenticatedFetch(ctx, 'filter-rider', '/riders/filter-rider/profile', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'Sh1t Rider' }),
    });
    assert.equal(profile.status, 400);
    assert.deepEqual(await profile.json(), { error: 'objectionable_content' });
    const ok = await authenticatedFetch(ctx, 'filter-rider', '/riders/filter-rider/profile', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: 'Sussex Rider' }),
    });
    assert.equal(ok.status, 200);
    const message = await postJson(ctx, 'filter-rider', '/messages', { toRiderId: 'someone', text: 'you f a g o t' });
    assert.equal(message.status, 400);
    assert.deepEqual(await message.json(), { error: 'objectionable_content' });
    // Both rejections are counted for the staff dashboard (fire-and-forget).
    for (let attempt = 0; attempt < 20 && (await rejectionsToday()) - before < 2; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal((await rejectionsToday()) - before, 2);
  });
  it('requires verified email for abuse-sensitive writes while preserving account access', needsDb, async () => {
    const suffix = Math.random().toString(36).slice(2, 10);
    const username = `verify_${suffix}`;
    const email = `${username}@example.com`;
    const signup = await fetch(`${ctx.baseUrl()}/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, email, password: 'correct-horse-battery', deviceName: 'verification-test', acceptTerms: true }),
    });
    assert.equal(signup.status, 201);
    const session = await signup.json() as { riderId: string; token: string; emailVerified: boolean };
    assert.equal(session.emailVerified, false);
    const headers = { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' };

    const me = await fetch(`${ctx.baseUrl()}/auth/me`, { headers });
    assert.equal(me.status, 200);
    assert.equal((await me.json() as { emailVerified: boolean }).emailVerified, false);

    for (const [path, body] of [
      ['/friends/requests', { toRiderId: 'someone' }],
      ['/messages', { toRiderId: 'someone', text: 'hello' }],
      ['/reports', { riderId: 'someone', reason: 'spam' }],
      ['/hideouts', { name: 'Test', lat: 51.5, lon: -0.1, participantIds: ['someone'] }],
      ['/hazards', { type: 'accident', lat: 51.5, lon: -0.1 }],
      ['/scenic-routes', {}],
      ['/presence', { lat: 51.5, lon: -0.1, accuracyMeters: 5, recordedAt: Date.now() }],
      ['/voice/token', { target: 'channel' }],
    ] as const) {
      const response = await fetch(`${ctx.baseUrl()}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
      assert.equal(response.status, 403, path);
      assert.deepEqual(await response.json(), { error: 'email_verification_required' });
    }
    // Starting a ride does not wait for email: delivery is not live yet.
    const ride = await fetch(`${ctx.baseUrl()}/rides`, { method: 'POST', headers, body: JSON.stringify({}) });
    assert.equal(ride.status, 201);

    await getPool().query('UPDATE users SET email_verified_at = now() WHERE id = $1', [session.riderId]);
    const afterVerification = await fetch(`${ctx.baseUrl()}/hazards`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'accident', lat: 51.5, lon: -0.1 }),
    });
    assert.equal(afterVerification.status, 201);

    const deletion = await fetch(`${ctx.baseUrl()}/auth/me`, { method: 'DELETE', headers });
    assert.equal(deletion.status, 200);
  });
  it('logs out and revokes the current token', async () => { const session = ctx.authStore.createTestSession('logout-me'); const headers = { Authorization: `Bearer ${session.token}` }; assert.equal((await fetch(`${ctx.baseUrl()}/auth/logout`, { method: 'POST', headers })).status, 204); assert.equal((await fetch(`${ctx.baseUrl()}/auth/me`, { headers })).status, 401); });
  it('returns the durable limiter retry delay instead of a fixed Retry-After value', async () => {
    const limited = startTestServer({
      rateLimitStore: {
        consume: async (_subjectKey, action) => action === 'hazard_create'
          ? { allowed: false, retryAfterSeconds: 437 }
          : { allowed: true, retryAfterSeconds: 0 },
      },
    });
    await limited.ready;
    try {
      const response = await postJson(limited, 'rate-limited-rider', '/hazards', { type: 'accident', lat: 51.5, lon: -0.1 });
      assert.equal(response.status, 429);
      assert.equal(response.headers.get('retry-after'), '437');
      assert.deepEqual(await response.json(), { error: 'rate_limited' });
    } finally {
      await limited.close();
    }
  });

  it('proxies driving directions through the authenticated backend', async () => {
    const requested: Array<{ origin: { lat: number; lon: number }; destination: { lat: number; lon: number } }> = [];
    const route = {
      coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }],
      steps: [{
        instruction: 'Turn left onto A1',
        maneuver: 'turn-left',
        distanceMeters: 1200,
        durationSeconds: 300,
        start: { lat: 51.5, lon: -0.1 },
        end: { lat: 51.51, lon: -0.11 },
        coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }],
      }],
      distanceMeters: 1200,
      durationSeconds: 300,
    };
    const routed = startTestServer({
      directionsProvider: async (origin, destination) => {
        requested.push({ origin, destination });
        return route;
      },
    });
    await routed.ready;
    try {
      const unauthenticated = await fetch(`${routed.baseUrl()}/directions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: { lat: 51.5, lon: -0.1 }, destination: { lat: 51.51, lon: -0.11 } }),
      });
      assert.equal(unauthenticated.status, 401);

      const invalid = await postJson(routed, 'route-rider', '/directions', {
        origin: { lat: 91, lon: -0.1 },
        destination: { lat: 51.51, lon: -0.11 },
      });
      assert.equal(invalid.status, 400);
      assert.equal(requested.length, 0);

      const response = await postJson(routed, 'route-rider', '/directions', {
        origin: { lat: 51.5, lon: -0.1 },
        destination: { lat: 51.51, lon: -0.11 },
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), route);
      assert.deepEqual(requested, [{
        origin: { lat: 51.5, lon: -0.1 },
        destination: { lat: 51.51, lon: -0.11 },
      }]);
    } finally {
      await routed.close();
    }
  });

  it('routes through a stop on the way, and finds places along the rest of the route', async () => {
    const options: unknown[] = [];
    const searches: unknown[] = [];
    const route = {
      coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }],
      steps: [], distanceMeters: 1200, durationSeconds: 300,
    };
    const server = startTestServer({
      directionsProvider: async (_origin, _destination, avoid) => { options.push(avoid); return route; },
      placesAlongRouteProvider: async (request) => {
        searches.push(request);
        return [{ id: 'p1', name: 'Shell', address: 'A3', lat: 51.505, lon: -0.105, travelSeconds: 900 }];
      },
    });
    await server.ready;
    try {
      const trip = { origin: { lat: 51.5, lon: -0.1 }, destination: { lat: 51.51, lon: -0.11 } };
      assert.equal((await postJson(server, 'stop-rider', '/directions', { ...trip, via: { lat: 'x' } })).status, 400);
      assert.equal((await postJson(server, 'stop-rider', '/directions', { ...trip, via: { lat: 51.505, lon: -0.105 }, avoid: { tolls: true } })).status, 200);
      assert.deepEqual(options, [{ highways: false, tolls: true, ferries: false, via: { lat: 51.505, lon: -0.105 } }]);

      const path = [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }];
      for (const body of [{ query: 'p', path }, { query: 'petrol', path: path.slice(0, 1) }, { query: 'petrol', path: [{ lat: 91, lon: 0 }, path[1]] }]) {
        assert.equal((await postJson(server, 'stop-rider', '/places/along-route', body)).status, 400);
      }
      const found = await postJson(server, 'stop-rider', '/places/along-route', { query: ' petrol station ', path });
      assert.equal(found.status, 200);
      assert.deepEqual(await found.json(), { places: [{ id: 'p1', name: 'Shell', address: 'A3', lat: 51.505, lon: -0.105, travelSeconds: 900 }] });
      assert.deepEqual(searches, [{ query: 'petrol station', path }]);
    } finally {
      await server.close();
    }
  });

  it('says why a search along the route failed', async () => {
    const server = startTestServer({ placesAlongRouteProvider: async () => { throw new PlacesProviderError('places_timeout'); } });
    await server.ready;
    try {
      const response = await postJson(server, 'stop-rider-2', '/places/along-route', { query: 'petrol', path: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }] });
      assert.equal(response.status, 504);
    } finally {
      await server.close();
    }
  });

  it('caches directions responses to avoid re-billing near-identical requests', async () => {
    let providerCalls = 0;
    const route = {
      coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }],
      steps: [{
        instruction: 'Turn left onto A1',
        distanceMeters: 1200,
        durationSeconds: 300,
        start: { lat: 51.5, lon: -0.1 },
        end: { lat: 51.51, lon: -0.11 },
        coordinates: [{ lat: 51.5, lon: -0.1 }, { lat: 51.51, lon: -0.11 }],
      }],
      distanceMeters: 1200,
      durationSeconds: 300,
    };
    const cached = startTestServer({
      directionsProvider: async () => {
        providerCalls += 1;
        return route;
      },
    });
    await cached.ready;
    try {
      const first = await postJson(cached, 'route-cache-rider', '/directions', {
        origin: { lat: 51.5, lon: -0.1 },
        destination: { lat: 51.51, lon: -0.11 },
      });
      assert.equal(first.status, 200);
      assert.equal(providerCalls, 1);

      // A near-identical repeat (e.g. the ETA preview immediately followed
      // by "Start route" from a slightly different GPS fix) must hit the
      // cache, not the upstream provider again.
      const second = await postJson(cached, 'route-cache-rider', '/directions', {
        origin: { lat: 51.50001, lon: -0.10001 },
        destination: { lat: 51.51, lon: -0.11 },
      });
      assert.equal(second.status, 200);
      assert.deepEqual(await second.json(), route);
      assert.equal(providerCalls, 1);

      // A genuinely different destination must still hit the provider.
      const third = await postJson(cached, 'route-cache-rider', '/directions', {
        origin: { lat: 51.5, lon: -0.1 },
        destination: { lat: 52.0, lon: -0.2 },
      });
      assert.equal(third.status, 200);
      assert.equal(providerCalls, 2);
    } finally {
      await cached.close();
    }
  });

  it('rate-limits directions separately before provider quota is consumed', async () => {
    const actions: string[] = [];
    let providerCalls = 0;
    const limited = startTestServer({
      rateLimitStore: {
        consume: async (_subjectKey, action) => {
          actions.push(action);
          return action === 'directions'
            ? { allowed: false, retryAfterSeconds: 73 }
            : { allowed: true, retryAfterSeconds: 0 };
        },
      },
      directionsProvider: async () => {
        providerCalls += 1;
        throw new Error('provider should not be called');
      },
    });
    await limited.ready;
    try {
      const response = await postJson(limited, 'route-rate-limited', '/directions', {
        origin: { lat: 51.5, lon: -0.1 },
        destination: { lat: 51.51, lon: -0.11 },
      });
      assert.equal(response.status, 429);
      assert.equal(response.headers.get('retry-after'), '73');
      assert.deepEqual(await response.json(), { error: 'rate_limited' });
      assert.deepEqual(actions, ['api', 'directions']);
      assert.equal(providerCalls, 0);
    } finally {
      await limited.close();
    }
  });

  it('maps directions provider failures to safe backend errors', async () => {
    const unavailable = startTestServer({
      directionsProvider: async () => {
        throw new DirectionsProviderError('directions_timeout');
      },
    });
    await unavailable.ready;
    try {
      const response = await postJson(unavailable, 'route-timeout', '/directions', {
        origin: { lat: 51.5, lon: -0.1 },
        destination: { lat: 51.51, lon: -0.11 },
      });
      assert.equal(response.status, 504);
      assert.deepEqual(await response.json(), { error: 'directions_timeout' });
    } finally {
      await unavailable.close();
    }
  });

  it('serves search-as-you-type suggestions and the chosen place in one session', async () => {
    const suggestionRequests: unknown[] = [];
    const detailRequests: unknown[] = [];
    const server = startTestServer({
      placeSuggestionsProvider: async (request) => {
        suggestionRequests.push(request);
        return [{ id: 'abc_1', name: 'Ace Cafe', address: 'North Circular Rd', distanceMeters: 1200 }];
      },
      placeDetailsProvider: async (placeId, sessionToken) => {
        detailRequests.push([placeId, sessionToken]);
        return { id: placeId, name: 'Ace Cafe', address: 'North Circular Rd', lat: 51.541, lon: -0.277 };
      },
    });
    await server.ready;
    try {
      const sessionToken = 'session-0123456789';
      for (const body of [
        { input: 'a', near: { lat: 51.5, lon: -0.1 }, sessionToken },
        { input: 'ace', near: { lat: 51.5, lon: -0.1 } },
        { input: 'ace', sessionToken },
      ]) {
        assert.equal((await postJson(server, 'places-rider', '/places/autocomplete', body)).status, 400);
      }
      assert.equal((await postJson(server, 'places-rider', '/places/details', { placeId: 'bad id!', sessionToken })).status, 400);
      assert.equal((await postJson(server, 'places-rider', '/places/details', { placeId: 'abc_1' })).status, 400);
      assert.equal(suggestionRequests.length + detailRequests.length, 0);

      const suggestions = await postJson(server, 'places-rider', '/places/autocomplete', { input: ' ace ', near: { lat: 51.5, lon: -0.1 }, sessionToken });
      assert.equal(suggestions.status, 200);
      assert.deepEqual(await suggestions.json(), { suggestions: [{ id: 'abc_1', name: 'Ace Cafe', address: 'North Circular Rd', distanceMeters: 1200 }] });
      assert.deepEqual(suggestionRequests, [{ input: 'ace', near: { lat: 51.5, lon: -0.1 }, sessionToken }]);

      const details = await postJson(server, 'places-rider', '/places/details', { placeId: 'abc_1', sessionToken });
      assert.equal(details.status, 200);
      assert.deepEqual(await details.json(), { place: { id: 'abc_1', name: 'Ace Cafe', address: 'North Circular Rd', lat: 51.541, lon: -0.277 } });
      assert.deepEqual(detailRequests, [['abc_1', sessionToken]]);
    } finally {
      await server.close();
    }
  });

  it('maps suggestion and details provider failures to HTTP errors', async () => {
    const server = startTestServer({
      placeSuggestionsProvider: async () => { throw new PlacesProviderError('places_timeout'); },
      placeDetailsProvider: async () => { throw new PlacesProviderError('places_unavailable'); },
    });
    await server.ready;
    try {
      const sessionToken = 'session-0123456789';
      assert.equal((await postJson(server, 'places-rider', '/places/autocomplete', { input: 'ace', near: { lat: 51.5, lon: -0.1 }, sessionToken })).status, 504);
      assert.equal((await postJson(server, 'places-rider', '/places/details', { placeId: 'abc_1', sessionToken })).status, 502);
    } finally {
      await server.close();
    }
  });

  it('proxies authenticated place searches without exposing the provider key', async () => {
    const requested: PlaceSearchRequest[] = [];
    const places = [{ id: 'p1', name: 'Bike Cafe', address: '1 High St', lat: 51.501, lon: -0.101 }];
    const searched = startTestServer({
      placesProvider: async (request) => {
        requested.push(request);
        return places;
      },
    });
    await searched.ready;
    try {
      const unauthenticated = await fetch(`${searched.baseUrl()}/places/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'coffee', near: { lat: 51.5, lon: -0.1 } }),
      });
      assert.equal(unauthenticated.status, 401);

      for (const body of [
        { query: 'c', near: { lat: 51.5, lon: -0.1 } },
        { query: 'coffee', near: { lat: 91, lon: -0.1 } },
        { query: 'coffee' },
      ]) {
        assert.equal((await postJson(searched, 'places-rider', '/places/search', body)).status, 400);
      }
      for (const body of [
        { includedTypes: [], near: { lat: 51.5, lon: -0.1 } },
        { includedTypes: ['Gas Station'], near: { lat: 51.5, lon: -0.1 } },
        { includedTypes: ['gas_station'] },
      ]) {
        assert.equal((await postJson(searched, 'places-rider', '/places/nearby', body)).status, 400);
      }
      assert.equal(requested.length, 0);

      const text = await postJson(searched, 'places-rider', '/places/search', { query: '  coffee ', near: { lat: 51.5, lon: -0.1 } });
      assert.equal(text.status, 200);
      assert.deepEqual(await text.json(), { places });

      const nearby = await postJson(searched, 'places-rider', '/places/nearby', {
        includedTypes: ['cafe', 'coffee_shop'],
        near: { lat: 51.5, lon: -0.1 },
      });
      assert.equal(nearby.status, 200);
      assert.deepEqual(requested, [
        { kind: 'text', query: 'coffee', near: { lat: 51.5, lon: -0.1 } },
        { kind: 'nearby', includedTypes: ['cafe', 'coffee_shop'], near: { lat: 51.5, lon: -0.1 } },
      ]);
    } finally {
      await searched.close();
    }
  });

  it('rate-limits place searches before provider quota is consumed', async () => {
    const actions: string[] = [];
    let providerCalls = 0;
    const limited = startTestServer({
      rateLimitStore: {
        consume: async (_subjectKey, action) => {
          actions.push(action);
          return action === 'places'
            ? { allowed: false, retryAfterSeconds: 58 }
            : { allowed: true, retryAfterSeconds: 0 };
        },
      },
      placesProvider: async () => {
        providerCalls += 1;
        return [];
      },
    });
    await limited.ready;
    try {
      const response = await postJson(limited, 'places-rate-limited', '/places/search', { query: 'coffee', near: { lat: 51.5, lon: -0.1 } });
      assert.equal(response.status, 429);
      assert.equal(response.headers.get('retry-after'), '58');
      assert.deepEqual(await response.json(), { error: 'rate_limited' });
      assert.deepEqual(actions, ['api', 'places']);
      assert.equal(providerCalls, 0);
    } finally {
      await limited.close();
    }
  });

  it('maps places provider failures to safe backend errors', async () => {
    for (const [code, status] of [
      ['places_not_configured', 503],
      ['places_rate_limited', 429],
      ['places_timeout', 504],
      ['places_unavailable', 502],
      ['places_invalid_response', 502],
    ] as const) {
      const failing = startTestServer({
        placesProvider: async () => { throw new PlacesProviderError(code); },
      });
      await failing.ready;
      try {
        const response = await postJson(failing, `places-${code}`, '/places/nearby', {
          includedTypes: ['parking'],
          near: { lat: 51.5, lon: -0.1 },
        });
        assert.equal(response.status, status, code);
        assert.deepEqual(await response.json(), { error: code });
      } finally {
        await failing.close();
      }
    }
  });

  it('rate-limits private ride code guessing durably by rider and client address', async () => {
    const actions: string[] = [];
    const limited = startTestServer({
      rateLimitStore: {
        consume: async (_subjectKey, action) => {
          actions.push(action);
          return action === 'ride_join_ip'
            ? { allowed: false, retryAfterSeconds: 41 }
            : { allowed: true, retryAfterSeconds: 0 };
        },
      },
    });
    await limited.ready;
    try {
      const response = await postJson(limited, 'ride-code-guesser', '/rides/join', { code: 'ABCDEF' });
      assert.equal(response.status, 429);
      assert.equal(response.headers.get('retry-after'), '41');
      assert.deepEqual(await response.json(), { error: 'rate_limited' });
      assert.deepEqual(actions, ['api', 'ride_join_rider', 'ride_join_ip']);
    } finally {
      await limited.close();
    }
  });
  it('deletes an account and revokes its token', needsDb, async () => { const session = ctx.authStore.createTestSession('delete-me'); const headers = { Authorization: `Bearer ${session.token}` }; assert.equal((await fetch(`${ctx.baseUrl()}/auth/me`, { method: 'DELETE', headers })).status, 200); assert.equal((await fetch(`${ctx.baseUrl()}/auth/me`, { headers })).status, 401); assert.equal(await ctx.authStore.hasRider('delete-me'), false); });
  it('keeps the session usable when atomic account deletion fails', async () => {
    const failed = startTestServer({ accountDeletionStore: { deleteRider: async () => { throw new Error('database unavailable'); } } });
    await failed.ready;
    try {
      const session = failed.authStore.createTestSession('retry-delete');
      const headers = { Authorization: `Bearer ${session.token}` };
      assert.equal((await fetch(`${failed.baseUrl()}/auth/me`, { method: 'DELETE', headers })).status, 500);
      assert.equal((await fetch(`${failed.baseUrl()}/auth/me`, { headers })).status, 200);
    } finally {
      await failed.close();
    }
  });
  it('returns only the signed-in rider’s hosting allowance, without caching or writing it', needsDb, async () => {
    const path = '/rides/hosting-allowance';
    assert.equal((await fetch(ctx.baseUrl() + path)).status, 401);
    const paidRider = 'allowance-endpoint-paid';
    await new ProfileStore().getOrCreate(paidRider);
    await getPool().query("UPDATE rider_profiles SET zone_tier = 'premium', zone_tier_expires_at = $1 WHERE rider_id = $2", [Date.now() + 60_000, paidRider]);
    const paid = await (await authenticatedFetch(ctx, paidRider, path)).json() as { mode: string; limit: number; remaining: number };
    assert.deepEqual([paid.mode, paid.limit, paid.remaining], ['limited', 10, 10]);
    const rider = 'allowance-endpoint-free';
    const before = await authenticatedFetch(ctx, rider, path + '?riderId=' + paidRider);
    assert.equal(before.status, 200);
    assert.equal(before.headers.get('cache-control'), 'no-store');
    const snapshot = await before.json() as { mode: string; remaining: number; limit: number; resetsOn: string };
    assert.equal(snapshot.mode, 'limited');
    assert.equal(snapshot.remaining, 2);
    assert.equal(snapshot.limit, 2);
    assert.match(snapshot.resetsOn, /^\d{4}-\d{2}-01$/);
    assert.equal((await getPool().query('SELECT 1 FROM rider_profiles WHERE rider_id = $1', [rider])).rowCount, 0);
    assert.equal((await postJson(ctx, rider, '/rides', {})).status, 201);
    const after = await authenticatedFetch(ctx, rider, path);
    assert.deepEqual(await after.json(), { ...snapshot, remaining: 1 });
  });
  it('returns a specific Free hosting-limit error without blocking ride invites', needsDb, async () => {
    const rider = 'monthly-allowance-host';
    for (let index = 0; index < 2; index += 1) {
      const created = await postJson(ctx, rider, '/rides', {});
      assert.equal(created.status, 201);
      const { rideId } = await created.json() as { rideId: string };
      assert.equal((await authenticatedFetch(ctx, rider, '/rides/' + rideId, { method: 'DELETE' })).status, 200);
    }
    const refused = await postJson(ctx, rider, '/rides', {});
    assert.equal(refused.status, 403);
    assert.deepEqual(await refused.json(), { error: 'free_ride_host_limit_reached' });
    const other = await postJson(ctx, 'monthly-allowance-other', '/rides', {});
    assert.equal(other.status, 201);
    const { code } = await other.json() as { code: string };
    assert.equal((await postJson(ctx, rider, '/rides/join', { code })).status, 200);
  });
  it('atomically enforces Premium hosting on the public ride endpoint', needsDb, async () => {
    const rider = 'premium-last-host';
    await new ProfileStore().getOrCreate(rider);
    const now = new Date();
    const month = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit' }).format(now);
    await getPool().query("UPDATE rider_profiles SET zone_tier = 'premium', zone_tier_expires_at = $1, free_ride_host_month = $2, free_ride_hosts_used = 9 WHERE rider_id = $3", [now.getTime() + 60_000, month, rider]);
    const results = await Promise.all([postJson(ctx, rider, '/rides', {}), postJson(ctx, rider, '/rides', {})]);
    assert.deepEqual(results.map((reply) => reply.status).sort(), [201, 403]);
    assert.deepEqual(await results.find((reply) => reply.status === 403)!.json(), { error: 'premium_ride_host_limit_reached' });
    const allowance = await (await authenticatedFetch(ctx, rider, '/rides/hosting-allowance')).json() as { remaining: number };
    assert.equal(allowance.remaining, 0);
  });
  it('keeps Premium hosting available while the rollout switch is off', needsDb, async () => {
    const off = startTestServer({ rideStore: new RideStore(Date.now, false) });
    await off.ready;
    try {
      const rider = 'premium-rollout-off';
      await new ProfileStore().getOrCreate(rider);
      const now = new Date();
      const month = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit' }).format(now);
      await getPool().query("UPDATE rider_profiles SET zone_tier = 'premium', zone_tier_expires_at = $1, free_ride_host_month = $2, free_ride_hosts_used = 10 WHERE rider_id = $3", [now.getTime() + 60_000, month, rider]);
      assert.deepEqual(await (await authenticatedFetch(off, rider, '/rides/hosting-allowance')).json(), { mode: 'unlimited' });
      assert.equal((await postJson(off, rider, '/rides', {})).status, 201);
      assert.equal((await getPool().query('SELECT free_ride_hosts_used FROM rider_profiles WHERE rider_id = $1', [rider])).rows[0].free_ride_hosts_used, 10);
    } finally {
      await off.close();
    }
  });
  it('limits how many rides one rider can start in a burst', needsDb, async () => {
    await new ProfileStore().getOrCreate('ride-spammer');
    await getPool().query("UPDATE rider_profiles SET zone_tier = 'premium_plus', zone_tier_expires_at = $1 WHERE rider_id = $2", [Date.now() + 60_000, 'ride-spammer']);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const made = await postJson(ctx, 'ride-spammer', '/rides', {});
      statuses.push(made.status);
      if (made.status === 201) {
        const { rideId } = await made.json() as { rideId: string };
        await authenticatedFetch(ctx, 'ride-spammer', `/rides/${rideId}`, { method: 'DELETE' });
      }
    }
    assert.deepEqual(statuses, [...Array(10).fill(201), 429]);
  });
  it('rejects a hideout invite list longer than a ride group', needsDb, async () => {
    const participantIds = Array.from({ length: 21 }, (_, i) => `friend-${i}`);
    const response = await postJson(ctx, 'hideout-planner', '/hideouts', { name: 'Too many', lat: 51.5, lon: -0.1, participantIds });
    assert.equal(response.status, 400);
  });
  it('supports the private ride lifecycle', needsDb, async () => { const made = await postJson(ctx, 'host', '/rides', {}); const ride = await made.json() as { rideId: string; code: string }; assert.equal((await postJson(ctx, 'member', '/rides/join', { code: ride.code })).status, 200); assert.equal((await authenticatedFetch(ctx, 'member', `/rides/${ride.rideId}/members/host`, { method: 'DELETE' })).status, 403); assert.equal((await authenticatedFetch(ctx, 'host', `/rides/${ride.rideId}`, { method: 'DELETE' })).status, 200); });
  it('reconciles current ride membership and consent after a client restart', needsDb, async () => {
    assert.equal((await authenticatedFetch(ctx, 'member', '/rides/current')).status, 200);
    const made = await postJson(ctx, 'reconcile-ride-host', '/rides', {});
    const { rideId, code } = await made.json() as { rideId: string; code: string };
    await postJson(ctx, 'member', '/rides/join', { code });
    const enabled = await authenticatedFetch(ctx, 'member', `/rides/${rideId}/location-sharing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }),
    });
    assert.equal(enabled.status, 200);
    const member = await authenticatedFetch(ctx, 'member', '/rides/current');
    const snapshot = await member.json() as { ride: { rideId: string; shareRideLocation: boolean; code: string } };
    assert.equal(snapshot.ride.rideId, rideId);
    assert.equal(snapshot.ride.code, code);
    assert.equal(snapshot.ride.shareRideLocation, true);
    const host = await authenticatedFetch(ctx, 'reconcile-ride-host', '/rides/current');
    assert.equal((await host.json() as { ride: { shareRideLocation: boolean } }).ride.shareRideLocation, false);
    assert.equal((await authenticatedFetch(ctx, 'outsider', `/rides/${rideId}`)).status, 404);
    await authenticatedFetch(ctx, 'reconcile-ride-host', `/rides/${rideId}/members/member`, { method: 'DELETE' });
    assert.deepEqual(await (await authenticatedFetch(ctx, 'member', '/rides/current')).json(), { ride: null });
    // The removed rider's copy of the code no longer gets them back in.
    const rejoin = await postJson(ctx, 'member', '/rides/join', { code });
    assert.equal(rejoin.status, 404);
    assert.deepEqual(await rejoin.json(), { error: 'invalid_or_expired' });
  });
  it('lets the host set a regroup point that every member, and only members, see', needsDb, async () => {
    const made = await postJson(ctx, 'regroup-host', '/rides', {});
    const { rideId, code } = await made.json() as { rideId: string; code: string };
    await postJson(ctx, 'regroup-member', '/rides/join', { code });
    const put = (rider: string, body: unknown) => authenticatedFetch(ctx, rider, `/rides/${rideId}/regroup`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await put('regroup-member', { lat: 51.6, lon: -0.2, label: 'Esso' })).status, 403);
    assert.equal((await put('regroup-outsider', { lat: 51.6, lon: -0.2, label: 'Esso' })).status, 403);
    assert.equal((await put('regroup-host', { lat: 200, lon: -0.2 })).status, 400);
    const slur = await put('regroup-host', { lat: 51.6, lon: -0.2, label: 'you f a g o t' });
    assert.deepEqual([slur.status, await slur.json()], [400, { error: 'objectionable_content' }]);
    const set = await put('regroup-host', { lat: 51.6, lon: -0.2, label: '  Esso,\n  A1  ' });
    assert.equal(set.status, 200);
    const { regroup } = await set.json() as { regroup: { lat: number; lon: number; label: string; setAt: number } };
    assert.deepEqual({ lat: regroup.lat, lon: regroup.lon, label: regroup.label }, { lat: 51.6, lon: -0.2, label: 'Esso, A1' });
    assert.ok(regroup.setAt > 0);
    const seen = await (await authenticatedFetch(ctx, 'regroup-member', `/rides/${rideId}`)).json() as { regroup: unknown };
    assert.deepEqual(seen.regroup, regroup);
    const current = await (await authenticatedFetch(ctx, 'regroup-member', '/rides/current')).json() as { ride: { regroup: unknown } };
    assert.deepEqual(current.ride.regroup, regroup);
    assert.equal((await authenticatedFetch(ctx, 'regroup-outsider', `/rides/${rideId}`)).status, 404);
    // A dropped pin has no name.
    const pin = await put('regroup-host', { lat: 51.61, lon: -0.21 });
    assert.equal((await pin.json() as { regroup: { label: string } }).regroup.label, '');
    assert.equal((await authenticatedFetch(ctx, 'regroup-member', `/rides/${rideId}/regroup`, { method: 'DELETE' })).status, 403);
    const cleared = await authenticatedFetch(ctx, 'regroup-host', `/rides/${rideId}/regroup`, { method: 'DELETE' });
    assert.deepEqual(await cleared.json(), { regroup: null });
    assert.equal((await (await authenticatedFetch(ctx, 'regroup-member', `/rides/${rideId}`)).json() as { regroup: unknown }).regroup, null);
    assert.equal((await authenticatedFetch(ctx, 'regroup-host', '/rides/no-such-ride/regroup', { method: 'DELETE' })).status, 404);
    await authenticatedFetch(ctx, 'regroup-host', `/rides/${rideId}`, { method: 'DELETE' });
  });
  it('shares ride-member locations only after explicit ride consent and only with fellow members', needsDb, async () => {
    const made = await postJson(ctx, 'location-host', '/rides', {}); const ride = await made.json() as { rideId: string; code: string };
    await postJson(ctx, 'member', '/rides/join', { code: ride.code });
    assert.equal(await ctx.profileStore.getOrCreate('member').then((p) => p.shareLocation), false);
    assert.equal((await postJson(ctx, 'member', `/rides/${ride.rideId}/location`, { lat: 51.5, lon: -0.1 })).status, 403);
    assert.equal((await authenticatedFetch(ctx, 'member', `/rides/${ride.rideId}/location-sharing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }),
    })).status, 200);
    const memberUpload = await postJson(ctx, 'member', `/rides/${ride.rideId}/location`, { lat: 51.5, lon: -0.1 });
    assert.equal(memberUpload.status, 200);
    assert.deepEqual(
      (await memberUpload.json() as { locations: Array<{ riderId: string; lat: number; lon: number }> }).locations
        .map((l) => ({ riderId: l.riderId, lat: l.lat, lon: l.lon })),
      [{ riderId: 'member', lat: 51.5, lon: -0.1 }],
    );
    const seenByHost = await authenticatedFetch(ctx, 'location-host', `/rides/${ride.rideId}/locations`);
    assert.deepEqual((await seenByHost.json() as { locations: Array<{ riderId: string; lat: number; lon: number }> }).locations.map((l) => ({ riderId: l.riderId, lat: l.lat, lon: l.lon })), [{ riderId: 'member', lat: 51.5, lon: -0.1 }]);
    assert.equal((await postJson(ctx, 'outsider', `/rides/${ride.rideId}/location`, { lat: 0, lon: 0 })).status, 403);
    assert.equal((await authenticatedFetch(ctx, 'outsider', `/rides/${ride.rideId}/locations`)).status, 403);
    assert.equal((await authenticatedFetch(ctx, 'member', `/rides/${ride.rideId}/location-sharing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: false }),
    })).status, 200);
    const afterWithdrawal = await authenticatedFetch(ctx, 'location-host', `/rides/${ride.rideId}/locations`);
    assert.deepEqual((await afterWithdrawal.json() as { locations: unknown[] }).locations, []);
  });
  it('passes a rider\'s low battery on to the group with their position', needsDb, async () => {
    const made = await postJson(ctx, 'battery-host', '/rides', {}); const ride = await made.json() as { rideId: string; code: string };
    await postJson(ctx, 'battery-member', '/rides/join', { code: ride.code });
    await authenticatedFetch(ctx, 'battery-member', `/rides/${ride.rideId}/location-sharing`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }),
    });
    assert.equal((await postJson(ctx, 'battery-member', `/rides/${ride.rideId}/location`, { lat: 51.5, lon: -0.1, batteryLow: 'yes' })).status, 400);
    assert.equal((await postJson(ctx, 'battery-member', `/rides/${ride.rideId}/location`, { lat: 51.5, lon: -0.1, batteryLow: true })).status, 200);
    const seen = async () => (await (await authenticatedFetch(ctx, 'battery-host', `/rides/${ride.rideId}/locations`)).json() as { locations: Array<{ batteryLow?: boolean }> }).locations;
    assert.equal((await seen())[0]?.batteryLow, true);
    // Charging again (or an older app that never sends it): the flag goes.
    assert.equal((await postJson(ctx, 'battery-member', `/rides/${ride.rideId}/location`, { lat: 51.5, lon: -0.1 })).status, 200);
    assert.equal('batteryLow' in ((await seen())[0] ?? {}), false);
    await authenticatedFetch(ctx, 'battery-host', `/rides/${ride.rideId}`, { method: 'DELETE' });
  });
  it('hides private ride locations between blocked members in both directions', needsDb, async () => {
    const made = await postJson(ctx, 'block-location-host', '/rides', {});
    const ride = await made.json() as { rideId: string; code: string };
    assert.equal((await postJson(ctx, 'block-location-member', '/rides/join', { code: ride.code })).status, 200);

    for (const riderId of ['block-location-host', 'block-location-member']) {
      assert.equal((await authenticatedFetch(ctx, riderId, `/rides/${ride.rideId}/location-sharing`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true }),
      })).status, 200);
    }
    assert.equal((await postJson(ctx, 'block-location-host', `/rides/${ride.rideId}/location`, { lat: 51.50, lon: -0.10 })).status, 200);
    assert.equal((await postJson(ctx, 'block-location-member', `/rides/${ride.rideId}/location`, { lat: 51.51, lon: -0.11 })).status, 200);

    const beforeBlock = await authenticatedFetch(ctx, 'block-location-host', `/rides/${ride.rideId}/locations`);
    assert.deepEqual(
      (await beforeBlock.json() as { locations: Array<{ riderId: string }> }).locations.map((location) => location.riderId).sort(),
      ['block-location-host', 'block-location-member'],
    );

    assert.equal((await postJson(ctx, 'block-location-host', '/blocks', { riderId: 'block-location-member' })).status, 200);

    const uploadAfterBlock = await postJson(ctx, 'block-location-host', `/rides/${ride.rideId}/location`, { lat: 51.50, lon: -0.10 });
    assert.equal(uploadAfterBlock.status, 200);
    assert.deepEqual(
      (await uploadAfterBlock.json() as { locations: Array<{ riderId: string }> }).locations.map((location) => location.riderId),
      ['block-location-host'],
    );

    const seenByHost = await authenticatedFetch(ctx, 'block-location-host', `/rides/${ride.rideId}/locations`);
    assert.deepEqual(
      (await seenByHost.json() as { locations: Array<{ riderId: string }> }).locations.map((location) => location.riderId),
      ['block-location-host'],
    );

    const seenByMember = await authenticatedFetch(ctx, 'block-location-member', `/rides/${ride.rideId}/locations`);
    assert.deepEqual(
      (await seenByMember.json() as { locations: Array<{ riderId: string }> }).locations.map((location) => location.riderId),
      ['block-location-member'],
    );
  });

  it('never lets the app change its own plan', needsDb, async () => {
    for (const zoneTier of ['premium_plus', 'free']) {
      const res = await authenticatedFetch(ctx, 'billing-rider', '/riders/billing-rider/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ zoneTier }),
      });
      assert.equal(res.status, 403);
      assert.deepEqual(await res.json(), { error: 'zone_tier_managed_by_billing' });
    }
    assert.equal((await ctx.profileStore.getOrCreate('billing-rider')).zoneTier, 'free');
  });

  it('uses server profile radius and enforces location privacy', needsDb, async () => {
    const fix = { lat: 51.5, lon: -0.1, accuracyMeters: 8, recordedAt: Date.now() };
    assert.equal((await postJson(ctx, 'private', '/presence', fix)).status, 403);
    await ctx.profileStore.update('near', { shareLocation: true });
    const res = await postJson(ctx, 'near', '/presence', { ...fix, radiusMiles: 999, recordedAt: Date.now() });
    assert.equal((await res.json() as { radiusMiles: number }).radiusMiles, 1);
  });

  it('never tells a rider how far away a nearby rider is', needsDb, async () => {
    await ctx.profileStore.update('distance-target', { shareLocation: true });
    await ctx.profileStore.update('distance-prober', { shareLocation: true });
    const recordedAt = Date.now() - 5_000;
    assert.equal((await postJson(ctx, 'distance-target', '/presence', { lat: 40.4, lon: -3.7, accuracyMeters: 8, recordedAt })).status, 200);
    // Away from the other tests' riders (London), so only the target is near.
    const res = await postJson(ctx, 'distance-prober', '/presence', { lat: 40.405, lon: -3.7, accuracyMeters: 8, recordedAt: recordedAt + 1_000 });
    assert.equal(res.status, 200);
    const raw = await res.text();
    const body = JSON.parse(raw) as { inZoneWith: string[]; transitions: Array<Record<string, unknown>> };
    assert.deepEqual(body.inZoneWith, ['distance-target']);
    assert.equal(body.transitions.length, 1);
    assert.deepEqual(Object.keys(body.transitions[0]).sort(), ['a', 'b', 'type']);
    assert.doesNotMatch(raw, /distanceMiles/);
  });

  it('judges fix freshness by the device-measured age, so phone clock skew does not reject a fresh fix', needsDb, async () => {
    await ctx.profileStore.update('skewed', { shareLocation: true });
    const fix = { lat: 51.5, lon: -0.1, accuracyMeters: 8 };
    // Phone clock two minutes behind: the absolute timestamp alone looks stale.
    const skewed = Date.now() - 120_000;
    assert.equal((await postJson(ctx, 'skewed', '/presence', { ...fix, recordedAt: skewed })).status, 400);
    // iOS may send sub-millisecond values in either timestamp format. Test
    // the live route through PostgreSQL, where presence timestamps are bigint.
    assert.equal((await postJson(ctx, 'skewed', '/presence', { ...fix, recordedAt: skewed, fixAgeMs: 1_500.25 })).status, 200);
    const legacyRecordedAt = Date.now() + 0.25;
    assert.equal((await postJson(ctx, 'skewed', '/presence', { ...fix, recordedAt: legacyRecordedAt })).status, 200);
    const { rows } = await getPool().query<{ updated_at: string }>(
      'SELECT updated_at FROM rider_presence WHERE rider_id = $1', ['skewed'],
    );
    assert.equal(Number(rows[0]?.updated_at), Math.trunc(legacyRecordedAt));
    assert.equal((await postJson(ctx, 'skewed', '/presence', { ...fix, recordedAt: Date.now(), fixAgeMs: 45_000.25 })).status, 400);
  });

  it('rejects an implausible presence jump with 422', needsDb, async () => {
    await ctx.profileStore.update('jumper', { shareLocation: true });
    const recordedAt = Date.now() - 10_000;
    assert.equal((await postJson(ctx, 'jumper', '/presence', { lat: 51.5, lon: -0.1, accuracyMeters: 8, recordedAt })).status, 200);
    // London to Manchester (~260 km) ten seconds later.
    const jump = await postJson(ctx, 'jumper', '/presence', { lat: 53.48, lon: -2.24, accuracyMeters: 8, recordedAt: recordedAt + 10_000 });
    assert.equal(jump.status, 422);
    assert.deepEqual(await jump.json(), { error: 'implausible_location_jump' });
  });

  it('rate-limits presence updates per rider', needsDb, async () => {
    await ctx.profileStore.update('presence-flood', { shareLocation: true });
    const recordedAt = Date.now() - 25_000;
    for (let i = 0; i < 20; i += 1) {
      const ok = await postJson(ctx, 'presence-flood', '/presence', { lat: 51.5, lon: -0.1, accuracyMeters: 8, recordedAt: recordedAt + i });
      assert.equal(ok.status, 200, `update ${i + 1} should be allowed`);
    }
    const limited = await postJson(ctx, 'presence-flood', '/presence', { lat: 51.5, lon: -0.1, accuracyMeters: 8, recordedAt: recordedAt + 20 });
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
  });
});

describe('production HTTP boundary', () => {
  const allowedOrigin = 'https://trusted-origin.example.test';
  const logs: ApiRequestLog[] = [];
  let ctx: TestServer;

  before(async () => {
    ctx = startTestServer({ allowedOrigins: [allowedOrigin], trustProxy: true, logger: (event) => logs.push(event), readinessCheck: async () => undefined });
    await ctx.ready;
  });
  after(() => ctx.close());

  it('accepts exact HTTPS and local-development origins only', () => {
    assert.deepEqual(
      parseAllowedOrigins('https://app.example.com,http://localhost:8081,https://app.example.com'),
      ['https://app.example.com', 'http://localhost:8081'],
    );
    assert.throws(() => parseAllowedOrigins('http://app.example.com'), /Invalid CORS origin/);
    assert.throws(() => parseAllowedOrigins('https://app.example.com/path'), /Invalid CORS origin/);
  });

  it('answers preflight requests only for configured origins', async () => {
    const response = await fetch(`${ctx.baseUrl()}/messages`, {
      method: 'OPTIONS',
      headers: {
        Origin: allowedOrigin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), allowedOrigin);
    assert.match(response.headers.get('access-control-allow-methods') ?? '', /POST/);
    assert.match(response.headers.get('vary') ?? '', /Origin/);
    assert.equal(response.headers.get('access-control-allow-credentials'), null);
  });

  it('rejects untrusted browser origins before side effects run', async () => {
    const response = await fetch(`${ctx.baseUrl()}/auth/signup`, {
      method: 'POST',
      headers: { Origin: 'https://malicious.example' },
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'origin_not_allowed' });
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });

  it('logs why a request was refused, and nothing extra for successes', async () => {
    logs.length = 0;
    await fetch(`${ctx.baseUrl()}/auth/signup`, { method: 'POST', headers: { Origin: 'https://malicious.example', 'X-Request-ID': 'refused-12345' } });
    await fetch(`${ctx.baseUrl()}/health`, { headers: { 'X-Request-ID': 'healthy-12345' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(logs.find((entry) => entry.requestId === 'refused-12345')?.error, 'origin_not_allowed');
    const healthy = logs.find((entry) => entry.requestId === 'healthy-12345');
    assert.ok(healthy);
    assert.equal('error' in healthy, false);
  });

  it('sets defensive response headers and propagates valid request IDs', async () => {
    const response = await fetch(`${ctx.baseUrl()}/health`, {
      headers: { Origin: allowedOrigin, 'X-Request-ID': 'request-12345' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-request-id'), 'request-12345');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('strict-transport-security'), 'max-age=31536000; includeSubDomains');
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  it('does not reflect malformed request IDs and logs a trusted proxy address', async () => {
    const response = await fetch(`${ctx.baseUrl()}/ready`, {
      headers: { 'X-Request-ID': 'bad', 'X-Real-IP': '203.0.113.8',
        'X-Forwarded-For': '192.0.2.44, 10.0.0.1' },
    });
    const generatedId = response.headers.get('x-request-id') ?? '';
    assert.match(generatedId, /^[0-9a-f-]{36}$/);
    await new Promise((resolve) => setImmediate(resolve));
    const event = logs.find((entry) => entry.requestId === generatedId);
    assert.ok(event);
    assert.equal(event.clientAddress, '203.0.113.8');
    assert.equal(event.path, '/ready');
    assert.equal(event.status, 200);
  });

  it('says which commit is live on /health when the host provides it', async () => {
    const saved = process.env.RAILWAY_GIT_COMMIT_SHA;
    try {
      delete process.env.RAILWAY_GIT_COMMIT_SHA;
      assert.deepEqual(await (await fetch(`${ctx.baseUrl()}/health`)).json(), { ok: true });
      process.env.RAILWAY_GIT_COMMIT_SHA = '0123456789abcdef0123';
      assert.deepEqual(await (await fetch(`${ctx.baseUrl()}/health`)).json(), { ok: true, commit: '0123456789ab' });
    } finally {
      if (saved === undefined) delete process.env.RAILWAY_GIT_COMMIT_SHA; else process.env.RAILWAY_GIT_COMMIT_SHA = saved;
    }
  });

  it('answers HEAD probes on liveness and readiness', async () => {
    for (const path of ['/health', '/ready']) {
      const response = await fetch(`${ctx.baseUrl()}${path}`, { method: 'HEAD' });
      assert.equal(response.status, 200, `HEAD ${path}`);
      assert.equal(await response.text(), '');
    }
  });

  it('keeps liveness healthy but fails readiness when PostgreSQL is unavailable', async () => {
    const unavailable = startTestServer({ readinessCheck: async () => { throw new Error('database unavailable'); } });
    await unavailable.ready;
    try {
      assert.equal((await fetch(`${unavailable.baseUrl()}/health`)).status, 200);
      const response = await fetch(`${unavailable.baseUrl()}/ready`);
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), { ok: false, error: 'not_ready' });
    } finally {
      await unavailable.close();
    }
  });
});
