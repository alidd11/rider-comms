import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkExpoPushReceipts, EXPO_RECEIPTS_URL } from '../src/expoPush.ts';

const makeId = (end: number) => `c3162a86-1cc9-4217-88b9-${String(end).padStart(12, '0')}`;

test('distinguishes handoff, missing, classified and unrecognised results without exposing identifiers or provider text', async () => {
  const ids = [1, 2, 3, 4, 5, 6].map(makeId);
  let calls = 0;
  const summary = await checkExpoPushReceipts([...ids, ids[0]], async (url, request) => {
    calls += 1;
    assert.equal(url, EXPO_RECEIPTS_URL);
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    assert.deepEqual(JSON.parse(String(request.body)), { ids });
    return { status: 200, text: async () => JSON.stringify({ data: {
      [ids[0]]: { status: 'ok' },
      [ids[1]]: { status: 'error', details: { error: 'InvalidCredentials' }, message: 'Private provider detail' },
      [ids[2]]: { status: 'error', details: { error: 'Unrecognised provider detail' } },
      [ids[3]]: { status: 'error', details: { error: 'InvalidCredentials' } },
      [ids[5]]: null,
      [makeId(7)]: { status: 'ok' },
    } }) };
  }, 'test-only');
  assert.equal(calls, 1);
  assert.deepEqual(summary, { checked: 6, handedOff: 1, pending: 1, failures: { InvalidCredentials: 2, Other: 2 } });
  assert.doesNotMatch(JSON.stringify(summary), /Private|c3162a86|test-only/);
});

test('rejects empty, oversized and invalid lists without contacting the provider', async () => {
  for (const ids of [[], ['not a receipt'], Array.from({ length: 101 }, (_, i) => makeId(i))]) {
    await assert.rejects(checkExpoPushReceipts(ids, async () => assert.fail('Unexpected request')), /valid Expo receipt IDs/);
  }
});

test('treats missing or malformed response data as a lookup failure, not a device error', async () => {
  for (const body of ['{}', 'null', '{"data":[]}', '{"data":"unexpected"}']) {
    await assert.rejects(checkExpoPushReceipts([makeId(1)], async (_, request) => {
      assert.equal(request.headers.Authorization, undefined);
      return { status: 200, text: async () => body };
    }), /unrecognised receipt response/);
  }
  await assert.rejects(checkExpoPushReceipts([makeId(1)], async () => ({
    status: 429, text: async () => assert.fail('Provider error bodies must not be read'),
  })), /did not accept the receipt lookup/);
});
