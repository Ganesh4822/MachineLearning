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

/** Every pitch in a 16 kHz recording. Time 0 is the first sample. */
export async function detectPitch(session: InferenceSession, Tensor: TensorClass, samples: Float32Array): Promise<PitchFrame[]> {
  const count = Math.floor(samples.length / HOP);
  const peaks = Array.from({ length: count }, (_, i) => samples.subarray(i * HOP, (i + 1) * HOP).reduce((max, x) => Math.max(max, Math.abs(x)), 0));
  // Compare against the loud parts rather than the single loudest moment, which may be a bump of the phone.
  const loud = [...peaks].sort((a, b) => a - b)[Math.floor(count * 0.95)] ?? 0;
  if (loud < TOO_QUIET) return peaks.map((_, i) => ({ time: (i * HOP) / MODEL_SAMPLE_RATE, midi: null }));

  const scale = 0.4 / loud; // the model expects a normal recording level
  const { pitch, confidence } = await session.run({
    audio: new Tensor("float32", samples.map((x) => Math.max(-1, Math.min(1, x * scale))), [1, samples.length]),
    fmin: new Tensor("float32", [SINGING_LOWEST_HZ], []),
    fmax: new Tensor("float32", [SINGING_HIGHEST_HZ], []),
  });
  const hz = pitch!.data as Float64Array;
  const sure = confidence!.data as Float32Array;
  return peaks.map((peak, i) => ({
    time: (i * HOP) / MODEL_SAMPLE_RATE,
    midi: sure[i]! >= 0.5 && peak >= loud * FAINT ? hzToMidi(hz[i]!) : null,
  }));
}
