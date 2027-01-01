import { riderPrivateCache } from '../../src/security/privateCache';
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-crypto', () => require('../fixtures/privateCacheCrypto.cjs'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Jest hoists native module replacement.
jest.mock('expo-secure-store', () => require('../fixtures/privateCacheSecureStore.cjs'));
beforeEach(() => {
  jest.requireMock('expo-secure-store').__resetPrivateCacheFixture();
});
import { Alert, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { HazardReport, HazardType } from '@rider-comms/shared';
import { haptics } from '../../src/haptics';
import { ApiError } from '../../src/api/client';
import type { RiderCommsClient } from '../../src/api/client';
import { QUEUED_REPORT_MAX_AGE_MS, QUEUED_REPORT_RETRY_MS, parseQueuedReports, queuedReportsStorageKey, queuedReportsText, useHazardReports } from '../../src/screens/useHazardReports';

function fakeHazard(id: string, type: HazardType = 'police'): HazardReport {
  return {
    id,
    type,
    lat: 51.5,
    lon: -0.1,
    reportedBy: 'rider-1',
    createdAt: 0,
    expiresAt: Number.MAX_SAFE_INTEGER,
    confirmations: 0,
    denials: 0,
  };
}

interface Props {
  client: Partial<RiderCommsClient>;
  hasCurrentLocation: boolean;
  currentLocationRef: { current: { lat: number; lon: number } | null };
  requestCurrentLocation: jest.Mock;
  beginActionIssue?: jest.Mock;
}

async function renderHazards(overrides: Partial<Props> = {}) {
  const props: Props = {
    hasCurrentLocation: true,
    currentLocationRef: { current: { lat: 51.5, lon: -0.1 } },
    requestCurrentLocation: jest.fn(async () => ({ lat: 51.5, lon: -0.1 })),
    ...overrides,
    client: {
      getNearbyHazards: jest.fn(async () => ({ hazards: [] })),
      createHazard: jest.fn(async (type: HazardType, lat: number, lon: number) => ({ ...fakeHazard('new', type), lat, lon })),
      confirmHazard: jest.fn(async () => ({})),
      denyHazard: jest.fn(async () => ({})),
      ...overrides.client,
    },
  };

  return { props, ...await renderHook(
    (p: Props) => useHazardReports(
      p.client as RiderCommsClient,
      p.hasCurrentLocation,
      p.currentLocationRef,
      p.requestCurrentLocation, undefined, null, p.beginActionIssue,
    ),
    { initialProps: props },
  ) };
}

beforeEach(async () => {
  await AsyncStorage.clear();
  riderPrivateCache.activate('me');
  jest.useFakeTimers();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('fetches nearby hazards for the current location', async () => {
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })) };
  const { result } = await renderHazards({ client });

  await waitFor(() => expect(result.current.hazards).toEqual([fakeHazard('h1')]));
  expect(client.getNearbyHazards).toHaveBeenCalledWith(51.5, -0.1);
});

test('a reply without a hazard list keeps the hazards already shown', async () => {
  jest.useFakeTimers();
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })) };
  const { result } = await renderHazards({ client });
  await waitFor(() => expect(result.current.hazards).toEqual([fakeHazard('h1')]));
  client.getNearbyHazards.mockResolvedValueOnce({} as never);
  await act(async () => { jest.advanceTimersByTime(60_000); });
  await act(async () => { await Promise.resolve(); });
  expect(client.getNearbyHazards).toHaveBeenCalledTimes(2);
  expect(result.current.hazards).toEqual([fakeHazard('h1')]);
});

test('a delayed refresh cannot wipe a just-reported marker or its detail card', async () => {
  let resolveOld!: (value: { hazards: HazardReport[] }) => void;
  const client = {
    getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('new')] }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; })),
  };
  const { result } = await renderHazards({ client });
  await act(async () => { await result.current.openReportSheet(); });
  await act(async () => { await result.current.handleReport('police'); });
  await act(async () => { resolveOld({ hazards: [] }); });
  expect(result.current.hazards.map((hazard) => hazard.id)).toEqual(['new']);
  expect(result.current.selectedHazard?.id).toBe('new');
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(client.getNearbyHazards).toHaveBeenCalledTimes(2);
  expect(result.current.hazards.map((hazard) => hazard.id)).toEqual(['new']);
});

test('an older refresh cannot restore an obsolete road report over a newer list', async () => {
  let resolveOld!: (value: { hazards: HazardReport[] }) => void;
  const client = {
    getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('latest')] }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; })),
  };
  const { result } = await renderHazards({ client });
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(result.current.hazards.map((hazard) => hazard.id)).toEqual(['latest']);
  await act(async () => { resolveOld({ hazards: [fakeHazard('obsolete')] }); });
  expect(result.current.hazards.map((hazard) => hazard.id)).toEqual(['latest']);
});

test('clears hazards and skips fetching without a current location', async () => {
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })) };
  const { result } = await renderHazards({ client, hasCurrentLocation: false });

  await waitFor(() => expect(result.current.hazards).toEqual([]));
  expect(client.getNearbyHazards).not.toHaveBeenCalled();
});

test('re-fetches hazards on the refresh interval', async () => {
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [] })) };
  await renderHazards({ client });

  await waitFor(() => expect(client.getNearbyHazards).toHaveBeenCalledTimes(1));

  await act(async () => {
    jest.advanceTimersByTime(60_000);
  });
  await waitFor(() => expect(client.getNearbyHazards).toHaveBeenCalledTimes(2));
});

test('derives the selected hazard from its id', async () => {
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1'), fakeHazard('h2')] })) };
  const { result } = await renderHazards({ client });

  await waitFor(() => expect(result.current.hazards).toHaveLength(2));

  await act(() => {
    result.current.setSelectedHazardId('h2');
  });

  expect(result.current.selectedHazard).toEqual(fakeHazard('h2'));
});

test('opens the report sheet immediately when a location is already known', async () => {
  const requestCurrentLocation = jest.fn();
  const { result } = await renderHazards({ requestCurrentLocation });

  await act(async () => {
    await result.current.openReportSheet();
  });

  expect(result.current.reportSheetOpen).toBe(true);
  expect(requestCurrentLocation).not.toHaveBeenCalled();
});

test('requests a fresh location for the report sheet when none is cached, and alerts if none is available', async () => {
  const requestCurrentLocation = jest.fn(async () => null);
  const { result } = await renderHazards({
    requestCurrentLocation,
    currentLocationRef: { current: null },
  });

  await act(async () => {
    await result.current.openReportSheet();
  });

  expect(requestCurrentLocation).toHaveBeenCalled();
  expect(result.current.reportSheetOpen).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith('Location needed', expect.any(String));
});

test('closing the report sheet clears its pending location', async () => {
  const { result } = await renderHazards();

  await act(async () => {
    await result.current.openReportSheet();
  });
  expect(result.current.reportSheetOpen).toBe(true);

  await act(() => {
    result.current.closeReportSheet();
  });
  expect(result.current.reportSheetOpen).toBe(false);
});

test('reporting a hazard adds it to the list, selects it, and closes the sheet', async () => {
  const client = {
    getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('existing')] })),
    createHazard: jest.fn(async (type: HazardType) => ({ ...fakeHazard('new-hazard', type) })),
  };
  const { result } = await renderHazards({ client });
  await waitFor(() => expect(result.current.hazards).toHaveLength(1));

  await act(async () => {
    await result.current.openReportSheet();
  });
  await act(async () => {
    await result.current.handleReport('police');
  });

  expect(client.createHazard).toHaveBeenCalledWith('police', 51.5, -0.1);
  expect(result.current.hazards.map((h) => h.id)).toEqual(['new-hazard', 'existing']);
  expect(result.current.selectedHazardId).toBe('new-hazard');
  expect(result.current.reportSheetOpen).toBe(false);
});

test('acknowledges only an accepted hazard and ignores a repeated tap', async () => {
  const success = jest.spyOn(haptics, 'success');
  let resolveReport!: (report: HazardReport) => void;
  const createHazard = jest.fn(() => new Promise<HazardReport>((resolve) => { resolveReport = resolve; }));
  const { result } = await renderHazards({ client: { createHazard } });
  await act(async () => { await result.current.openReportSheet(); });
  await act(async () => {
    void result.current.handleReport('accident');
    await result.current.handleReport('accident');
  });
  expect(createHazard).toHaveBeenCalledTimes(1);
  expect(success).not.toHaveBeenCalled();
  await act(async () => { resolveReport(fakeHazard('sent', 'accident')); });
  expect(success).toHaveBeenCalledTimes(1);
});

test('surfaces the email-verification alert distinctly from a generic report failure', async () => {
  const success = jest.spyOn(haptics, 'success');
  const client = {
    createHazard: jest.fn(async () => {
      throw new ApiError(403, { error: 'email_verification_required' });
    }),
  };
  const { result } = await renderHazards({ client });

  await act(async () => {
    await result.current.openReportSheet();
  });
  await act(async () => {
    await result.current.handleReport('camera');
  });

  expect(Alert.alert).toHaveBeenCalledWith('Verify your email', expect.any(String));
  expect(success).not.toHaveBeenCalled();
});

test('reporting without any known location is a no-op', async () => {
  const client = { createHazard: jest.fn() };
  const { result } = await renderHazards({ client, currentLocationRef: { current: null } });

  await act(async () => {
    await result.current.handleReport('accident');
  });

  expect(client.createHazard).not.toHaveBeenCalled();
});

test('confirming waits for server counts and clears the selection', async () => {
  const client = {
    getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })),
    confirmHazard: jest.fn(async () => ({})),
  };
  const { result } = await renderHazards({ client });
  await waitFor(() => expect(result.current.hazards).toHaveLength(1));

  await act(() => {
    result.current.setSelectedHazardId('h1');
  });

  await act(async () => {
    await result.current.handleVote('h1', 'confirm');
  });

  expect(client.confirmHazard).toHaveBeenCalledWith('h1');
  expect(result.current.hazards[0]!.confirmations).toBe(0);
  expect(result.current.selectedHazardId).toBeNull();
});

test('denying a hazard never invents a denial count', async () => {
  const client = {
    getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })),
    denyHazard: jest.fn(async () => ({})),
  };
  const { result } = await renderHazards({ client });
  await waitFor(() => expect(result.current.hazards).toHaveLength(1));

  await act(async () => {
    await result.current.handleVote('h1', 'deny');
  });

  expect(client.denyHazard).toHaveBeenCalledWith('h1');
  expect(result.current.hazards[0]!.denials).toBe(0);
  expect(client.getNearbyHazards).toHaveBeenCalledTimes(1);

  // Apply actual counts only when the already scheduled refresh returns.
  client.getNearbyHazards.mockResolvedValueOnce({ hazards: [{ ...fakeHazard('h1'), denials: 1 }] });
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(result.current.hazards[0]!.denials).toBe(1);
});

test('expires the report confirmation even if its pin stays selected', async () => {
  const { result } = await renderHazards();
  await act(async () => { await result.current.openReportSheet(); });
  await act(async () => { await result.current.handleReport('police'); });
  expect(result.current.reportNotice?.text).toBe('Police reported.');
  await act(async () => { jest.advanceTimersByTime(5_000); });
  expect(result.current.selectedHazardId).toBe('new');
  expect(result.current.reportNotice).toBeNull();
});

test('surfaces a generic alert and still clears selection when a vote fails', async () => {
  const client = {
    getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })),
    confirmHazard: jest.fn(async () => { throw new Error('network down'); }),
  };
  const { result } = await renderHazards({ client });
  await waitFor(() => expect(result.current.hazards).toHaveLength(1));

  await act(() => {
    result.current.setSelectedHazardId('h1');
  });

  await act(async () => {
    await result.current.handleVote('h1', 'confirm');
  });

  expect(Alert.alert).toHaveBeenCalledWith('Couldn’t update road report', expect.any(String));
  expect(result.current.selectedHazardId).toBeNull();
  expect(result.current.hazards[0]!.confirmations).toBe(0);
});

test('confirms the rider\'s report on its card, and says when it was already there', async () => {
  const { result } = await renderHazards({
    client: {
      getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('existing', 'accident')] })),
      createHazard: jest.fn(async (type: HazardType) => fakeHazard(type === 'accident' ? 'existing' : 'fresh', type)),
    },
  });
  await waitFor(() => expect(result.current.hazards).toHaveLength(1));

  await act(async () => { await result.current.openReportSheet(); });
  await act(async () => { await result.current.handleReport('police'); });
  expect(result.current.reportNotice).toEqual({ hazardId: 'fresh', text: 'Police reported.' });

  await act(async () => { await result.current.openReportSheet(); });
  await act(async () => { await result.current.handleReport('accident'); });
  expect(result.current.reportNotice?.text).toBe('Accident already reported here. Thanks for confirming it.');

  // Selecting another report hides the confirmation.
  await act(async () => { result.current.setSelectedHazardId('fresh'); });
  expect(result.current.reportNotice).toBeNull();
});

describe('a report made with no signal', () => {
  async function reportOffline(createHazard: jest.Mock, announce = jest.fn()) {
    const props = {
      hasCurrentLocation: true,
      currentLocationRef: { current: { lat: 51.5, lon: -0.1 } },
      requestCurrentLocation: jest.fn(),
      client: { getNearbyHazards: jest.fn(async () => ({ hazards: [] })), createHazard } as Partial<RiderCommsClient>,
    };
    const view = await renderHook(() => useHazardReports(
      props.client as RiderCommsClient, props.hasCurrentLocation, props.currentLocationRef, props.requestCurrentLocation, announce, 'me',
    ));
    await act(async () => { await view.result.current.openReportSheet(); });
    await act(async () => { await view.result.current.handleReport('police'); });
    return { ...view, announce };
  }

  test('waits for signal, then sends and says so', async () => {
    const createHazard = jest.fn()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(fakeHazard('sent'));
    const { result, announce } = await reportOffline(createHazard);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(result.current.queuedReportCount).toBe(1);
    expect(announce).toHaveBeenLastCalledWith('Your police report is waiting to send. We’ll try again shortly.');

    // Still no signal on the first retry.
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(result.current.queuedReportCount).toBe(1);

    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(createHazard).toHaveBeenCalledTimes(3);
    expect(createHazard).toHaveBeenLastCalledWith('police', 51.5, -0.1);
    expect(result.current.queuedReportCount).toBe(0);
    expect(result.current.hazards.map((hazard) => hazard.id)).toEqual(['sent']);
    expect(announce).toHaveBeenLastCalledWith('Police report sent.');
  });

  test('preserves a report through a server outage and timeout until it is accepted', async () => {
    const createHazard = jest.fn()
      .mockRejectedValueOnce(new ApiError(503, {}))
      .mockRejectedValueOnce(new ApiError(408, {}))
      .mockResolvedValueOnce(fakeHazard('recovered'));
    const { result, announce } = await reportOffline(createHazard);
    expect(result.current.queuedReportCount).toBe(1);
    expect(result.current.hazards).toEqual([]);
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(result.current.queuedReportCount).toBe(1);
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(result.current.queuedReportCount).toBe(0);
    expect(result.current.hazards.map((hazard) => hazard.id)).toEqual(['recovered']);
    expect(announce).toHaveBeenLastCalledWith('Police report sent.');
  });

  test('is dropped if the server turns it down', async () => {
    const createHazard = jest.fn()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockRejectedValueOnce(new ApiError(429, { error: 'rate_limited' }));
    const { result } = await reportOffline(createHazard);
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(result.current.queuedReportCount).toBe(0);
    expect(result.current.hazards).toEqual([]);
  });

  test('is dropped, with a word, after waiting too long', async () => {
    const createHazard = jest.fn(async () => { throw new TypeError('Network request failed'); });
    const { result, announce } = await reportOffline(createHazard);
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_MAX_AGE_MS + QUEUED_REPORT_RETRY_MS); });
    expect(result.current.queuedReportCount).toBe(0);
    expect(announce).toHaveBeenLastCalledWith('Couldn’t send your earlier police report before it expired.');
  });

  test('the map text counts the waiting reports', () => {
    expect(queuedReportsText(1)).toBe('Road report waiting to send.');
    expect(queuedReportsText(3)).toBe('3 road reports waiting to send.');
  });
});

describe('waiting reports are kept on the device', () => {
  const location = { current: { lat: 51.5, lon: -0.1 } };
  function renderFor(riderId: string | null, createHazard: jest.Mock) {
    const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [] })), createHazard } as Partial<RiderCommsClient>;
    return renderHook(({ id }: { id: string | null }) => useHazardReports(
      client as RiderCommsClient, true, location, jest.fn(), jest.fn(), id,
    ), { initialProps: { id: riderId } });
  }

  beforeEach(async () => { await AsyncStorage.clear(); });

  test('a report waiting when the app closed is sent after it reopens', async () => {
    await AsyncStorage.setItem(queuedReportsStorageKey('me'), JSON.stringify([
      { hazardType: 'accident', lat: 51.4, lon: -0.2, queuedAt: Date.now() },
    ]));
    const createHazard = jest.fn(async () => fakeHazard('sent', 'accident'));
    const { result } = await renderFor('me', createHazard);
    await waitFor(() => expect(result.current.queuedReportCount).toBe(1));
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(createHazard).toHaveBeenCalledWith('accident', 51.4, -0.2);
    expect(result.current.queuedReportCount).toBe(0);
    await waitFor(async () => expect(await AsyncStorage.getItem(queuedReportsStorageKey('me'))).toBeNull());
  });

  test('a report made with no signal is saved for this rider only', async () => {
    const createHazard = jest.fn(async () => { throw new TypeError('Network request failed'); });
    const view = await renderFor('me', createHazard);
    await waitFor(() => expect(AsyncStorage.getItem).toHaveBeenCalledWith(queuedReportsStorageKey('me')));
    await act(async () => { await view.result.current.openReportSheet(); });
    await act(async () => { await view.result.current.handleReport('police'); });
    await waitFor(async () => expect(parseQueuedReports(await riderPrivateCache.read(riderPrivateCache.lease('me'), queuedReportsStorageKey('me')))).toEqual([
      expect.objectContaining({ hazardType: 'police', lat: 51.5, lon: -0.1 }),
    ]));
    // Another rider signing in on this phone doesn't inherit it.
    riderPrivateCache.activate('someone-else');
    await view.rerender({ id: 'someone-else' });
    await waitFor(() => expect(view.result.current.queuedReportCount).toBe(0));
    await view.rerender({ id: null });
    expect(view.result.current.queuedReportCount).toBe(0);
  });

  test('saved reports that are malformed are ignored', () => {
    expect(parseQueuedReports(null)).toEqual([]);
    expect(parseQueuedReports('not json')).toEqual([]);
    expect(parseQueuedReports('{"a":1}')).toEqual([]);
    expect(parseQueuedReports(JSON.stringify([
      null,
      { hazardType: 'tank', lat: 1, lon: 1, queuedAt: 1 },
      { hazardType: 'police', lat: 91, lon: 1, queuedAt: 1 },
      { hazardType: 'police', lat: 1, lon: 181, queuedAt: 1 },
      { hazardType: 'police', lat: 1, lon: 1 },
      { hazardType: 'camera', lat: 1, lon: 2, queuedAt: 3, extra: true },
    ]))).toEqual([{ hazardType: 'camera', lat: 1, lon: 2, queuedAt: 3 }]);
  });

  test('a storage failure leaves reporting working', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('disk'));
    const createHazard = jest.fn(async () => fakeHazard('ok'));
    const { result } = await renderFor('me', createHazard);
    await act(async () => { await result.current.openReportSheet(); });
    await act(async () => { await result.current.handleReport('police'); });
    expect(createHazard).toHaveBeenCalled();
  });
});

test('iPhone reports a missing hazard GPS fix once, but preserves a shown Settings recovery without another message', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const issue = jest.fn();
  const beginActionIssue = jest.fn(() => issue);
  const requestCurrentLocation = jest.fn<Promise<null>, [(() => void)?]>().mockResolvedValueOnce(null)
    .mockImplementationOnce(async (onSettingsRecovery) => {
      onSettingsRecovery?.();
      Alert.alert('Location is blocked', 'Allow location', [{ text: 'Open settings' }]);
      return null;
    });
  const { result } = await renderHazards({ currentLocationRef: { current: null }, requestCurrentLocation, beginActionIssue });
  await act(async () => result.current.openReportSheet());
  expect(result.current.reportSheetOpen).toBe(false);
  expect(beginActionIssue).toHaveBeenCalledWith('hazard-report');
  expect(issue).toHaveBeenCalledWith({ tone: 'warning', message: expect.stringContaining('Allow location') });
  expect(Alert.alert).not.toHaveBeenCalled();

  issue.mockClear();
  await act(async () => result.current.openReportSheet());
  expect(result.current.reportSheetOpen).toBe(false);
  expect(issue).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenCalledWith('Location is blocked', 'Allow location', [{ text: 'Open settings' }]);
});

test('iPhone report and vote use separately owned failures; no queue or fake acknowledgement for permanent rejects', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const reportIssue = jest.fn(), voteIssue = jest.fn();
  const beginActionIssue = jest.fn((kind: string) => kind === 'hazard-report' ? reportIssue : voteIssue);
  const { result } = await renderHazards({
    beginActionIssue,
    client: {
      getNearbyHazards: jest.fn(async () => ({ hazards: [fakeHazard('h1')] })),
      createHazard: jest.fn(async () => { throw new ApiError(403, { error: 'email_verification_required' }); }),
      confirmHazard: jest.fn(async () => { throw new Error('network down'); }),
    },
  });
  await act(async () => result.current.openReportSheet());
  await act(async () => result.current.handleReport('camera'));
  expect(reportIssue).toHaveBeenCalledTimes(1);
  expect(reportIssue).toHaveBeenCalledWith({ tone: 'warning', message: expect.stringContaining('Settings → Account and login → Email') });
  expect(result.current.queuedReportCount).toBe(0);
  expect(result.current.reportNotice).toBeNull();
  await act(() => result.current.setSelectedHazardId('h1'));
  await act(async () => result.current.handleVote('h1', 'confirm'));
  expect(voteIssue).toHaveBeenCalledTimes(1);
  expect(voteIssue).toHaveBeenCalledWith({ tone: 'error', message: expect.stringContaining('Couldn’t update') });
  expect(result.current.selectedHazardId).toBeNull();
  expect(result.current.hazards[0]?.confirmations).toBe(0);
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('Android keeps its native hazard fallback even when an action issue sink is available', async () => {
  jest.replaceProperty(Platform, 'OS', 'android');
  const beginActionIssue = jest.fn();
  const { result } = await renderHazards({ currentLocationRef: { current: null }, requestCurrentLocation: jest.fn(async () => null), beginActionIssue });
  await act(async () => result.current.openReportSheet());
  expect(beginActionIssue).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('Location needed', expect.any(String));
});

test.each(['ios', 'android'] as const)('a rider without an authorised cache never gets a false queued confirmation on %s', async os => {
  jest.replaceProperty(Platform, 'OS', os);
  const issue = jest.fn();
  const beginActionIssue = jest.fn(() => issue);
  const createHazard = jest.fn().mockRejectedValue(new TypeError('offline'));
  const { result } = await renderHazards({ client: { createHazard }, beginActionIssue });
  await act(async () => { await result.current.openReportSheet(); });
  await act(async () => { await result.current.handleReport('police'); });
  expect(result.current.queuedReportCount).toBe(0);
  expect(await AsyncStorage.getItem(queuedReportsStorageKey('me'))).toBeNull();
  const message = 'Couldn’t save that road report offline. Try again when connected.';
  if (os === 'ios') expect(issue).toHaveBeenCalledWith({ tone: 'error', message });
  else expect(Alert.alert).toHaveBeenCalledWith('Couldn’t report hazard', message);
});

test.each(['ios', 'android'] as const)('an offline hazard whose encrypted disk write fails reports failure on %s', async os => {
  jest.replaceProperty(Platform, 'OS', os);
  const account = 'me', key = queuedReportsStorageKey(account);
  const lease = riderPrivateCache.lease(account);
  const original = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
  jest.mocked(AsyncStorage.setItem).mockImplementation((k, v, callback) =>
    k === key ? Promise.reject(new Error('disk unavailable')) : original(k, v, callback));
  const issue = jest.fn(), announce = jest.fn();
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [] })), createHazard: jest.fn().mockRejectedValue(new TypeError('offline')) };
  try {
    const view = await renderHook(() => useHazardReports(client as unknown as RiderCommsClient, true,
      { current: { lat: 51.5, lon: -0.1 } }, jest.fn(async () => ({ lat: 51.5, lon: -0.1 })), announce, account, () => issue));
    await act(async () => { await view.result.current.openReportSheet(); });
    await act(async () => { await view.result.current.handleReport('police'); });
    expect(view.result.current.queuedReportCount).toBe(0);
    expect(await riderPrivateCache.read(lease, key)).toBeNull();
    expect(announce).not.toHaveBeenCalledWith(expect.stringContaining('waiting to send'));
    const message = 'Couldn’t save that road report offline. Try again when connected.';
    if (os === 'ios') expect(issue).toHaveBeenCalledWith({ tone: 'error', message });
    else expect(Alert.alert).toHaveBeenCalledWith('Couldn’t report hazard', message);
  } finally { jest.mocked(AsyncStorage.setItem).mockImplementation(original); }
});

test('a server-accepted report whose encrypted queue removal fails keeps the durable record until a later retry', async () => {
  const account = 'me', lease = riderPrivateCache.lease(account), key = queuedReportsStorageKey(account);
  const pending = { hazardType: 'accident', lat: 51.5, lon: -0.1, queuedAt: Date.now() };
  await riderPrivateCache.write(lease, key, JSON.stringify([pending]));
  const client = { getNearbyHazards: jest.fn(async () => ({ hazards: [] })), createHazard: jest.fn(async () => fakeHazard('accepted', 'accident')) };
  const view = await renderHook(() => useHazardReports(client as unknown as RiderCommsClient, true,
    { current: { lat: 51.5, lon: -0.1 } }, jest.fn(), jest.fn(), account));
  await waitFor(() => expect(view.result.current.queuedReportCount).toBe(1));
  const original = jest.mocked(AsyncStorage.removeItem).getMockImplementation()!;
  jest.mocked(AsyncStorage.removeItem).mockImplementation((k, callback) =>
    k === key ? Promise.reject(new Error('disk unavailable')) : original(k, callback));
  try {
    await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
    expect(client.createHazard).toHaveBeenCalledTimes(1);
    expect(view.result.current.queuedReportCount).toBe(1);
    expect(await AsyncStorage.getItem(key)).toMatch(/^vault:1:/);
    expect(parseQueuedReports(await riderPrivateCache.read(lease, key))).toEqual([pending]);
  } finally { jest.mocked(AsyncStorage.removeItem).mockImplementation(original); }
  await act(async () => { await jest.advanceTimersByTimeAsync(QUEUED_REPORT_RETRY_MS); });
  expect(view.result.current.queuedReportCount).toBe(0);
  expect(await AsyncStorage.getItem(key)).toBeNull();
});
