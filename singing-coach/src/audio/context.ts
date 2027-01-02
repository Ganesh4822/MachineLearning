let shared: AudioContext | undefined;

/** The app's one audio clock. Call it from a tap the first time: browsers keep audio off until then. */
export async function audio(): Promise<AudioContext> {
  shared ??= new AudioContext({ latencyHint: "interactive" });
  if (shared.state !== "running") await shared.resume();
  return shared;
}

const AHEAD = 1.5; // seconds, enough to keep playing while the phone is busy with something else

/**
 * Prepare sounds in order, each one shortly before it's due. A whole song at once would be too much for a phone.
 * Returns a function that stops it.
 */
export function inTurn<T>(ctx: BaseAudioContext, sounds: T[], due: (sound: T) => number, prepare: (sound: T) => void): () => void {
  const queue = [...sounds].sort((a, b) => due(a) - due(b));
  let next = 0;
  const upTo = (time: number) => {
    while (next < queue.length && due(queue[next]!) < time) prepare(queue[next++]!);
  };
  if (!(ctx instanceof AudioContext)) {
    upTo(Infinity); // not played live
    return () => {};
  }
  upTo(ctx.currentTime + AHEAD);
  const timer = setInterval(() => (next < queue.length ? upTo(ctx.currentTime + AHEAD) : clearInterval(timer)), 300);
  return () => clearInterval(timer);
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
