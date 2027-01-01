import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, RiderCommsClient } from '../src/api/client.ts';

/** A minimal fake `fetch` so this test needs neither a running backend nor
 * React Native — it only proves the client shapes requests/responses
 * correctly. */
function fakeFetch(
  handler: (url: string, init: RequestInit) => { status: number; body: unknown }
): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    const { status, body } = handler(url, init);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response;
  }) as typeof fetch;
}

describe('RiderCommsClient.createRide', () => {
  it('POSTs to /rides with the riderId and returns the parsed response', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/rides');
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(init.body as string), {});
        return { status: 201, body: { rideId: 'r1', code: 'ABCDEF', expiresAt: 123 } };
      })
    );

    const result = await client.createRide();
    assert.deepEqual(result, { rideId: 'r1', code: 'ABCDEF', expiresAt: 123 });
  });
});

describe('RiderCommsClient authentication', () => {
  it('signs up and logs in without sending a client-controlled rider ID', async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        requests.push({ url, body: JSON.parse(init.body as string) });
        if (url.endsWith('/auth/signup')) return { status: 201, body: { riderId: 'rider_abc23456', token: 'signup-token', emailVerified: false, emailVerificationSent: true } };
        return { status: 200, body: { riderId: 'rider_abc23456', token: 'login-token', emailVerified: false } };
      })
    );

    assert.equal((await client.signUp('alex_rides', 'alex@example.com', 'secure-password')).token, 'signup-token');
    assert.equal((await client.logIn('alex_rides', 'secure-password')).token, 'login-token');
    assert.deepEqual(requests, [
      { url: 'http://example.test/auth/signup', body: { username: 'alex_rides', email: 'alex@example.com', password: 'secure-password', deviceName: 'Rider Comms mobile', acceptTerms: true } },
      { url: 'http://example.test/auth/login', body: { username: 'alex_rides', password: 'secure-password', deviceName: 'Rider Comms mobile' } },
    ]);
  });

  it('lists and revokes account sessions', async () => {
    const requests: Array<{ url: string; method: string }> = [];
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      requests.push({ url, method: init.method ?? 'GET' });
      if (init.method === 'DELETE') return { status: 204, body: {} };
      return { status: 200, body: { sessions: [{ id: 'session-1', deviceName: 'Phone', current: true }] } };
    }), 'token');
    assert.equal((await client.getSessions()).sessions[0].current, true);
    await client.revokeSession('session/2');
    assert.deepEqual(requests, [
      { url: 'http://example.test/auth/sessions', method: 'GET' },
      { url: 'http://example.test/auth/sessions/session%2F2', method: 'DELETE' },
    ]);
  });

  it('revokes the authenticated session on logout', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/auth/logout');
        assert.equal(init.method, 'POST');
        assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer session-token');
        return { status: 204, body: {} };
      }),
      'session-token'
    );
    await client.logOut();
  });

  it('reauthenticates only the current bearer session for sensitive operations', async () => {
    const client = new RiderCommsClient('https://example.test', fakeFetch((url, init) => {
      assert.equal(url, 'https://example.test/auth/reauthenticate');
      assert.equal(init.method, 'POST');
      assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer session-token');
      assert.deepEqual(JSON.parse(init.body as string), { password: 'rider-password' });
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      return { status: 200, body: { reauthenticated: true, validForMs: 900000 } };
    }), 'session-token');
    assert.deepEqual(await client.reauthenticate('rider-password'), { reauthenticated: true, validForMs: 900000 });
  });

  it('downloads only the current rider export through an authenticated, uncached GET', async () => {
    const data = { account: { rider_id: 'my-rider' }, messages: [{ id: 'private-message' }] };
    const client = new RiderCommsClient('https://example.test', fakeFetch((url, init) => {
      assert.equal(url, 'https://example.test/auth/export');
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer my-session');
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      return { status: 200, body: data };
    }), 'my-session');
    assert.deepEqual(await client.exportAccountData(), data);
  });

  it('requests and confirms password recovery without authentication', async () => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      requests.push({ url, body: JSON.parse(init.body as string) });
      return url.endsWith('/request')
        ? { status: 202, body: { accepted: true } }
        : { status: 200, body: { reset: true } };
    }));
    assert.deepEqual(await client.requestPasswordReset('rider@example.com'), { accepted: true });
    assert.deepEqual(await client.resetPassword('reset-token', 'new-password'), { reset: true });
    assert.deepEqual(requests, [
      { url: 'http://example.test/auth/password-reset/request', body: { email: 'rider@example.com' } },
      { url: 'http://example.test/auth/password-reset/confirm', body: { token: 'reset-token', password: 'new-password' } },
    ]);
  });
});

describe('RiderCommsClient session expiry', () => {
  it('reports a rejected session so the app can sign out, as the web app does', async () => {
    let expired = 0;
    const client = new RiderCommsClient('http://example.test',
      fakeFetch(() => ({ status: 401, body: { error: 'unauthorized' } })), 'token', () => { expired += 1; });
    await assert.rejects(client.getMe(), (error) => error instanceof ApiError && error.status === 401);
    assert.equal(expired, 1);
  });

  it('keeps the session when only the password typed to reconfirm was wrong', async () => {
    let expired = 0;
    const client = new RiderCommsClient('http://example.test',
      fakeFetch(() => ({ status: 401, body: { error: 'invalid_credentials' } })), 'token', () => { expired += 1; });
    await assert.rejects(client.reauthenticate('wrong'), ApiError);
    assert.equal(expired, 0);
  });

  it('does not treat a failed sign-in or a server error as an expired session', async () => {
    let expired = 0;
    const signedOut = new RiderCommsClient('http://example.test',
      fakeFetch(() => ({ status: 401, body: { error: 'invalid_credentials' } })), undefined, () => { expired += 1; });
    await assert.rejects(signedOut.logIn('rider', 'nope'), ApiError);
    const signedIn = new RiderCommsClient('http://example.test',
      fakeFetch(() => ({ status: 503, body: { error: 'unavailable' } })), 'token', () => { expired += 1; });
    await assert.rejects(signedIn.getMe(), ApiError);
    assert.equal(expired, 0);
  });
});

describe('RiderCommsClient.joinRide', () => {
  it('throws an ApiError with the status and body on a non-2xx response', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch(() => ({ status: 404, body: { error: 'invalid_or_expired' } }))
    );

    await assert.rejects(
      () => client.joinRide('ZZZZZZ'),
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 404);
        assert.deepEqual(err.body, { error: 'invalid_or_expired' });
        return true;
      }
    );
  });
});

describe('RiderCommsClient private ride location', () => {
  it('returns the current ride snapshot from the location upload without a follow-up read', async () => {
    const requests: Array<{ url: string; method: string; body?: unknown }> = [];
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      requests.push({
        url,
        method: init.method ?? 'GET',
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      if (url.endsWith('/location-sharing')) return { status: 200, body: { enabled: true } };
      if (url.endsWith('/location')) {
        return { status: 200, body: { locations: [{ riderId: 'friend', lat: 51.5, lon: -0.1, updatedAt: 123 }] } };
      }
      return { status: 200, body: { locations: [] } };
    }), 'token');

    assert.deepEqual(await client.setRideLocationSharing('ride/1', true), { enabled: true });
    const locations = await client.updateRideLocation('ride/1', 51.5, -0.1);

    assert.equal(locations.locations[0].riderId, 'friend');
    assert.deepEqual(requests, [
      {
        url: 'http://example.test/rides/ride%2F1/location-sharing',
        method: 'PUT',
        body: { enabled: true },
      },
      {
        url: 'http://example.test/rides/ride%2F1/location',
        method: 'POST',
        body: { lat: 51.5, lon: -0.1, batteryLow: false },
      },
    ]);
  });

  it('keeps the explicit ride-location read endpoint available for reconciliation', async () => {
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      assert.equal(url, 'http://example.test/rides/ride%2F1/locations');
      assert.equal(init.method, 'GET');
      return { status: 200, body: { locations: [{ riderId: 'friend', lat: 51.5, lon: -0.1, updatedAt: 123 }] } };
    }), 'token');

    assert.equal((await client.getRideLocations('ride/1')).locations[0].riderId, 'friend');
  });
});

describe('RiderCommsClient.updatePresence', () => {
  it('sends coordinate evidence and returns inZoneWith + transitions', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/presence');
        assert.deepEqual(JSON.parse(init.body as string), {
          lat: 40.0,
          lon: -105.0,
          accuracyMeters: 8,
          recordedAt: 1_700_000_000_000,
          fixAgeMs: 2_500,
        });
        return {
          status: 200,
          body: { inZoneWith: ['friend'], transitions: [{ a: 'ali', b: 'friend', type: 'entered' }] },
        };
      })
    );

    const result = await client.updatePresence(40.0, -105.0, 8, 1_700_000_000_000, 1_700_000_002_500);
    assert.deepEqual(result.inZoneWith, ['friend']);
    assert.equal(result.transitions[0].type, 'entered');
  });
});

describe('RiderCommsClient social profiles and messages', () => {
  it('loads a privacy-filtered public profile from the public profile route', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/profiles/rider%2Ffriend');
        assert.equal(init.method, 'GET');
        return {
          status: 200,
          body: {
            riderId: 'rider/friend',
            displayName: 'Sam',
            handle: '@sam',
            avatarId: 'roadster',
            instagramUsername: '',
            tiktokUsername: '',
          },
        };
      })
    );

    assert.equal((await client.getPublicProfile('rider/friend')).handle, '@sam');
  });

  it('loads multiple public profiles in a single batch request', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/profiles/batch');
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(init.body as string), { riderIds: ['rider-a', 'rider-b'] });
        return {
          status: 200,
          body: {
            profiles: {
              'rider-a': { riderId: 'rider-a', displayName: 'Ali', handle: '@ali', avatarId: 'ember', instagramUsername: '', tiktokUsername: '' },
            },
          },
        };
      })
    );

    const profiles = await client.getPublicProfiles(['rider-a', 'rider-b']);
    assert.deepEqual(Object.keys(profiles), ['rider-a']);
    assert.equal(profiles['rider-a']?.handle, '@ali');
  });

  it('sends a private message only to the requested rider', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/messages');
        assert.equal(init.method, 'POST');
        assert.deepEqual(JSON.parse(init.body as string), { toRiderId: 'friend-1', text: 'Meet at seven?' });
        return { status: 201, body: { id: 'm1', fromRiderId: 'me', toRiderId: 'friend-1', text: 'Meet at seven?', createdAt: 1 } };
      }), 'token', undefined, undefined, { riderId: 'me', mode: 'legacy' }
    );

    assert.equal((await client.sendMessage('friend-1', 'Meet at seven?')).id, 'm1');
  });

  it('sends the app’s own id with a message when it has one', async () => {
    const client = new RiderCommsClient('http://example.test', fakeFetch((_url, init) => {
      assert.deepEqual(JSON.parse(init.body as string), { toRiderId: 'friend-1', text: 'Here', clientMessageId: 'local-1-abc123' });
      return { status: 200, body: { id: 'm1', fromRiderId: 'me', toRiderId: 'friend-1', text: 'Here', createdAt: 1 } };
    }), 'token', undefined, undefined, { riderId: 'me', mode: 'legacy' });
    assert.equal((await client.sendMessage('friend-1', 'Here', 'local-1-abc123')).id, 'm1');
  });

  it('requests older message pages with an opaque cursor and bounded limit', async () => {
    const client = new RiderCommsClient('http://example.test', fakeFetch((url) => {
      assert.equal(url, 'http://example.test/messages?withRiderId=bob&before=cursor_123&limit=25');
      return { status: 200, body: { messages: [], nextCursor: null } };
    }), 'token', undefined, undefined, { riderId: 'me', mode: 'legacy' });
    assert.deepEqual(await client.getMessages('bob', { before: 'cursor_123', limit: 25 }), { messages: [], nextCursor: null, peerReadThroughMessageId: null });
  });

  it('uses the durable social event feed and message read-state endpoints', async () => {
    const requests: Array<{ url: string; method: string; body?: unknown }> = [];
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      requests.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body as string) : undefined });
      if (url.includes('/social/events')) return { status: 200, body: { events: [], cursor: 'MQ', hasMore: false } };
      if (url.endsWith('/messages/unread-count')) return { status: 200, body: { unreadCount: 3 } };
      if (url.endsWith('/messages/read')) return { status: 200, body: { readThroughSeq: 42 } };
      if (url.includes('/conversations')) return { status: 200, body: { conversations: [], nextCursor: null } };
      return { status: 200, body: {} };
    }), 'token', undefined, undefined, { riderId: 'me', mode: 'legacy' });

    assert.equal((await client.getSocialEvents({ after: 'MA', waitMs: 0, limit: 25 })).cursor, 'MQ');
    assert.equal((await client.getUnreadMessageCount()).unreadCount, 3);
    assert.equal((await client.markMessagesRead('friend/1')).readThroughSeq, 42);
    assert.deepEqual(await client.getConversations({ before: 'cursor_1', limit: 20 }), { conversations: [], nextCursor: null });
    await client.sendTyping('friend/1');
    await client.deleteMessage('msg/1');
    assert.deepEqual(requests, [
      { url: 'http://example.test/social/events?limit=25&waitMs=0&after=MA', method: 'GET', body: undefined },
      { url: 'http://example.test/messages/unread-count', method: 'GET', body: undefined },
      { url: 'http://example.test/messages/read', method: 'POST', body: { withRiderId: 'friend/1' } },
      { url: 'http://example.test/conversations?limit=20&before=cursor_1', method: 'GET', body: undefined },
      { url: 'http://example.test/messages/typing', method: 'POST', body: { toRiderId: 'friend/1' } },
      { url: 'http://example.test/messages/msg%2F1', method: 'DELETE', body: undefined },
    ]);
  });

  it('can cancel an outgoing friend request', async () => {
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      assert.equal(url, 'http://example.test/friends/requests/request%2F1');
      assert.equal(init.method, 'DELETE');
      return { status: 200, body: {} };
    }), 'token');
    await client.cancelFriendRequest('request/1');
  });

  it('persists an editable profile field through the authenticated rider route', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/riders/rider%2Fme/profile');
        assert.equal(init.method, 'PUT');
        assert.deepEqual(JSON.parse(init.body as string), { handle: '@night_rider' });
        return { status: 200, body: { riderId: 'rider/me', handle: '@night_rider' } };
      })
    );

    assert.equal((await client.updateProfile('rider/me', { handle: '@night_rider' })).handle, '@night_rider');
  });
});

describe('RiderCommsClient.hazards', () => {
  it('createHazard POSTs the type and coordinates', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/hazards');
        assert.deepEqual(JSON.parse(init.body as string), { type: 'police', lat: 1, lon: 2 });
        return { status: 201, body: { id: 'h1', type: 'police', lat: 1, lon: 2, reportedBy: 'me', createdAt: 0, expiresAt: 1, confirmations: 0, denials: 0 } };
      })
    );
    const result = await client.createHazard('police', 1, 2);
    assert.equal(result.id, 'h1');
  });

  it('getNearbyHazards GETs with lat/lon query params', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url) => {
        assert.equal(url, 'http://example.test/hazards/nearby?lat=1&lon=2');
        return { status: 200, body: { hazards: [] } };
      })
    );
    const result = await client.getNearbyHazards(1, 2);
    assert.deepEqual(result.hazards, []);
  });

  it('confirmHazard and denyHazard POST to the right path', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url) => {
        assert.equal(url, 'http://example.test/hazards/h1/confirm');
        return { status: 200, body: {} };
      })
    );
    await client.confirmHazard('h1');
  });
});

describe('RiderCommsClient.scenicRoutes', () => {
  const routeInput = {
    name: 'Coastal loop',
    description: 'A scenic coastal ride.',
    vehicleSuitability: ['motorcycle_large' as const],
    roadType: 'coastal' as const,
    distanceMiles: 40,
    estimatedDurationMinutes: 90,
    difficulty: 'moderate' as const,
    surfaceQuality: 'good' as const,
    avoidsTolls: true,
    avoidsMotorways: false,
    scenicRating: 5 as const,
    safetyNotices: ['Narrow shoulder in places.'],
    startLat: 1,
    startLon: 2,
    endLat: 3,
    endLon: 4,
  };

  it('createScenicRoute POSTs the full input', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/scenic-routes');
        assert.deepEqual(JSON.parse(init.body as string), routeInput);
        return { status: 201, body: { ...routeInput, id: 'r1', createdBy: 'me', createdAt: 0 } };
      })
    );
    const result = await client.createScenicRoute(routeInput);
    assert.equal(result.id, 'r1');
  });

  it('listScenicRoutes builds a query string only for provided filters', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url) => {
        assert.equal(url, 'http://example.test/scenic-routes?vehicleCategory=motorcycle_large');
        return { status: 200, body: { routes: [] } };
      })
    );
    await client.listScenicRoutes({ vehicleCategory: 'motorcycle_large' });
  });

  it('listScenicRoutes with no filters omits the query string', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url) => {
        assert.equal(url, 'http://example.test/scenic-routes');
        return { status: 200, body: { routes: [] } };
      })
    );
    await client.listScenicRoutes();
  });
});

describe('RiderCommsClient.voice', () => {
  it('getRideVoiceToken POSTs the ride target and id', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/voice/token');
        assert.deepEqual(JSON.parse(init.body as string), { target: 'ride', rideId: 'ride1' });
        return { status: 200, body: { token: 'a.b.c', url: 'wss://example.livekit.cloud' } };
      })
    );
    const result = await client.getRideVoiceToken('ride1');
    assert.equal(result.token, 'a.b.c');
    assert.equal(result.url, 'wss://example.livekit.cloud');
  });

  it('getChannelVoiceToken POSTs the channel target with no id', async () => {
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/voice/token');
        assert.deepEqual(JSON.parse(init.body as string), { target: 'channel' });
        return { status: 200, body: { connections: [{ peerId: 'bob', token: 'x.y.z', url: 'wss://example.livekit.cloud' }], refreshAfterMs: 20_000 } };
      })
    );
    const result = await client.getChannelVoiceToken();
    assert.equal(result.connections[0].peerId, 'bob');
    assert.equal(result.connections[0].token, 'x.y.z');
    assert.equal(result.refreshAfterMs, 20_000);
  });
});

describe('RiderCommsClient directions', () => {
  it('POSTs coordinates through the authenticated Rider Comms backend', async () => {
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
    const client = new RiderCommsClient(
      'http://example.test',
      fakeFetch((url, init) => {
        assert.equal(url, 'http://example.test/directions');
        assert.equal(init.method, 'POST');
        assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer session-token');
        assert.deepEqual(JSON.parse(init.body as string), {
          origin: { lat: 51.5, lon: -0.1 },
          destination: { lat: 51.51, lon: -0.11 },
          avoid: { highways: false, tolls: false, ferries: false },
        });
        return { status: 200, body: route };
      }),
      'session-token',
    );

    assert.deepEqual(
      await client.getDrivingRoute(
        { lat: 51.5, lon: -0.1 },
        { lat: 51.51, lon: -0.11 },
      ),
      route,
    );
  });
});

describe('RiderCommsClient places and friends', () => {
  it('shapes place searches and paged friend lookups', async () => {
    const calls: Array<{ url: string; method?: string; body?: unknown }> = [];
    const client = new RiderCommsClient('http://example.test', fakeFetch((url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body as string) : undefined });
      return { status: 200, body: { places: [], incoming: [], outgoing: [], profiles: {}, friends: [], nextCursor: null } };
    }));
    await client.searchNearbyPlaces(['gas_station'], { lat: 51.5, lon: -0.1 });
    await client.searchPlaces('motorcycle parking', { lat: 51.5, lon: -0.1 });
    await client.getSocialBootstrap();
    await client.suggestPlaces('ace', { lat: 51.5, lon: -0.1 }, 'session-0123456789');
    await client.placeDetails('abc_1', 'session-0123456789');
    await client.searchAlongRoute('petrol station', [{ lat: 51.5, lon: -0.1 }, { lat: 51.6, lon: -0.2 }]);
    await client.getDrivingRoute({ lat: 51.5, lon: -0.1 }, { lat: 51.6, lon: -0.2 }, undefined, { lat: 51.55, lon: -0.15 });
    await client.getFriendRequests('rider 1', { before: 'cursor-1', limit: 20 });
    await client.getFriends('rider 1', { before: 'cursor-2' });
    await client.getFriends('rider 1');
    assert.deepEqual(calls, [
      { url: 'http://example.test/places/nearby', method: 'POST', body: { includedTypes: ['gas_station'], near: { lat: 51.5, lon: -0.1 } } },
      { url: 'http://example.test/places/search', method: 'POST', body: { query: 'motorcycle parking', near: { lat: 51.5, lon: -0.1 } } },
      { url: 'http://example.test/social/bootstrap', method: 'GET', body: undefined },
      { url: 'http://example.test/places/autocomplete', method: 'POST', body: { input: 'ace', near: { lat: 51.5, lon: -0.1 }, sessionToken: 'session-0123456789' } },
      { url: 'http://example.test/places/details', method: 'POST', body: { placeId: 'abc_1', sessionToken: 'session-0123456789' } },
      { url: 'http://example.test/places/along-route', method: 'POST', body: { query: 'petrol station', path: [{ lat: 51.5, lon: -0.1 }, { lat: 51.6, lon: -0.2 }] } },
      { url: 'http://example.test/directions', method: 'POST', body: { origin: { lat: 51.5, lon: -0.1 }, destination: { lat: 51.6, lon: -0.2 }, avoid: { highways: false, tolls: false, ferries: false }, via: { lat: 51.55, lon: -0.15 } } },
      { url: 'http://example.test/riders/rider%201/friend-requests?limit=20&before=cursor-1', method: 'GET', body: undefined },
      { url: 'http://example.test/riders/rider%201/friends?limit=100&before=cursor-2', method: 'GET', body: undefined },
      { url: 'http://example.test/riders/rider%201/friends?limit=100', method: 'GET', body: undefined },
    ]);
  });
});


describe('RiderCommsClient authenticated request hardening', () => {
  it('refuses redirects with bearer credentials, omits ambient cookies, and disables API caching', async () => {
    const client = new RiderCommsClient('https://api.example.test', fakeFetch((_url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.cache, 'no-store');
      assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer synthetic-token');
      return { status: 200, body: { sessions: [] } };
    }), 'synthetic-token');
    assert.deepEqual(await client.getSessions(), { sessions: [] });
  });
});

describe('RiderCommsClient passkeys', () => {
  it('submits discoverable proof without an account selector and keeps key changes on the bearer session', async () => {
    const requests: Array<[string, string | undefined, string | undefined, unknown]> = [];
    const transport = fakeFetch((url, init) => {
      requests.push([new URL(url).pathname, init.method, (init.headers as Record<string, string>).Authorization,
        init.body === undefined ? undefined : JSON.parse(init.body as string)]);
      return { status: 200, body: {} };
    });
    const publicClient = new RiderCommsClient('https://example.test', transport);
    const riderClient = new RiderCommsClient('https://example.test', transport, 'existing-session-fixture');
    const signal = new AbortController().signal;
    const credential = { id: 'fixture', rawId: 'fixture', type: 'public-key' as const, response: {}, clientExtensionResults: {} };
    await publicClient.passkeyAvailability(signal);
    await publicClient.beginPasskeySignIn(signal);
    await publicClient.completePasskeySignIn('fixture-challenge', credential, signal);
    await riderClient.listPasskeys(signal);
    await riderClient.beginPasskeyEnrollment(signal);
    await riderClient.completePasskeyEnrollment(credential, signal);
    await riderClient.removePasskey('fixture', signal);
    assert.deepEqual(requests, [
      ['/auth/passkeys/availability', 'GET', undefined, undefined],
      ['/auth/passkeys/sign-in/challenge', 'POST', undefined, {}],
      ['/auth/passkeys/sign-in/complete', 'POST', undefined, { challenge: 'fixture-challenge', credential }],
      ['/auth/passkeys', 'GET', 'Bearer existing-session-fixture', undefined],
      ['/auth/passkeys/enrol/challenge', 'POST', 'Bearer existing-session-fixture', {}],
      ['/auth/passkeys/enrol/complete', 'POST', 'Bearer existing-session-fixture', { credential }],
      ['/auth/passkeys/remove', 'POST', 'Bearer existing-session-fixture', { id: 'fixture' }],
    ]);
  });
});

it('fetches signed-in hosting allowances and sends only route coordinates for hazard refresh', async () => {
  const requests: { endpoint: string; method?: string; body: unknown }[] = [];
  const client = new RiderCommsClient('https://example.test', fakeFetch((url, init) => {
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer synthetic-rider');
    const endpoint = new URL(url).pathname;
    requests.push({ endpoint, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return { status: 200, body: endpoint.endsWith('/hosting-allowance') ? { used: 1, limit: 2 } : { hazards: [] } };
  }), 'synthetic-rider');
  const origin = { lat: 51, lon: -1, fixtureMetadata: 'not forwarded' };
  const destination = { lat: 52, lon: -2 };
  assert.deepEqual(await client.getRideHostAllowance(new AbortController().signal), { used: 1, limit: 2 });
  assert.deepEqual(await client.getHazardsAlongRoute([origin, destination]), { hazards: [] });
  assert.deepEqual(requests, [
    { endpoint: '/rides/hosting-allowance', method: 'GET', body: undefined },
    { endpoint: '/hazards/along-route', method: 'POST', body: { path: [{ lat: 51, lon: -1 }, destination] } },
  ]);
});

describe('RiderCommsClient recent ride sync', () => {
  it('sends only the bounded summaries under the authenticated session', async () => {
    const entries = [{ endedAt: 1_800_000_000_000, durationMs: 120_000, riders: 2, distanceMeters: 1200 }];
    const client = new RiderCommsClient('https://example.test', fakeFetch((url, init) => {
      assert.equal(url, 'https://example.test/auth/recent-rides/sync');
      assert.equal(init.method, 'POST');
      assert.equal((init.headers as Record<string,string>).Authorization, 'Bearer test-token');
      assert.deepEqual(JSON.parse(init.body as string), { entries });
      return { status: 200, body: { entries } };
    }), 'test-token');
    assert.deepEqual(await client.syncRecentRides(entries), { entries });
  });
});

describe('RiderCommsClient shared ride route', () => {
  it('sets and clears a route with the encoded ride identifier and exact payload', async () => {
    const route = {
      points: [{ lat: 51.5, lon: -0.12 }, { lat: 51.51, lon: -0.13 }],
      destination: { lat: 51.51, lon: -0.13, label: 'Meeting point' },
    };
    const saved = { ...route, setAt: 123 };
    const requests: Array<{ method: string | undefined; url: string; body: unknown }> = [];
    const client = new RiderCommsClient('https://example.test', fakeFetch((url, init) => {
      requests.push({ method: init.method, url, body: init.body ? JSON.parse(init.body as string) : undefined });
      return { status: 200, body: { sharedRoute: init.method === 'PUT' ? saved : null } };
    }), 'fixture-session');
    assert.deepEqual(await client.setSharedRideRoute('ride/1', route), { sharedRoute: saved });
    assert.deepEqual(await client.setSharedRideRoute('ride/1', null), { sharedRoute: null });
    assert.deepEqual(requests, [
      { method: 'PUT', url: 'https://example.test/rides/ride%2F1/route', body: route },
      { method: 'DELETE', url: 'https://example.test/rides/ride%2F1/route', body: undefined },
    ]);
  });
});
