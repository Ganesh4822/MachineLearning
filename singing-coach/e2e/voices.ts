// Makes the singers' voices, in a thread of its own. It takes seconds for a whole song, and the main thread has to keep
// an eye on the browsers all the time.
import { writeFileSync } from "node:fs";
import { parentPort } from "node:worker_threads";
import { chirp } from "../src/audio/chirps.ts";
import type { PitchFrame } from "../src/scoring/score.ts";
import { voice } from "../test/voice.ts";

export const SAMPLE_RATE = 48000;

/** A sound file to make: silence, then singing, with a chirp at each of some moments. */
export interface Job {
  path: string;
  /** In seconds. */
  silence: number;
  frames: PitchFrame[];
  chirps: { at: number; loud: number }[];
}

function wav(samples: Float32Array): Buffer {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + samples.length * 2, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(SAMPLE_RATE, 24);
  file.writeUInt32LE(SAMPLE_RATE * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((x, i) => file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2));
  return file;
}

parentPort?.on("message", ({ path, silence, frames, chirps }: Job) => {
  const wait = Math.round(silence * SAMPLE_RATE);
  const sound = frames.length > 0 ? voice(frames, SAMPLE_RATE) : new Float32Array();
  const all = new Float32Array(wait + sound.length);
  all.set(sound, wait);
  for (const { at, loud } of chirps) chirp(SAMPLE_RATE).forEach((x, i) => (all[Math.round(at * SAMPLE_RATE) + i]! += x * loud));
  writeFileSync(path, wav(all));
  parentPort!.postMessage(path);
});
