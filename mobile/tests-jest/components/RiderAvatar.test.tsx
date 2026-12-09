import * as React from 'react';
import { render } from '@testing-library/react-native';
import { RiderAvatar } from '../../src/components/RiderAvatar';
import { DEFAULT_AVATAR_ID } from '../../src/settings/avatars';

test('a rider whose profile is still loading keeps the standard avatar geometry', async () => {
  const avatar = await render(<RiderAvatar avatarId={null} size={26} />);
  const pending = avatar.toJSON();
  expect(pending).not.toBeNull();
  await avatar.rerender(<RiderAvatar avatarId={DEFAULT_AVATAR_ID} size={26} />);
  expect(avatar.toJSON()).toEqual(pending);
});
