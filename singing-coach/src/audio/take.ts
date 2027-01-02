import { shapesOf, type Shape } from "../coaching/shape.ts";
import type { Target } from "../music/exercises.ts";
import { analyse, resample } from "../pitch/analyse.ts";
import { scoreTake, type PitchFrame, type TakeResult } from "../scoring/score.ts";
import { until } from "./context.ts";
import { playNotes, type GuideNote } from "./guide.ts";
import { Microphone, askForMicrophone, loadRecorder } from "./microphone.ts";

/** One go at an exercise. Times in `frames` are seconds from the start of the tune. */
export interface Take {
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
  /** How long before the tune the recording starts, in seconds. */
  before: number;
  frames: PitchFrame[];
  result: TakeResult;
  shapes: (Shape | null)[];
}

/** What is happening. `start` is the moment on the audio clock when the singer hears the tune begin. */
export interface TakeProgress {
  listening(start: number): void;
  /** `lag` is how long the microphone takes to pass on what it hears, and `beat` the time between counts, in seconds. */
  ready(start: number, mic: Microphone, lag: number, beat: number): void;
  singing(): void;
  checking(): void;
}

const LONG = 30; // seconds
const LIGHTER = 24000; // samples a second, still plenty for a voice

/** A take to save. Long ones are made half the size, because a whole song would take up a lot of a phone's space. */
export async function lighter(take: Take): Promise<Take> {
  if (take.samples.length < LONG * take.sampleRate || take.sampleRate <= LIGHTER) return take;
  return { ...take, samples: await resample(take.samples, take.sampleRate, LIGHTER), sampleRate: LIGHTER };
}

export const COUNT_IN_BEATS = 3;
export const BEFORE = 0.15;
export const AFTER = 0.6; // for people who come in late

/** Three short notes on the first pitch: they give the speed and the note to start on. */
export const countIn = (midi: number, beat: number): GuideNote[] =>
  Array.from({ length: COUNT_IN_BEATS }, (_, i) => ({ midi, start: i * beat, end: i * beat + 0.25 }));

/** The delay between the app playing a sound and the speaker making it, so the picture matches what is heard. */
export const speakerDelay = (ctx: AudioContext) => ctx.outputLatency || 0;

/**
 * Play the tune, count in, record, and judge. The tune and the singing never overlap, so the microphone
 * can't mistake the app's own notes for the singer.
 */
export async function recordTake(ctx: AudioContext, targets: Target[], options: { beat: number; hearFirst: boolean; signal: AbortSignal }, progress: TakeProgress): Promise<Take> {
  const { beat, signal } = options;
  const length = targets.at(-1)!.end;
  void loadRecorder(ctx);
  await askForMicrophone();
  signal.throwIfAborted();

  if (options.hearFirst) {
    const start = ctx.currentTime + 0.15;
    const stop = playNotes(ctx, targets, start);
    progress.listening(start + speakerDelay(ctx));
    await until(ctx, start + length + 0.2, signal).finally(stop);
  }

  // Opened only now: iPhones play sound badly while the microphone is on.
  const mic = await Microphone.open(ctx);
  let samples: Float32Array<ArrayBuffer>;
  try {
    signal.throwIfAborted();
    const first = ctx.currentTime + 0.15;
    const stop = playNotes(ctx, countIn(targets[0]!.midi, beat), first, 0.35);
    const start = first + COUNT_IN_BEATS * beat + speakerDelay(ctx);
    progress.ready(start, mic, 0, beat);
    await until(ctx, start, signal).finally(stop);
    progress.singing();
    await until(ctx, start + length + AFTER, signal);
    samples = mic.recording(start - BEFORE, start + length + AFTER);
  } finally {
    mic.close();
  }

  progress.checking();
  const frames = (await analyse(samples, ctx.sampleRate)).map((f) => ({ ...f, time: f.time - BEFORE }));
  signal.throwIfAborted();
  const result = scoreTake(frames, targets);
  return { samples, sampleRate: ctx.sampleRate, before: BEFORE, frames, result, shapes: shapesOf(frames, result) };
}
