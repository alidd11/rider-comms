import * as React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { FriendsListScroll, FriendsSearchTools } from '../../src/screens/FriendsListChrome';

test('the Add Friend button is icon-only and sits in the search row', async () => {
  const toggle = jest.fn();
  const change = jest.fn();
  const view = await render(<FriendsSearchTools query="" onChangeQuery={change} addOpen={false} onToggleAdd={toggle} />);
  const row = () => within(screen.getByTestId('friends-search-tools'));
  expect(row().getByLabelText('Search friends')).toBeTruthy();
  expect(row().queryByText('Add friend')).toBeNull();
  expect(row().queryByRole('button', { name: 'Clear search' })).toBeNull();
  const add = row().getByRole('button', { name: 'Add Rider' });
  expect(add.props.accessibilityState.expanded).toBe(false);
  expect(add).toHaveStyle({ width: 48, minHeight: 48 });
  await fireEvent.press(add);
  expect(toggle).toHaveBeenCalledTimes(1);
  await view.rerender(<FriendsSearchTools query="Alex" onChangeQuery={change} addOpen onToggleAdd={toggle} />);
  expect(row().getByRole('button', { name: 'Close Add Rider' }).props.accessibilityState.expanded).toBe(true);
  const clear = row().getByRole('button', { name: 'Clear search' });
  expect(clear).toHaveStyle({ minWidth: 48, minHeight: 48 });
  await fireEvent.press(clear);
  expect(change).toHaveBeenCalledWith('');
});

test('a short Friends list stays still, then scrolls as list, panel or keyboard space changes', async () => {
  const refresh = jest.fn();
  const view = await render(<FriendsListScroll loading={false} onRefresh={refresh}><Text>Friends</Text></FriendsListScroll>);
  const list = () => screen.getByTestId('friends-list-scroll');
  expect(list().props.scrollEnabled).toBe(false);
  await fireEvent(list(), 'layout', { nativeEvent: { layout: { height: 700 } } });
  await fireEvent(list(), 'contentSizeChange', 390, 700.5);
  expect(list().props.scrollEnabled).toBe(false);
  expect(list().props.refreshControl.props.enabled).toBe(false);
  await fireEvent(list(), 'contentSizeChange', 390, 950);
  expect(list().props.scrollEnabled).toBe(true);
  expect(list().props.refreshControl.props.enabled).toBe(true);
  expect(list().props.refreshControl.props.onRefresh).toBe(refresh);
  await view.rerender(<FriendsListScroll loading onRefresh={refresh}><Text>Friends</Text></FriendsListScroll>);
  expect(list().props.refreshControl.props.refreshing).toBe(true);
  await fireEvent(list(), 'contentSizeChange', 390, 290);
  expect(list().props.scrollEnabled).toBe(false);
  expect(list().props.refreshControl.props.refreshing).toBe(false);
  await fireEvent(list(), 'layout', { nativeEvent: { layout: { height: 250 } } });
  expect(list().props.scrollEnabled).toBe(true);
});
