import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS,
  DEFAULT_PROXIMITY_VOICE_REFRESH_MS,
  formatActiveSpeakerSummary,
  eligibleVoicePeerIds,
  proximityVoiceStatus,
  prunePeerSet,
  resolveProximityVoiceRetryDelay,
  resolveProximityVoiceTiming,
} from '../src/voice/proximityVoiceState.ts';

describe('proximity voice state', () => {
  it('uses the server cadence and lease when valid', () => {
    assert.deepEqual(resolveProximityVoiceTiming(20_000, 60_000), {
      refreshAfterMs: 20_000,
      authorizationLeaseMs: 60_000,
    });
  });

  it('falls back safely and refreshes earlier instead of extending a short server lease', () => {
    assert.deepEqual(resolveProximityVoiceTiming(undefined, undefined), {
      refreshAfterMs: DEFAULT_PROXIMITY_VOICE_REFRESH_MS,
      authorizationLeaseMs: DEFAULT_PROXIMITY_VOICE_AUTHORIZATION_LEASE_MS,
    });
    assert.deepEqual(resolveProximityVoiceTiming(30_000, 10_000), {
      refreshAfterMs: 5_000,
      authorizationLeaseMs: 10_000,
    });
  });

  it('backs transient authorization failures off to the normal refresh cadence', () => {
    assert.equal(resolveProximityVoiceRetryDelay(1, 20_000), 5_000);
    assert.equal(resolveProximityVoiceRetryDelay(2, 20_000), 10_000);
    assert.equal(resolveProximityVoiceRetryDelay(3, 20_000), 20_000);
    assert.equal(resolveProximityVoiceRetryDelay(8, 20_000), 20_000);
    assert.equal(resolveProximityVoiceRetryDelay(1, 3_000), 3_000);
  });

  it('prunes connected/speaking state to the latest authorised roster', () => {
    assert.deepEqual(
      [...prunePeerSet(new Set(['a', 'b', 'c']), new Set(['b', 'd']))],
      ['b'],
    );
  });

  it('excludes muted and duplicate peers from the audio-session roster', () => {
    assert.deepEqual([...eligibleVoicePeerIds(['a', 'b', 'a', 'c'], new Set(['b', 'c']))], ['a']);
    assert.equal(eligibleVoicePeerIds(['a'], new Set(['a'])).size, 0);
    assert.equal(eligibleVoicePeerIds([], new Set()).size, 0);
  });

  it('distinguishes waiting for a remote rider from connected voice and muted peers', () => {
    const base = {
      error: false,
      authorizationExpired: false,
      manuallyMuted: false,
      localSpeaking: false,
      remoteSpeakingNames: [],
      connectedCount: 0,
      pendingCount: 1,
    };
    assert.equal(proximityVoiceStatus(base), 'Connecting Nearby Voice');
    assert.equal(proximityVoiceStatus({ ...base, transportCount: 1 }), 'Nearby Voice · waiting for rider');
    assert.equal(proximityVoiceStatus({ ...base, transportCount: 1, manuallyMuted: true }), 'Nearby Voice · Mic muted');
    assert.equal(proximityVoiceStatus({ ...base, pendingCount: 0, mutedCount: 2 }), 'Nearby Voice · Riders muted');
    assert.equal(proximityVoiceStatus({ ...base, connectedCount: 1, transportCount: 1 }), 'Nearby Voice · Listening');
  });

  it('formats active-speaker summaries for one, two, and larger groups', () => {
    assert.equal(formatActiveSpeakerSummary([]), null);
    assert.equal(formatActiveSpeakerSummary([' Maya ']), 'Maya is speaking');
    assert.equal(formatActiveSpeakerSummary(['Maya', 'Sam']), 'Maya and Sam are speaking');
    assert.equal(formatActiveSpeakerSummary(['Maya', 'Sam', 'Lee', 'Alex']), 'Maya and 3 others are speaking');
  });

  it('prioritises local transmit state and reports lease expiry as reconnecting', () => {
    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: false,
      localSpeaking: true,
      remoteSpeakingNames: ['Maya'],
      connectedCount: 2,
      pendingCount: 2,
    }), 'Nearby Voice · You speaking');

    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: true,
      manuallyMuted: false,
      localSpeaking: false,
      remoteSpeakingNames: [],
      connectedCount: 0,
      pendingCount: 0,
    }), 'Nearby Voice · reconnecting');

    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: true,
      localSpeaking: false,
      remoteSpeakingNames: [],
      connectedCount: 1,
      pendingCount: 1,
    }), 'Nearby Voice · Mic muted');

    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: true,
      localSpeaking: false,
      remoteSpeakingNames: ['Maya'],
      connectedCount: 1,
      pendingCount: 1,
    }), 'Nearby Voice · Maya speaking · Mic muted');
  });

  it('summarises remote speakers and idle states', () => {
    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: false,
      localSpeaking: false,
      remoteSpeakingNames: ['Maya', 'Sam'],
      connectedCount: 2,
      pendingCount: 2,
    }), 'Nearby Voice · Maya + 1 speaking');

    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: false,
      localSpeaking: false,
      remoteSpeakingNames: [],
      connectedCount: 1,
      pendingCount: 1,
    }), 'Nearby Voice · Listening');

    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: false,
      localSpeaking: false,
      remoteSpeakingNames: [],
      connectedCount: 3,
      pendingCount: 3,
    }), 'Nearby Voice · Listening · 3 riders');

    assert.equal(proximityVoiceStatus({
      error: false,
      authorizationExpired: false,
      manuallyMuted: false,
      localSpeaking: false,
      remoteSpeakingNames: [],
      connectedCount: 0,
      pendingCount: 0,
    }), 'Nearby Voice · waiting for riders');
  });
});
