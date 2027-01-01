import { colors } from '../../src/theme';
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

// The React Native Jest auto-mock models currentState as a function.
// Set the native property explicitly so each test owns its initial state.
const initialStateProperty = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
beforeEach(() => {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
});
afterEach(() => {
  Object.defineProperty(AppState, 'currentState', initialStateProperty);
  jest.restoreAllMocks();
});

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
  expect(screen.getByText('Submit follow-up')).toHaveStyle({ color: colors.accentInk });
  await fireEvent.press(screen.getByRole('button', { name: 'Submit follow-up' }));
  expect(await screen.findByText('This private support case is no longer available.')).toBeTruthy();
  expect(screen.queryByText(content)).toBeNull();
  expect(screen.queryByDisplayValue('Unsent private draft')).toBeNull();
  expect(client.submitPrivateSupportFollowUp).toHaveBeenCalledTimes(1);
});

test('does not load private support content if focus occurs while the app is already backgrounded', async () => {
  const current = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'background' });
  let changed: ((status: AppStateStatus) => void) | undefined;
  const add = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, fn) => {
    changed = fn;
    return { remove: jest.fn() };
  });
  const client = {
    getPrivateSupportCase: jest.fn<Promise<PrivateSupportCase>, [string, AbortSignal]>().mockResolvedValue(details),
    submitPrivateSupportFollowUp: jest.fn(),
  };
  try {
    await render(<PrivateSupportInboxDetail client={client} reference={reference} />);
    expect(client.getPrivateSupportCase).not.toHaveBeenCalled();
    expect(screen.queryByText(content)).toBeNull();
    await act(async () => { changed?.('active'); });
    expect(await screen.findByText(content)).toBeTruthy();
    expect(client.getPrivateSupportCase).toHaveBeenCalledTimes(1);
  } finally {
    add.mockRestore();
    Object.defineProperty(AppState, 'currentState', current);
  }
});


test('duplicate active events preserve a foreground draft; background and re-entry still clear it', async () => {
  let changed: ((status: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, fn) => {
    changed = fn;
    return { remove: jest.fn() };
  });
  const client = {
    getPrivateSupportCase: jest.fn<Promise<PrivateSupportCase>, [string, AbortSignal]>().mockResolvedValue(details),
    submitPrivateSupportFollowUp: jest.fn(),
  };
  await render(<PrivateSupportInboxDetail client={client} reference={reference} />);
  expect(await screen.findByText(content)).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Private support follow-up'), 'Unsent fixture draft');
  await act(async () => { changed?.('active'); changed?.('active'); });
  expect(client.getPrivateSupportCase).toHaveBeenCalledTimes(1);
  expect(screen.getByDisplayValue('Unsent fixture draft')).toBeTruthy();
  await act(async () => { changed?.('inactive'); changed?.('background'); });
  expect(screen.queryByText(content)).toBeNull();
  expect(screen.queryByDisplayValue('Unsent fixture draft')).toBeNull();
  await act(async () => { changed?.('active'); changed?.('active'); });
  expect(await screen.findByText(content)).toBeTruthy();
  expect(client.getPrivateSupportCase).toHaveBeenCalledTimes(2);
  expect(screen.queryByDisplayValue('Unsent fixture draft')).toBeNull();
});

test('a retired private request cannot restore content after background or client replacement', async () => {
  let changed: ((status: AppStateStatus) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, fn) => {
    changed = fn;
    return { remove: jest.fn() };
  });
  let finishFirst!: (result: PrivateSupportCase) => void;
  let finishSecond!: (result: PrivateSupportCase) => void;
  const previous = {
    getPrivateSupportCase: jest.fn<Promise<PrivateSupportCase>, [string, AbortSignal]>()
      .mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; })),
    submitPrivateSupportFollowUp: jest.fn(),
  };
  const replacementDetails = { ...details, messages: [{ publishedAt: 3, message: 'Current fixture message' }] };
  const replacement = {
    getPrivateSupportCase: jest.fn<Promise<PrivateSupportCase>, [string, AbortSignal]>().mockResolvedValue(replacementDetails),
    submitPrivateSupportFollowUp: jest.fn(),
  };
  const view = await render(<PrivateSupportInboxDetail client={previous} reference={reference} />);
  await act(async () => { changed?.('background'); finishFirst(details); });
  expect(previous.getPrivateSupportCase.mock.calls[0]?.[1].aborted).toBe(true);
  expect(screen.queryByText(content)).toBeNull();
  await act(async () => { changed?.('active'); });
  await view.rerender(<PrivateSupportInboxDetail client={replacement} reference={reference} />);
  expect(previous.getPrivateSupportCase.mock.calls[1]?.[1].aborted).toBe(true);
  await act(async () => { finishSecond(details); });
  expect(await screen.findByText('Current fixture message')).toBeTruthy();
  expect(screen.queryByText(content)).toBeNull();
});
