export class StartupDeadlineError extends Error {}

export const STARTUP_STORAGE_DEADLINE_MS = 4_000;
// Match React Navigation’s existing native default on iOS.
export const IOS_LAUNCH_URL_DEADLINE_MS = 150;
export const ANDROID_LAUNCH_URL_DEADLINE_MS = 2_000;

/** Make a native bridge stall recoverable without accepting its late result. */
export async function withNativeDeadline<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new StartupDeadlineError('Native operation did not respond.')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
