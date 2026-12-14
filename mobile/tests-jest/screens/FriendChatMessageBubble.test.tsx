import * as React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MessageBubble } from '../../src/screens/FriendChatMessageBubble';
import type { LocalDirectMessage } from '../../src/friends/messageState';

const base: LocalDirectMessage = { id: 'message', fromRiderId: 'self', toRiderId: 'friend', createdAt: new Date(2026, 11, 9, 21, 42).getTime(), text: 'Hi!' };

test('aligns the sender and time to a full-width row and leaves message text uncapped', async () => {
  const options = jest.fn();
  const retry = jest.fn();
  await render(<MessageBubble message={base} currentRiderId="self" onRetry={retry} onLongPress={options} senderName="Test rider" readByPeer />);
  const control = screen.getByTestId('friend-chat-message');
  const time = new Date(base.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  expect(StyleSheet.flatten(control.props.style)).toMatchObject({ flex: 1, minWidth: 0 });
  expect(screen.getByText('Test rider')).toBeTruthy();
  expect(screen.getByText(time).props.numberOfLines).toBe(1);
  expect(screen.getByText('Hi!').props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Read')).toBeTruthy();
  await fireEvent(control, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
  expect(options).not.toHaveBeenCalled();
  await fireEvent(control, 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });
  await fireEvent(control, 'longPress');
  expect(options).toHaveBeenCalledTimes(2);
});

test('long incoming content is not truncated, and only failed outgoing bubbles expose retry', async () => {
  const retry = jest.fn();
  const text = 'A long message with room to wrap at larger type sizes';
  const view = await render(<MessageBubble message={{ ...base, text, fromRiderId: 'friend' }} currentRiderId="self" onRetry={retry} readByPeer={false} follows />);
  expect(screen.getByText(text).props.numberOfLines).toBeUndefined();
  expect(screen.queryByText('Rider')).toBeNull();
  expect(screen.getByLabelText(new RegExp(`Rider.*${text}`))).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  await view.rerender(<MessageBubble message={{ ...base, status: 'pending' }} currentRiderId="self" onRetry={retry} readByPeer={false} />);
  expect(screen.getByText('Sending…')).toBeTruthy();
  await view.rerender(<MessageBubble message={{ ...base, status: 'failed' }} currentRiderId="self" onRetry={retry} readByPeer={false} />);
  await fireEvent.press(screen.getByRole('button'));
  expect(retry).toHaveBeenCalledWith(base.id);
  expect(screen.getByText('Not sent. Tap to retry.')).toBeTruthy();
});
