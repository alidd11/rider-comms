import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getLiveKitCredentialsFromEnv, liveKitRoomServiceUrl, mintVoiceToken, proximityRoomName, rideRoomName } from '../src/liveKitToken.ts';

const FAKE_CREDS = { apiKey: 'fake-key', apiSecret: 'fake-secret-at-least-32-bytes-long!!', url: 'wss://example.livekit.cloud' };

describe('liveKitToken', () => {
  it('reads credentials from env only when all three vars are present', () => {
    assert.equal(getLiveKitCredentialsFromEnv({}), null);
    assert.equal(getLiveKitCredentialsFromEnv({ LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's' }), null);
    assert.deepEqual(
      getLiveKitCredentialsFromEnv({ LIVEKIT_API_KEY: 'k', LIVEKIT_API_SECRET: 's', LIVEKIT_URL: 'wss://x' }),
      { apiKey: 'k', apiSecret: 's', url: 'wss://x' }
    );
  });

  it('maps LiveKit media URLs to the provider room-service origin', () => {
    assert.equal(liveKitRoomServiceUrl('wss://example.livekit.cloud'), 'https://example.livekit.cloud');
    assert.equal(liveKitRoomServiceUrl('ws://127.0.0.1:7880'), 'http://127.0.0.1:7880');
    assert.equal(liveKitRoomServiceUrl('https://example.livekit.cloud'), 'https://example.livekit.cloud');
    assert.throws(() => liveKitRoomServiceUrl('ftp://example.com'), /LIVEKIT_URL/);
  });

  it('uses a stable opaque room for exactly one proximity pair', () => {
    assert.equal(rideRoomName('abc123'), 'ride:abc123');
    const room = proximityRoomName('alice', 'bob');
    assert.equal(room, proximityRoomName('bob', 'alice'));
    assert.match(room, /^proximity:[a-f0-9]{32}$/);
    assert.equal(room.includes('alice'), false);
    assert.notEqual(room, proximityRoomName('alice', 'charlie'));
  });

  it('mints a real, well-formed JWT carrying the requested room and identity', async () => {
    const { token, url } = await mintVoiceToken(FAKE_CREDS, 'rider_alice', 'ride:abc123', 60);
    assert.equal(url, FAKE_CREDS.url);
    const parts = token.split('.');
    assert.equal(parts.length, 3); // header.payload.signature

    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    assert.equal(payload.sub, 'rider_alice');
    assert.equal(payload.video.room, 'ride:abc123');
    assert.equal(payload.video.roomJoin, true);
    assert.equal(payload.video.canPublish, true);
    assert.deepEqual(payload.video.canPublishSources, ['microphone']);
    assert.equal(payload.video.canPublishData, false);
    assert.equal(payload.video.canSubscribe, true);
    assert.ok(payload.exp - payload.nbf <= 60);
    assert.ok(payload.exp - payload.nbf >= 59);
  });
  it('rejects missing, unbounded and invalid TTL rather than falling back to the SDK six-hour default', async () => {
    for (const ttl of [undefined, 0, -1, 1.5, 61, 21600, NaN, Infinity, '6h']) {
      await assert.rejects(
        mintVoiceToken(FAKE_CREDS, 'rider_alice', 'ride:abc123', ttl as number),
        /Voice token TTL must be between 1 and 60 seconds/,
      );
    }
  });

});
