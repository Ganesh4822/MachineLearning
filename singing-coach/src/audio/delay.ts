import { resample } from "../pitch/analyse.ts";
import { chirp, findChirps, LENGTH, LONGEST_DELAY, RATE, type Chirps } from "./chirps.ts";
import { until } from "./context.ts";
import { Microphone } from "./microphone.ts";

/** Play chirps at these moments on the audio clock. Returns a function that stops them. */
export function playChirps(ctx: AudioContext, times: number[], volume: number): () => void {
  const samples = chirp(ctx.sampleRate);
  const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
  buffer.copyToChannel(samples, 0);
  const out = new GainNode(ctx, { gain: volume });
  out.connect(ctx.destination);
  for (const time of times) {
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(out);
    source.start(time);
  }
  return () => out.disconnect();
}

/** Look for chirps that were played at these moments on the audio clock. */
export async function listenForChirps(ctx: AudioContext, mic: Microphone, played: number[], longest = LONGEST_DELAY): Promise<Chirps | null> {
  const sound = mic.recording(played[0]!, played.at(-1)! + longest + LENGTH);
  return findChirps(await resample(sound, ctx.sampleRate, RATE), played.map((time) => time - played[0]!), longest);
}

const VOLUME = 0.5;
export const CHIRPS = 6;

/** Play chirps and measure how long they take to come back. Null if the microphone can't hear them. `onChirp` also gets its name. */
export async function measureDelay(ctx: AudioContext, signal: AbortSignal, onChirp: (count: number, microphone: string) => void): Promise<number | null> {
  const mic = await Microphone.open(ctx, { withMusic: true });
  try {
    signal.throwIfAborted();
    const times = Array.from({ length: CHIRPS }, (_, i) => ctx.currentTime + 0.5 + i);
    const stop = playChirps(ctx, times, VOLUME);
    const listening = async () => {
      for (const [i, time] of times.entries()) {
        await until(ctx, time, signal);
        onChirp(i + 1, mic.name);
      }
      await until(ctx, times.at(-1)! + LONGEST_DELAY + LENGTH + 0.15, signal);
    };
    await listening().finally(stop);
    return (await listenForChirps(ctx, mic, times))?.delay ?? null;
  } finally {
    mic.close();
  }
}
