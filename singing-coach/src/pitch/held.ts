import { median, type PitchFrame } from "../scoring/score.ts";

const HOLD = 25; // readings: 0.4 seconds

/** The lowest and highest notes that were held steady, as MIDI numbers. Slides and squeaks don't count. */
export function heldNotes(frames: PitchFrame[]): { low: number; high: number } | null {
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i + HOLD <= frames.length; i++) {
    const sung = frames.slice(i, i + HOLD).flatMap((f) => (f.midi === null ? [] : [f.midi]));
    if (sung.length < HOLD * 0.9) continue;
    const middle = median(sung);
    // Steady means nearly every reading is close to the middle. This leaves room for vibrato.
    if (sung.filter((m) => Math.abs(m - middle) <= 0.7).length < sung.length * 0.9) continue;
    low = Math.min(low, middle);
    high = Math.max(high, middle);
  }
  return low <= high ? { low: Math.round(low), high: Math.round(high) } : null;
}
