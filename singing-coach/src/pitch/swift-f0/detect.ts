import type { InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { hzToMidi } from "../../music/notes.ts";
import type { PitchFrame } from "../../scoring/score.ts";

export const MODEL_SAMPLE_RATE = 16000;
const HOP = 256; // one reading every 16 ms
const SINGING_LOWEST_HZ = 60;
const SINGING_HIGHEST_HZ = 1200;

const TOO_QUIET = 0.004; // below this even the loud parts are just microphone hiss
const FAINT = 10 ** (-30 / 20); // 30 dB below the loud parts: hum and echoes, not singing

type TensorClass = new (type: "float32", data: Float32Array | number[], dims: number[]) => Tensor;

/** What the model makes of a piece of a recording, before deciding which parts of it are singing. One of each every 16 ms. */
export interface Readings {
  midi: Float32Array;
  /** How sure the model is, from 0 to 1. */
  sure: Float32Array;
  /** The loudest moment. */
  peak: Float32Array;
}

/** The level of the loud parts, rather than of the single loudest moment, which may be a bump of the phone. */
const loudParts = (peaks: Float32Array) => peaks.slice().sort()[Math.floor(peaks.length * 0.95)] ?? 0;

export async function readPitch(session: InferenceSession, Tensor: TensorClass, samples: Float32Array): Promise<Readings> {
  const count = Math.floor(samples.length / HOP);
  const peak = Float32Array.from({ length: count }, (_, i) => samples.subarray(i * HOP, (i + 1) * HOP).reduce((max, x) => Math.max(max, Math.abs(x)), 0));
  const loud = loudParts(peak);
  if (loud < TOO_QUIET) return { midi: new Float32Array(count), sure: new Float32Array(count), peak };

  const scale = 0.4 / loud; // the model expects a normal recording level
  const { pitch, confidence } = await session.run({
    audio: new Tensor("float32", samples.map((x) => Math.max(-1, Math.min(1, x * scale))), [1, samples.length]),
    fmin: new Tensor("float32", [SINGING_LOWEST_HZ], []),
    fmax: new Tensor("float32", [SINGING_HIGHEST_HZ], []),
  });
  return { midi: Float32Array.from({ length: count }, (_, i) => hzToMidi(Number(pitch!.data[i]))), sure: Float32Array.from({ length: count }, (_, i) => Number(confidence!.data[i])), peak };
}

/** The pitches that were sung, given the readings of a whole recording. Time 0 is the first sample. */
export function sungPitches({ midi, sure, peak }: Readings): PitchFrame[] {
  const loud = loudParts(peak);
  return Array.from(midi, (pitch, i) => ({ time: (i * HOP) / MODEL_SAMPLE_RATE, midi: loud >= TOO_QUIET && sure[i]! >= 0.5 && peak[i]! >= loud * FAINT ? pitch : null }));
}

/** Every pitch in a 16 kHz recording. */
export const detectPitch = async (session: InferenceSession, Tensor: TensorClass, samples: Float32Array) => sungPitches(await readPitch(session, Tensor, samples));
