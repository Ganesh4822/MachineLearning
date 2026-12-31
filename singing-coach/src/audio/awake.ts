/**
 * Keep the screen on while something runs. A long exercise takes about 20 seconds without a touch, and some
 * phones switch the screen off, and the microphone with it, after 15.
 */
export async function withScreenOn<T>(work: () => Promise<T>): Promise<T> {
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  try {
    return await work();
  } finally {
    void lock?.release();
  }
}
