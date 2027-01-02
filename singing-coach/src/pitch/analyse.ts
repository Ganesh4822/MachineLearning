import { FRAME, type PitchFrame } from "../scoring/score.ts";
import { MODEL_SAMPLE_RATE, sungPitches, type Readings } from "./swift-f0/detect.ts";

let worker: Worker | undefined;
let lastId = 0;
const waiting = new Map<number, { resolve(readings: Readings): void; reject(error: Error): void }>();

/** Start loading the pitch model (about 4 MB) in the background, so the first result comes quickly. */
export function warmUp(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./analyse.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<{ id: number; readings?: Readings; error?: string }>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.readings) job?.resolve(data.readings);
    else job?.reject(new Error(data.error));
  };
  worker.onerror = (event) => {
    for (const job of waiting.values()) job.reject(new Error(event.message || "The pitch checker couldn't start"));
    waiting.clear();
    worker = undefined; // try again next time
  };
  return worker;
}

/** The same sound with another number of samples a second. */
export async function resample(samples: Float32Array<ArrayBuffer>, from: number, to: number): Promise<Float32Array<ArrayBuffer>> {
  const resampler = new OfflineAudioContext(1, Math.max(1, Math.ceil((samples.length * to) / from)), to);
  const buffer = resampler.createBuffer(1, Math.max(1, samples.length), from);
  buffer.copyToChannel(samples, 0);
  const source = new AudioBufferSourceNode(resampler, { buffer });
  source.connect(resampler.destination);
  source.start();
  return (await resampler.startRendering()).getChannelData(0);
}

async function read(samples: Float32Array<ArrayBuffer>, sampleRate: number): Promise<Readings> {
  const resampled = await resample(samples, sampleRate, MODEL_SAMPLE_RATE);
  const id = ++lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    warmUp().postMessage({ id, samples: resampled }, [resampled.buffer]);
  });
}

// A whole song at once would need more memory than many phones have, so long recordings are read in pieces.
// Each one comes with a little of the sound around it, so that the seams can't be heard. Both are whole numbers of readings.
const PIECE = 640 * FRAME; // about ten seconds
const AROUND = 32 * FRAME;

/**
 * Careful pitch readings for a recording, which may still be going on. `sound` gives any part of it, in seconds from
 * its start. Starting early on a song means that there's hardly a wait at the end.
 */
export class Analysis {
  private readonly pieces: Promise<Readings>[] = [];
  private done = 0;
  private readonly sound: (from: number, to: number) => Float32Array<ArrayBuffer>;
  private readonly sampleRate: number;

  constructor(sampleRate: number, sound: (from: number, to: number) => Float32Array<ArrayBuffer>) {
    this.sampleRate = sampleRate;
    this.sound = sound;
  }

  private readPiece(to: number) {
    const from = this.done;
    const before = Math.min(from, AROUND);
    const keep = <T extends Float32Array>(all: T) => all.slice(Math.round(before / FRAME), Math.round((to - from + before) / FRAME));
    const piece = read(this.sound(from - before, to + AROUND), this.sampleRate).then(({ midi, sure, peak }) => ({ midi: keep(midi), sure: keep(sure), peak: keep(peak) }));
    piece.catch(() => {}); // reported at the end
    this.pieces.push(piece);
    this.done = to;
  }

  /** So much has been recorded by now. */
  upTo(seconds: number) {
    while (this.done + PIECE + AROUND <= seconds) this.readPiece(this.done + PIECE);
  }

  /** All the readings, now that the recording has ended. Time 0 is its first sample. */
  async finish(seconds: number): Promise<PitchFrame[]> {
    while (seconds - this.done > PIECE * 1.5) this.readPiece(this.done + PIECE);
    this.readPiece(seconds);
    const pieces = await Promise.all(this.pieces);
    const join = (of: keyof Readings) => {
      const all = new Float32Array(pieces.reduce((sum, p) => sum + p[of].length, 0));
      pieces.reduce((at, p) => (all.set(p[of], at), at + p[of].length), 0);
      return all;
    };
    return sungPitches({ midi: join("midi"), sure: join("sure"), peak: join("peak") });
  }
}

/** Careful pitch readings for a finished recording. Time 0 is the first sample. */
export const analyse = (samples: Float32Array<ArrayBuffer>, sampleRate: number): Promise<PitchFrame[]> =>
  new Analysis(sampleRate, (from, to) => samples.slice(Math.round(from * sampleRate), Math.round(to * sampleRate))).finish(samples.length / sampleRate);
