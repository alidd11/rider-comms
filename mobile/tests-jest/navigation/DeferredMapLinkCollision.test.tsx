import * as React from 'react';
import { act, render } from '@testing-library/react-native';
import { AppState, Linking } from 'react-native';
import { SUPPORT_INBOX_APP_LINK } from '@rider-comms/shared';
import { SupportInboxLinkProvider, useDeferredMapLink } from '../../src/navigation/SupportInboxLink';

const RIDE_LINK = 'ridercomms://join?code=ABC234';
const listeners = new Set<(event: { url: string }) => void>();
const key = 'EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED';
let oldFlag: string | undefined;
let oldState: PropertyDescriptor | undefined;
beforeEach(() => {
  oldFlag = process.env[key];
  process.env[key] = 'true';
  oldState = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove() {} });
  jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => { listeners.delete(listener); } } as ReturnType<typeof Linking.addEventListener>;
  });
});
afterEach(() => {
  listeners.clear();
  if (oldFlag === undefined) delete process.env[key];
  else process.env[key] = oldFlag;
  jest.restoreAllMocks();
  if (oldState) Object.defineProperty(AppState, 'currentState', oldState);
});

function Consumers({ blocked, openRide, openInbox }: {
  blocked: boolean; openRide: (code: string) => void; openInbox: () => void;
}): null {
  useDeferredMapLink(true, blocked, openRide, openInbox);
  return null;
}

test.each([
  ['inbox then ride', SUPPORT_INBOX_APP_LINK, RIDE_LINK, 'ride:ABC234'],
  ['ride then inbox', RIDE_LINK, SUPPORT_INBOX_APP_LINK, 'inbox'],
])('only the newest explicit link may navigate after guidance (%s)', async (_label, first, second, expected) => {
  const calls: string[] = [];
  const openRide = (code: string) => calls.push(`ride:${code}`);
  const openInbox = () => calls.push('inbox');
  const tree = (blocked: boolean) => <SupportInboxLinkProvider>
    <Consumers blocked={blocked} openRide={openRide} openInbox={openInbox} />
  </SupportInboxLinkProvider>;
  const view = await render(tree(true));
  expect(listeners.size).toBe(2);
  for (const url of [first, second]) await act(async () => listeners.forEach(listener => listener({ url })));
  expect(calls).toEqual([]);
  await view.rerender(tree(false));
  await view.rerender(tree(true));
  await view.rerender(tree(false));
  expect(calls).toEqual([expected]);
});

test('a malformed warm link and an older cold handoff cannot replace a valid queued invite', async () => {
  const coldReads: ((url: string) => void)[] = [];
  jest.mocked(Linking.getInitialURL).mockImplementation(() => new Promise((resolve) => { coldReads.push(resolve); }));
  const openRide = jest.fn();
  const openInbox = jest.fn();
  const tree = (blocked: boolean) => <SupportInboxLinkProvider>
    <Consumers blocked={blocked} openRide={openRide} openInbox={openInbox} />
  </SupportInboxLinkProvider>;
  const view = await render(tree(true));
  expect(coldReads).toHaveLength(2);
  await act(async () => listeners.forEach(listener => listener({ url: RIDE_LINK })));
  await act(async () => listeners.forEach(listener => listener({ url: `${SUPPORT_INBOX_APP_LINK}?fake=yes` })));
  await act(async () => coldReads.forEach(resolve => resolve(SUPPORT_INBOX_APP_LINK)));
  await view.rerender(tree(false));
  expect(openRide.mock.calls).toEqual([['ABC234']]);
  expect(openInbox).not.toHaveBeenCalled();
});

test('an expired newer Inbox handoff does not resurrect the older ride invite', async () => {
  const time = jest.spyOn(Date, 'now').mockReturnValue(10_000);
  const openRide = jest.fn();
  const openInbox = jest.fn();
  const tree = (blocked: boolean) => <SupportInboxLinkProvider>
    <Consumers blocked={blocked} openRide={openRide} openInbox={openInbox} />
  </SupportInboxLinkProvider>;
  const view = await render(tree(true));
  for (const url of [RIDE_LINK, SUPPORT_INBOX_APP_LINK]) await act(async () => listeners.forEach(listener => listener({ url })));
  time.mockReturnValue(130_001);
  await view.rerender(tree(false));
  expect(openInbox).not.toHaveBeenCalled();
  expect(openRide).not.toHaveBeenCalled();
  await act(async () => listeners.forEach(listener => listener({ url: RIDE_LINK })));
  expect(openRide.mock.calls).toEqual([['ABC234']]);
});

test('Inbox stays queued before its navigator is available', async () => {
  const openRide = jest.fn();
  const openInbox = jest.fn();
  function Consumer({ ready }: { ready: boolean }) {
    useDeferredMapLink(true, false, openRide, ready ? openInbox : undefined);
    return null;
  }
  const tree = (ready: boolean) => <SupportInboxLinkProvider><Consumer ready={ready} /></SupportInboxLinkProvider>;
  const view = await render(tree(false));
  await act(async () => listeners.forEach(listener => listener({ url: SUPPORT_INBOX_APP_LINK })));
  expect(openInbox).not.toHaveBeenCalled();
  await view.rerender(tree(true));
  expect(openInbox).toHaveBeenCalledTimes(1);
  expect(openRide).not.toHaveBeenCalled();
});

test('a consumed cold invite is not replayed after the canonical Map remounts', async () => {
  jest.mocked(Linking.getInitialURL).mockResolvedValue(RIDE_LINK);
  const openRide = jest.fn();
  const openInbox = jest.fn();
  const tree = (map: boolean) => <SupportInboxLinkProvider>
    {map && <Consumers blocked={false} openRide={openRide} openInbox={openInbox} />}
  </SupportInboxLinkProvider>;
  const view = await render(tree(true));
  expect(openRide.mock.calls).toEqual([['ABC234']]);
  await view.rerender(tree(false));
  await view.rerender(tree(true));
  expect(openRide).toHaveBeenCalledTimes(1);
  expect(openInbox).not.toHaveBeenCalled();
});
