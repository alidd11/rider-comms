import * as React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ScreenHeaderAction } from '../../src/components/ScreenHeader';

test('the same tool control announces open and closed states as its panel toggles', async () => {
  function Example() {
    const [open, setOpen] = React.useState(false);
    return <ScreenHeaderAction open={open} onPress={() => setOpen(!open)}
      label="Add friend" closeLabel="Close add friend" icon="person-add-outline" />;
  }
  const view = await render(<Example />);
  const add = view.getByRole('button', { name: 'Add friend', expanded: false });
  await fireEvent.press(add);
  const close = view.getByRole('button', { name: 'Close add friend', expanded: true });
  await fireEvent.press(close);
  expect(view.getByRole('button', { name: 'Add friend', expanded: false })).toBeTruthy();
});
