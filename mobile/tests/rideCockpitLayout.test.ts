import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const native = readFileSync(new URL('../src/ride/HostPanel.tsx', import.meta.url), 'utf8');

test('Ride cockpit keeps join and host affordances consistent on native', () => {
  for (const label of ['PRIVATE GROUP RIDES', '01 / JOIN', '02 / HOST', 'Join a ride', 'Start a ride']) {
      assert.ok(native.includes(label), `Missing ride cockpit label: ${label}`);
    }
  assert.ok(native.includes("Start or join a ride"));
  assert.ok(native.includes("Share a six-character code to invite riders."));
  assert.match(native, /normalizeRideCodeInput/);
});

test('Active ride shares invite cautiously and never conceals location opt-in state', () => {
  const inviteNote = 'Only share this invite with riders you want in your group.';
  assert.ok(native.includes(inviteNote));
  assert.match(native, /shareRideLocation \? 'On' : 'Off'/);
  assert.match(native, /<Switch[\s\S]*?accessibilityLabel="Share my location with this ride"/);
});
