import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCalendarDay, parseCalendarDay } from '../src/calendarDay.ts';

test('calendar days use exact UTC date ordinals including before and at the epoch', () => {
  assert.equal(parseCalendarDay('1969-12-31'), -1);
  assert.equal(parseCalendarDay('1970-01-01'), 0);
  assert.equal(parseCalendarDay('1970-01-02'), 1);
  assert.equal(isCalendarDay('1970-01-01'), true);
  assert.equal(parseCalendarDay('2024-03-01')! - parseCalendarDay('2024-02-29')!, 1);
  assert.equal(isCalendarDay('2000-02-29'), true);
  assert.equal(isCalendarDay('0000-01-01'), true);
  assert.equal(isCalendarDay('9999-12-31'), true);
});
test('calendar day rejects malformed, out-of-range and impossible dates without normalization', () => {
  for (const value of ['2025-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '2026-00-01',
    '2026-01-00', '2026-1-01', '2026-01-1', '2026-01-01T00:00:00Z', '2026-01-01\n',
    ' 2026-01-01', '10000-01-01', '', 0, null, undefined, {}, new Date('2026-01-01')]) {
    assert.equal(parseCalendarDay(value), null, String(value));
    assert.equal(isCalendarDay(value), false, String(value));
  }
});
