let shared: AudioContext | undefined;

/** The app's one audio clock. Call it from a tap the first time: browsers keep audio off until then. */
export async function audio(): Promise<AudioContext> {
  shared ??= new AudioContext({ latencyHint: "interactive" });
  if (shared.state !== "running") await shared.resume();
  return shared;
}

/**
 * Wait until a moment on the audio clock, or stop early when cancelled. A phone call or another app can stop
 * the clock. It is started again here, so that nothing waits forever.
 */
export function until(ctx: AudioContext, time: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (signal.aborted) reject(signal.reason);
      else if (ctx.currentTime >= time) resolve();
      else {
        if (ctx.state !== "running") void ctx.resume();
        setTimeout(check, Math.min(50, (time - ctx.currentTime) * 1000 + 1));
      }
    };
    check();
  });
}
