/**
 * Keep the screen on while something runs. A long exercise takes about 20 seconds without a touch, and some
 * phones switch the screen off, and the microphone with it, after 15. `onRefused` is called if the browser won't do it,
 * which is so for pages shown inside some other sites.
 */
export async function withScreenOn<T>(work: () => Promise<T>, onRefused: () => void): Promise<T> {
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  if (!lock) onRefused();
  try {
    return await work();
  } finally {
    void lock?.release();
  }
}
