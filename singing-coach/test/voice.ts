import { midiToHz } from "../src/music/notes.ts";
import type { PitchFrame } from "../src/scoring/score.ts";

const VOWEL = [[700, 130, 1], [1220, 160, 0.6], [2600, 250, 0.25]] as const; // an "ah"

/** Turn pitch readings into the sound of a voice-like "ah", with a little breath noise. */
export function voice(frames: PitchFrame[], sampleRate: number, { volume = 0.2, noise = 0.004 } = {}): Float32Array<ArrayBuffer> {
  const first = frames[0]!.time;
  const step = frames[1]!.time - first;
  const out = new Float32Array(Math.round(frames.length * step * sampleRate));
  let phase = 0;
  let loudness = 0;
  let hz = 200;
  let seed = 7;
  for (let i = 0; i < out.length; i++) {
    const at = i / sampleRate / step;
    const a = frames[Math.floor(at)]!.midi;
    const b = frames[Math.min(frames.length - 1, Math.floor(at) + 1)]!.midi;
    if (a !== null) hz = midiToHz(b === null || Math.abs(a - b) > 1 ? a : a + (b - a) * (at % 1));
    loudness += ((a === null ? 0 : 1) - loudness) / (0.012 * sampleRate); // no clicks at the edges
    phase = (phase + hz / sampleRate) % 1;
    let x = 0;
    for (let h = 1; h * hz < Math.min(5000, sampleRate / 2); h++) {
      const formants = VOWEL.reduce((sum, [centre, width, gain]) => sum + gain * Math.exp(-0.5 * ((h * hz - centre) / width) ** 2), 0.04);
      x += (formants / h ** 0.5) * Math.sin(2 * Math.PI * h * phase);
    }
    seed = (seed * 1103515245 + 12345) % 2147483648;
    out[i] = x * loudness * volume + (seed / 1073741824 - 1) * noise;
  }
  return out;
}
