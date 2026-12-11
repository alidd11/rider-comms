import * as React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ApiError, type PrivateSupportCase } from '../../src/api/client';
import { PrivateSupportInboxDetail } from '../../src/screens/PrivateSupportInboxDetail';

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => jest.requireActual<typeof React>('react').useEffect(callback, [callback]),
}));

const reference = '10000000-0000-4000-8000-000000000001';
const content = 'Private fixture message';
const details: PrivateSupportCase = {
  case: { reference, availableSince: 1, messageContentAvailable: true, followUpAvailable: true },
  messages: [{ publishedAt: 2, message: content }],
};

test('clears private text on background and rechecks access on return', async () => {
  let changed: ((status: AppStateStatus) => void) | undefined;
  const add = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, fn) => {
    changed = fn;
    return { remove: jest.fn() };
  });
  const client = {
    getPrivateSupportCase: jest.fn<Promise<PrivateSupportCase>, [string, AbortSignal]>()
      .mockResolvedValueOnce(details).mockRejectedValueOnce(new ApiError(404, {})),
    submitPrivateSupportFollowUp: jest.fn(),
  };
  try {
    await render(<PrivateSupportInboxDetail client={client} reference={reference} />);
    expect(await screen.findByText(content)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('Private support follow-up'), 'Unsent private draft');
    await act(async () => { changed?.('background'); });
    expect(screen.queryByText(content)).toBeNull();
    expect(screen.queryByDisplayValue('Unsent private draft')).toBeNull();
    expect(client.getPrivateSupportCase.mock.calls[0]?.[1].aborted).toBe(true);
    await act(async () => { changed?.('active'); });
    expect(await screen.findByText('Couldn’t open this private support case.')).toBeTruthy();
    expect(client.getPrivateSupportCase).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(content)).toBeNull();
  } finally {
    add.mockRestore();
  }
});

test('removes private text and the draft if access is withdrawn during follow-up', async () => {
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  const client = {
    getPrivateSupportCase: jest.fn<Promise<PrivateSupportCase>, [string, AbortSignal]>().mockResolvedValue(details),
    submitPrivateSupportFollowUp: jest.fn().mockRejectedValue(new ApiError(404, {})),
  };
  await render(<PrivateSupportInboxDetail client={client} reference={reference} />);
  expect(await screen.findByText(content)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Private support follow-up'), 'Unsent private draft');
  await fireEvent.press(screen.getByRole('button', { name: 'Submit follow-up' }));
  expect(await screen.findByText('This private support case is no longer available.')).toBeTruthy();
  expect(screen.queryByText(content)).toBeNull();
  expect(screen.queryByDisplayValue('Unsent private draft')).toBeNull();
  expect(client.submitPrivateSupportFollowUp).toHaveBeenCalledTimes(1);
});
