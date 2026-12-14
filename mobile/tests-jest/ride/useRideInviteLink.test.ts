import * as React from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { SupportInboxLinkProvider, useDeferredMapLink } from '../../src/navigation/SupportInboxLink';

const earlier = 'ridercomms://join?code=abc234';
const later = 'ridercomms://join?code=xyz789';
let deliver: (event: { url: string }) => void;
let remove: jest.Mock;
let initial: jest.SpiedFunction<typeof Linking.getInitialURL>;
const supportFlag = 'EXPO_PUBLIC_PRIVATE_SUPPORT_INBOX_ENABLED';
let originalSupportFlag: string | undefined;
const wrapper = ({ children }: { children?: React.ReactNode }) => React.createElement(SupportInboxLinkProvider, { children });
let subscribe: jest.SpiedFunction<typeof Linking.addEventListener>;

beforeEach(() => {
  originalSupportFlag = process.env[supportFlag];
  delete process.env[supportFlag];
  initial = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null).mockClear();
  remove = jest.fn();
  subscribe = jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    deliver = listener;
    return { remove } as ReturnType<typeof Linking.addEventListener>;
  }).mockClear();
});
afterEach(() => {
  if (originalSupportFlag === undefined) delete process.env[supportFlag];
  else process.env[supportFlag] = originalSupportFlag;
  jest.restoreAllMocks();
});

test('holds a ride link until guidance and Ride Safe no longer block it, then prefills just once', async () => {
  const open = jest.fn();
  const view = await renderHook(({ blocked }: { blocked: boolean }) => useDeferredMapLink(true, blocked, open), { initialProps: { blocked: true }, wrapper });
  await act(async () => deliver({ url: earlier }));
  await act(async () => deliver({ url: 'https://example.com/join?code=xxx234' }));
  expect(open).not.toHaveBeenCalled();
  await view.rerender({ blocked: false });
  expect(open.mock.calls).toEqual([['ABC234']]);
  await view.rerender({ blocked: true });
  await view.rerender({ blocked: false });
  expect(open).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

test('uses the cold-start invite when the map is ready', async () => {
  initial.mockResolvedValue(earlier);
  const open = jest.fn();
  await renderHook(() => useDeferredMapLink(true, false, open), { wrapper });
  expect(open.mock.calls).toEqual([['ABC234']]);
});

test('a late cold-start read does not replace a newer invite', async () => {
  let resolve!: (url: string) => void;
  initial.mockReturnValue(new Promise((done) => { resolve = done; }));
  const open = jest.fn();
  const view = await renderHook(({ blocked }: { blocked: boolean }) => useDeferredMapLink(true, blocked, open), { initialProps: { blocked: true }, wrapper });
  await act(async () => deliver({ url: later }));
  await act(async () => resolve(earlier));
  await view.rerender({ blocked: false });
  expect(open.mock.calls).toEqual([['XYZ789']]);
});

test('a cold-start response after unmount is ignored', async () => {
  let resolve!: (url: string) => void;
  initial.mockReturnValue(new Promise((done) => { resolve = done; }));
  const open = jest.fn();
  const view = await renderHook(() => useDeferredMapLink(true, false, open), { wrapper });
  await view.unmount();
  await act(async () => resolve(earlier));
  expect(open).not.toHaveBeenCalled();
});

test('a failed cold-start read does not stop later live invites', async () => {
  initial.mockRejectedValue(new Error('Initial URL unavailable'));
  const open = jest.fn();
  await renderHook(() => useDeferredMapLink(true, false, open), { wrapper });
  await act(async () => deliver({ url: later }));
  expect(open.mock.calls).toEqual([['XYZ789']]);
});

test('the secondary map instance never subscribes or reads the cold-start invite', async () => {
  const open = jest.fn();
  await renderHook(() => useDeferredMapLink(false, false, open), { wrapper });
  expect(initial).not.toHaveBeenCalled();
  expect(subscribe).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
