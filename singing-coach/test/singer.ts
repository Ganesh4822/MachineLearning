import type { Target } from "../src/music/exercises.ts";
import type { PitchFrame } from "../src/scoring/score.ts";

export interface Singer {
  /** Error on each note in cents, or null to leave the note out. */
  cents?: (number | null)[] | number;
  late?: number;
  /** 1.1 = 10% slower than the tune. */
  slower?: number;
  /** Stop for this many seconds before the third note. */
  pause?: number;
  semitones?: number;
  slide?: number; // seconds spent sliding up into each note from two semitones below
  vibrato?: number; // cents either side
  gaps?: number; // seconds of silence between notes
  drift?: number; // cents the pitch has moved by the end of each note
  wander?: number; // cents either side, in slow waves
}

/** Pitch readings from an imaginary singer whose mistakes we choose. */
export function sing(targets: Target[], { cents = 0, late = 0, slower = 1, pause = 0, semitones = 0, slide = 0.08, vibrato = 20, gaps = 0.03, drift = 0, wander = 0 }: Singer = {}): PitchFrame[] {
  const frames: PitchFrame[] = [];
  const end = targets.at(-1)!.end;
  for (let i = 0; ; i++) {
    const time = -0.3 + i * 0.016;
    if (time > end + 0.6) return frames;
    let t = (time - late) / slower;
    if (pause && t >= targets[2]!.start) t = Math.max(targets[2]!.start - 0.001, t - pause);
    const n = targets.findIndex((x) => t >= x.start && t < x.end - gaps);
    const error = n < 0 ? null : Array.isArray(cents) ? cents[n]! : cents;
    if (error === null) {
      frames.push({ time, midi: null });
      continue;
    }
    const into = (t - targets[n]!.start) * slower;
    const moved = drift * (into / (targets[n]!.end - targets[n]!.start) - 0.5) + wander * Math.sin(2 * Math.PI * 1.3 * time);
    const wobble = (error + moved + vibrato * Math.sin(2 * Math.PI * 5.5 * time)) / 100;
    frames.push({ time, midi: targets[n]!.midi + semitones + wobble - (into < slide ? 2 * (1 - into / slide) : 0) });
  }
}
