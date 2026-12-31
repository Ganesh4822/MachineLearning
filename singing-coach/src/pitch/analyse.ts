import type { PitchFrame } from "../scoring/score.ts";
import { MODEL_SAMPLE_RATE } from "./swift-f0/detect.ts";

let worker: Worker | undefined;
let lastId = 0;
const waiting = new Map<number, { resolve(frames: PitchFrame[]): void; reject(error: Error): void }>();

/** Start loading the pitch model (about 4 MB) in the background, so the first result comes quickly. */
export function warmUp(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./analyse.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<{ id: number; frames?: PitchFrame[]; error?: string }>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.frames) job?.resolve(data.frames);
    else job?.reject(new Error(data.error));
  };
  worker.onerror = (event) => {
    for (const job of waiting.values()) job.reject(new Error(event.message || "The pitch checker couldn't start"));
    waiting.clear();
    worker = undefined; // try again next time
  };
  return worker;
}

/** Careful pitch readings for a whole recording. Time 0 is the first sample. */
export async function analyse(samples: Float32Array<ArrayBuffer>, sampleRate: number): Promise<PitchFrame[]> {
  const resampler = new OfflineAudioContext(1, Math.ceil((samples.length * MODEL_SAMPLE_RATE) / sampleRate), MODEL_SAMPLE_RATE);
  const buffer = resampler.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = new AudioBufferSourceNode(resampler, { buffer });
  source.connect(resampler.destination);
  source.start();
  const resampled = (await resampler.startRendering()).getChannelData(0);

  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    warmUp().postMessage({ id, samples: resampled });
  });
}
