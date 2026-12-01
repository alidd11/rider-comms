/**
 * How long live social updates wait before retrying: 1–2 s after a first
 * failure, then longer each time, up to 30 s. A long dead zone doesn't drain
 * the battery, and riders coming back into signal don't all retry at the
 * same moment. The web app uses the same rule (docs/app/07-chat.js).
 */
export function socialRetryDelayMs(failures: number, random: () => number = Math.random): number {
  const ceiling = Math.min(2_000 * 2 ** Math.min(Math.max(0, Math.floor(failures)), 4), 30_000);
  return Math.round(ceiling / 2 + random() * (ceiling / 2));
}
