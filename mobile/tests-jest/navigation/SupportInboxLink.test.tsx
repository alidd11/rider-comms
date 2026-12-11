import * as React from 'react';
import { AppState, Linking, type AppStateStatus } from 'react-native';
import { act, render } from '@testing-library/react-native';
import { SUPPORT_INBOX_APP_LINK } from '@rider-comms/shared';
import { SupportInboxLinkProvider, useDeferredMapLink } from '../../src/navigation/SupportInboxLink';

let receive: (event: { url: string }) => void;
let activity: (state: AppStateStatus) => void;
const remove = jest.fn();
let previous: string | undefined;
let currentState: PropertyDescriptor | undefined;
beforeEach(() => {
  previous = process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED;
  process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED = 'true';
  currentState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null).mockClear();
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    receive = listener;
    return { remove } as ReturnType<typeof Linking.addEventListener>;
  }).mockClear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    activity = listener;
    return { remove } as ReturnType<typeof AppState.addEventListener>;
  });
  remove.mockClear();
});
afterEach(() => {
  if (previous === undefined) delete process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED;
  else process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED = previous;
  jest.restoreAllMocks();
  if (currentState) Object.defineProperty(AppState, 'currentState', currentState);
});

function Tree({ open, map = true, blocked = false }: { open: () => void; map?: boolean; blocked?: boolean }) {
  return <SupportInboxLinkProvider>{map ? <MapConsumer blocked={blocked} open={open} /> : null}</SupportInboxLinkProvider>;
}
function MapConsumer({ blocked, open }: { blocked: boolean; open: () => void }) {
  useDeferredMapLink(true, blocked, () => undefined, open);
  return null;
}

test('queues the exact cold launch across sign-in and guidance, then opens the existing Inbox once', async () => {
  jest.mocked(Linking.getInitialURL).mockResolvedValue(SUPPORT_INBOX_APP_LINK);
  const open = jest.fn();
  const view = await render(<Tree open={open} map={false} />);
  expect(open).not.toHaveBeenCalled();
  await view.rerender(<Tree open={open} blocked />);
  expect(open).not.toHaveBeenCalled();
  await view.rerender(<Tree open={open} />);
  expect(open.mock.calls).toEqual([[]]);
  await view.rerender(<Tree open={open} blocked />);
  await view.rerender(<Tree open={open} />);
  expect(open).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(3);
});

test('allows no case payload or query token and waits for foreground on warm open', async () => {
  const open = jest.fn();
  await render(<Tree open={open} />);
  for (const url of [null, 'https://something.example/account/support/', 'ridercomms://support-inbox?token=invalid',
    'ridercomms://support-inbox#case', 'ridercomms://support-inbox/reference']) {
    if (url) await act(async () => receive({ url }));
  }
  expect(open).not.toHaveBeenCalled();
  await act(async () => activity('background'));
  await act(async () => receive({ url: SUPPORT_INBOX_APP_LINK }));
  expect(open).not.toHaveBeenCalled();
  await act(async () => activity('active'));
  expect(open.mock.calls).toEqual([[]]);
});

test('does not replay a cold read if an exact warm handoff already happened', async () => {
  let resolve!: (url: string) => void;
  jest.mocked(Linking.getInitialURL).mockImplementation(() => new Promise((r) => { resolve = r; }));
  const open = jest.fn();
  await render(<Tree open={open} />);
  await act(async () => receive({ url: SUPPORT_INBOX_APP_LINK }));
  await act(async () => resolve(SUPPORT_INBOX_APP_LINK));
  expect(open).toHaveBeenCalledTimes(1);
});

test('does not reopen stale requests when a long ride has ended', async () => {
  const time = jest.spyOn(Date, 'now').mockReturnValue(10_000);
  const open = jest.fn();
  const view = await render(<Tree open={open} blocked />);
  await act(async () => receive({ url: SUPPORT_INBOX_APP_LINK }));
  time.mockReturnValue(130_001);
  await view.rerender(<Tree open={open} />);
  expect(open).not.toHaveBeenCalled();
  await act(async () => receive({ url: SUPPORT_INBOX_APP_LINK }));
  expect(open).toHaveBeenCalledTimes(1);
});

test('ignores a late cold read after unmount; a failed native read does not disable live delivery', async () => {
  let resolve!: (url: string) => void;
  jest.mocked(Linking.getInitialURL).mockImplementationOnce(() => new Promise((r) => { resolve = r; }))
    .mockRejectedValueOnce(new Error('fixture unavailable'));
  const open = jest.fn();
  const first = await render(<Tree open={open} />);
  await first.unmount();
  await act(async () => resolve(SUPPORT_INBOX_APP_LINK));
  expect(open).not.toHaveBeenCalled();
  await render(<Tree open={open} />);
  await act(async () => receive({ url: SUPPORT_INBOX_APP_LINK }));
  expect(open).toHaveBeenCalledTimes(1);
});

test('disabled build only subscribes for ride invites and ignores support links', async () => {
  delete process.env.EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED;
  const open = jest.fn();
  await render(<Tree open={open} />);
  expect(Linking.getInitialURL).toHaveBeenCalledTimes(1);
  expect(Linking.addEventListener).toHaveBeenCalledTimes(1);
  await act(async () => receive({ url: SUPPORT_INBOX_APP_LINK }));
  expect(open).not.toHaveBeenCalled();
});
