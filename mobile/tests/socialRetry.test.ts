import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { socialRetryDelayMs } from '../src/friends/socialRetry.ts';

describe('socialRetryDelayMs', () => {
  it('waits 1–2 s after a first failure, doubling up to a 30 s ceiling', () => {
    const top = () => 1;
    assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map((n) => socialRetryDelayMs(n, top)), [2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    assert.equal(socialRetryDelayMs(0, () => 0), 1_000);
    assert.equal(socialRetryDelayMs(4, () => 0), 15_000);
  });

  it('spreads retries so riders back in signal don’t all retry at once', () => {
    assert.equal(socialRetryDelayMs(2, () => 0.5), 6_000);
  });

  it('treats a negative or fractional count as the first failure', () => {
    assert.equal(socialRetryDelayMs(-3, () => 1), 2_000);
    assert.equal(socialRetryDelayMs(0.7, () => 1), 2_000);
  });
});
