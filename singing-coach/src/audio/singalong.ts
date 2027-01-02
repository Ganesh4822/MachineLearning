import { shapesOf } from "../coaching/shape.ts";
import { SLOW_SONG, targetsFor, type Chosen } from "../music/exercises.ts";
import { Analysis } from "../pitch/analyse.ts";
import { scoreAlong } from "../scoring/along.ts";
import { median } from "../scoring/score.ts";
import { countingBeat, LEAD, type Song } from "../songs/song.ts";
import { playBand } from "./band.ts";
import { LONGEST_DELAY } from "./chirps.ts";
import { until } from "./context.ts";
import { listenForChirps, playChirps } from "./delay.ts";
import { playNotes, playSamples } from "./guide.ts";
import { Microphone, askForMicrophone, loadRecorder } from "./microphone.ts";
import { AFTER, BEFORE, COUNT_IN_BEATS, countIn, speakerDelay, type Take, type TakeProgress } from "./take.ts";

const MICROPHONE_DELAY = 0.03; // seconds; a guess, for drawing and for when the real delay isn't known
const TICKS = 0.2; // how loud the chirps in the count-in are
const LEAKING = 0.002; // the share of a sound that the microphone picks up if it isn't coming from headphones

/** The part of the delay that comes before the singer hears anything. */
export const untilHeard = (delay: number) => Math.max(0, delay - MICROPHONE_DELAY);

/** The microphone hears the music, so it can't tell it apart from the singer. */
export class Overheard extends Error {}
let accepted = false; // the singer knows, and wants to sing anyway, so there's no need to say it at every song

/** One stretch of a song: where it is, and how fast. Times are in the song's own seconds, as written. */
function stretch(song: Song, { line, slow, startingNote }: Chosen) {
  const { from, to } = line === undefined ? { from: 0, to: song.times.length } : song.lines[line]!;
  const begins = song.times[from]!.start;
  const slower = slow ? SLOW_SONG : 1;
  const beat = countingBeat(song, begins, slower);
  // The band goes up or down by half an octave at most, so that basses stay basses. The tune may be octaves away from it.
  const shift = ((((startingNote - song.written + 6) % 12) + 12) % 12) - 6;
  return { begins, ends: song.times[to - 1]!.end + beat / slower, slower, beat, shift, lines: line === undefined ? song.lines : [{ from: 0, to: to - from }] };
}

/** Play a stretch of a song with its tune, or with a take instead of it. `at` is when the first note is heard. */
export function playSong(ctx: AudioContext, song: Song, setup: Chosen, at: number, take?: Take): () => void {
  const { begins, ends, slower, shift } = stretch(song, setup);
  const band = playBand(ctx, song.band, { at, from: begins, to: ends, shift, slower, volume: 0.6 });
  const tune = take ? playSamples(ctx, take.samples, take.sampleRate, at - take.before) : playNotes(ctx, targetsFor(song, setup.startingNote, setup.slow, setup.line), at);
  return () => {
    band();
    tune();
  };
}

/** One line of a take of the whole song. Undefined if the take ended before the line did. */
export function lineOfTake(song: Song, take: Take, { line, slow }: Chosen): Take | undefined {
  const { from, to } = song.lines[line!]!;
  const notes = take.result.notes.slice(from, to);
  if (notes.length < to - from) return undefined;
  const { begins, slower } = stretch(song, { exercise: song.id, startingNote: song.written, slow, line });
  const start = begins * slower;
  const end = notes.at(-1)!.target.end;
  const moved = (span: { start: number; end: number }) => ({ start: span.start - start, end: span.end - start });
  const sung = notes.map((n) => ({ ...n, target: { ...n.target, ...moved(n.target) }, sung: n.sung && moved(n.sung) }));
  const late = sung.flatMap((n) => (n.sung ? [n.sung.start - n.target.start] : []));
  return {
    ...take,
    samples: take.samples.slice(Math.round(start * take.sampleRate), Math.round((end + take.before + AFTER) * take.sampleRate)),
    frames: take.frames.filter((f) => f.time > start - 0.3 && f.time < end + 0.3).map((f) => ({ ...f, time: f.time - start })),
    result: { ...take.result, notes: sung, ...(take.result.late !== undefined && late.length > 0 && { late: median(late) }) },
    shapes: take.shapes.slice(from, to),
  };
}

export interface Along {
  /** Seconds from playing a sound to having its echo from the singer, if that has been measured. */
  delay: number | null;
  /** Play the tune too, for singers who don't know it yet. */
  withTune: boolean;
  /** Carry on even if the microphone hears the music. */
  anyway: boolean;
  /** Settles when the singer wants to stop here and see how it went. */
  enough: Promise<void>;
  signal: AbortSignal;
}

/** Play the band, count in, record, and judge. Null if it was stopped before there was anything to judge. */
export async function singAlong(ctx: AudioContext, song: Song, setup: Chosen, { delay: measured, withTune, anyway, enough, signal }: Along, progress: TakeProgress): Promise<Take | null> {
  const targets = targetsFor(song, setup.startingNote, setup.slow, setup.line);
  const { begins, ends, slower, beat, shift, lines } = stretch(song, setup);
  void loadRecorder(ctx);
  await askForMicrophone();
  signal.throwIfAborted();
  const mic = await Microphone.open(ctx, { withMusic: true });
  const stops: (() => void)[] = [];
  try {
    signal.throwIfAborted();
    const start = ctx.currentTime + 0.2 + LEAD * beat; // when the first note is due
    const delay = measured ?? speakerDelay(ctx) + MICROPHONE_DELAY;
    const ticks = Array.from({ length: COUNT_IN_BEATS }, (_, i) => start - (COUNT_IN_BEATS - i) * beat);
    stops.push(
      playBand(ctx, song.band, { at: start - LEAD * beat, from: begins - (LEAD * beat) / slower, to: ends, shift, slower }),
      playNotes(ctx, countIn(targets[0]!.midi, beat), ticks[0]!, 0.35),
      playChirps(ctx, ticks, TICKS),
    );
    if (withTune) stops.push(playNotes(ctx, targets, start, 0.3));
    const heard = start + untilHeard(delay);
    progress.ready(heard, mic, MICROPHONE_DELAY, beat);

    // The count-in has the same chirps that measure the delay. With headphones on, the microphone won't hear them.
    const longest = Math.max(LONGEST_DELAY / 2, delay + 0.05);
    await until(ctx, ticks.at(-1)! + longest + 0.15, signal);
    accepted ||= anyway;
    const chirps = accepted ? null : await listenForChirps(ctx, mic, ticks, longest);
    if (chirps && chirps.loud > TICKS * LEAKING) throw new Overheard();
    await until(ctx, heard, signal);
    progress.singing();

    // What was sung to the first note is in the recording from here on. Most of it is checked while the song goes on.
    const zero = start + delay - BEFORE;
    const check = new Analysis(ctx.sampleRate, (from, to) => mic.recording(zero + from, zero + to));
    let end = start + delay + targets.at(-1)!.end + AFTER;
    void enough.then(() => (end = Math.min(end, ctx.currentTime)));
    while (ctx.currentTime < end) {
      await Promise.race([until(ctx, Math.min(end, ctx.currentTime + 1), signal), enough]);
      check.upTo(ctx.currentTime - zero - 0.2);
    }
    signal.throwIfAborted();
    const samples = mic.recording(zero, end);
    const sung = targets.filter((t) => start + delay + t.end < end);
    if (sung.length < Math.min(3, targets.length)) return null;

    for (const stop of stops.splice(0)) stop();
    mic.close();
    progress.checking();
    const readings = (await check.finish(end - zero)).map((f) => ({ ...f, time: f.time - BEFORE }));
    signal.throwIfAborted();
    const { result, frames } = scoreAlong(readings, sung, lines.filter((l) => l.from < sung.length).map((l) => ({ from: l.from, to: Math.min(l.to, sung.length) })));
    if (measured === null) delete result.late; // it could just as well be the headphones
    return { samples, sampleRate: ctx.sampleRate, before: BEFORE, frames, result, shapes: shapesOf(frames, result) };
  } finally {
    for (const stop of stops) stop();
    mic.close();
  }
}
