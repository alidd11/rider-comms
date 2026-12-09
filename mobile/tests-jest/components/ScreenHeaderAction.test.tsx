import * as React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ScreenHeader, ScreenHeaderAction } from '../../src/components/ScreenHeader';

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

test('a screen supplies a stable back selector without changing its accessible return label', async () => {
  const back = jest.fn();
  const view = await render(<ScreenHeader title="Friends" onBack={back}
    backLabel="Back to menu" backTestID="friends-back-to-menu" />);
  const button = view.getByTestId('friends-back-to-menu');
  expect(button).toBe(view.getByRole('button', { name: 'Back to menu' }));
  await fireEvent.press(button);
  expect(back).toHaveBeenCalledTimes(1);
});
