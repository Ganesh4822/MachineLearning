import { median } from "../scoring/score.ts";

/*
 * Between the app playing a sound and the microphone hearing what was sung to it, some time goes by: in the phone, in
 * the headphones, and in the microphone. Bluetooth can take a third of a second. To compare singing with music, the app
 * has to know how long. So it plays chirps, with the headphones held to the microphone, and looks for them in the
 * recording. Their shape is easy to find, however faint they are.
 */
const [LOWEST, HIGHEST] = [900, 3000]; // Hz, which even the smallest speakers and Bluetooth headsets can carry
export const LENGTH = 0.05; // seconds
export const RATE = 8000; // samples a second, enough for finding them
export const LONGEST_DELAY = 0.8;

/** A tone that climbs quickly. Turned a quarter of a wave, it finds the chirps that the first one misses. */
export function chirp(rate: number, turned = false): Float32Array<ArrayBuffer> {
  return Float32Array.from({ length: Math.round(LENGTH * rate) }, (_, i) => {
    const time = i / rate;
    const waves = LOWEST * time + ((HIGHEST - LOWEST) * time ** 2) / LENGTH / 2;
    return Math.sin(2 * Math.PI * (waves + (turned ? 0.25 : 0))) * Math.sin((Math.PI * time) / LENGTH) ** 2;
  });
}

export interface Chirps {
  /** Seconds from playing to hearing. */
  delay: number;
  /** How loud they were in the recording, compared with full volume. */
  loud: number;
}

/** Look for chirps in a recording, given when each was played. Null if they can't be heard. */
export function findChirps(sound: Float32Array, played: number[], longest = LONGEST_DELAY): Chirps | null {
  const [shape, turned] = [chirp(RATE), chirp(RATE, true)];
  const size = shape.reduce((sum, x) => sum + x * x, 0);
  // How much there is of a chirp at every possible delay, for each of them.
  const traces = played.map((time) => {
    const start = Math.round(time * RATE);
    return Float32Array.from({ length: Math.round(longest * RATE) }, (_, lag) => {
      let [a, b] = [0, 0];
      for (let i = 0; i < shape.length; i++) {
        const x = sound[start + lag + i] ?? 0;
        a += x * shape[i]!;
        b += x * turned[i]!;
      }
      return Math.hypot(a, b) / size;
    });
  });
  const noise = traces.map((trace) => median([...trace]) + 1e-6);
  // A cough may be louder, but only the chirps come back after the same delay every time. So faint ones count together.
  const together = [...traces[0]!].map((_, lag) => traces.reduce((sum, trace, i) => sum + Math.min(20, trace[lag]! / noise[i]!), 0));
  const most = Math.max(...together);
  if (most < median(together) * 3) return null;
  const near = Math.round(0.01 * RATE); // Bluetooth isn't perfectly regular
  const from = Math.max(0, together.indexOf(most) - near);
  const heard = traces.flatMap((trace, i) => {
    const around = trace.subarray(from, from + near * 2 + 1);
    const loud = Math.max(...around);
    return loud > noise[i]! * 3.5 ? { lag: from + around.indexOf(loud), loud } : [];
  });
  if (heard.length < played.length * 0.6) return null;
  return { delay: median(heard.map((h) => h.lag)) / RATE, loud: median(heard.map((h) => h.loud)) };
}
