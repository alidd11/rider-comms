import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Alert, Share } from 'react-native';
import { shareRiderId, toggleRideLocationSharing } from '../../src/friends/profileActions';

afterEach(() => { jest.restoreAllMocks(); });

test.each(['shared', 'dismissed', 'rejected'] as const)('native share sheet can be %s', async (outcome) => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const share = jest.spyOn(Share, 'share');
  if (outcome === 'rejected') share.mockRejectedValue(new Error('native presentation rejected'));
  else share.mockResolvedValue({ action: outcome === 'shared' ? Share.sharedAction : Share.dismissedAction, activityType: undefined });

  await expect(shareRiderId('Test Rider', 'synthetic-id')).resolves.toBeUndefined();
  expect(share).toHaveBeenCalledWith({ message: 'Test Rider on Rider Comms: synthetic-id' });
  if (outcome === 'rejected') expect(alert).toHaveBeenCalledWith('Couldn’t open sharing', 'Try sharing the Rider ID again.');
  else expect(alert).not.toHaveBeenCalled();
});

describe.each([false, true])('sharing currently %s', (sharing) => {
  test.each(['success', 'refused', 'rejected'] as const)('location sharing change %s settles safely', async (outcome) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const setSharing = jest.fn();
    if (outcome === 'rejected') setSharing.mockRejectedValue(new Error('native permission request failed'));
    else setSharing.mockResolvedValue(outcome === 'success');

    await expect(toggleRideLocationSharing(sharing, setSharing)).resolves.toBeUndefined();
    expect(setSharing).toHaveBeenCalledWith(!sharing);
    if (outcome === 'success') expect(alert).not.toHaveBeenCalled();
    else expect(alert).toHaveBeenCalledWith(sharing ? 'Couldn’t stop sharing' : 'Location not shared', expect.any(String));
  });
});

test('Friends profile wires More sharing and releases its location toggle after the helper settles', () => {
  const source = readFileSync(join(__dirname, '../../src/screens/FriendsScreen.tsx'), 'utf8');
  expect(source).toMatch(/text: 'Share Rider ID', onPress: \(\) => \{\s*void shareRiderId\(profile\?\.displayName \?\? friend\.displayName, friend\.riderId\)/);
  expect(source).toMatch(/setLocationShareBusy\(true\);\s*void toggleRideLocationSharing\(shareRideLocation, setRideLocationSharing\)\s*\.finally\(\(\) => setLocationShareBusy\(false\)\)/);
});
