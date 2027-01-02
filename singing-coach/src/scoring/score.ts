import type { Target } from "../music/exercises.ts";

/** One pitch reading. `midi` is null when there is no clear pitch: silence, a breath, a consonant. */
export interface PitchFrame {
  time: number;
  midi: number | null;
}

export type Verdict = "in-tune" | "slightly-off" | "off" | "missed";

export interface NoteResult {
  target: Target;
  verdict: Verdict;
  /** How far the held part of the note was from the target. 100 = a semitone, negative = flat. Null if missed. */
  cents: number | null;
  /** When it was really sung, in seconds from the start of the tune. Null if missed. */
  sung: { start: number; end: number } | null;
}

export interface TakeResult {
  notes: NoteResult[];
  /** Whole octaves the singer was away from the written notes. Singing an octave lower is not a mistake. */
  octaves: number;
  /** How far behind the music, in seconds, or ahead of it if negative. Only for songs, which are sung along with a band. */
  late?: number;
}

export const IN_TUNE_CENTS = 25;
export const SLIGHTLY_OFF_CENTS = 50; // beyond this the note is nearer to a different piano key

const QUICK = 0.35; // seconds
/** The voice barely lands on a quick note before it has to leave again, so those get twice the room. */
export const room = ({ start, end }: Target) => (end - start < QUICK ? 2 : 1);

function judge(cents: number, target: Target): Verdict {
  const off = Math.abs(cents) / room(target);
  return off <= IN_TUNE_CENTS ? "in-tune" : off <= SLIGHTLY_OFF_CENTS ? "slightly-off" : "off";
}

/** What became of one note: how it was held, compared with what was asked for in the octave it was sung in. */
export function resultOf(target: Target, readings: PitchFrame[], pitch: number | null, octaves: number): NoteResult {
  if (pitch === null) return { target, verdict: "missed", cents: null, sung: null };
  const cents = Math.round((pitch - target.midi - octaves * 12) * 100);
  return { target, cents, verdict: judge(cents, target), sung: { start: readings[0]!.time, end: readings.at(-1)!.time } };
}

/** Seconds between pitch readings, for turning a count of readings into a length of time. */
export const FRAME = 0.016;
/** Readings in one wave of ordinary vibrato. Averaging over this many evens it out. */
export const ONE_WAVE = 12;
export const SHORTEST_NOTE = 0.13;

/*
 * Lining the singing up with the tune.
 *
 * People come in late, pause for breath, slow down and miss notes, so we can't just look at what was sung
 * while each note was on screen. Instead we choose the moment each note begins so that the pitches fit the
 * tune as well as possible and each note lasts about as long as it should. Because only the lengths count,
 * a late start or a pause is paid for once and doesn't spoil the notes after it.
 */
const WRONG_NOTE = 1; // cost of one reading a semitone or more away; past that, wrong is just wrong
const SOUND_BEFORE_START = 1.2; // cost of one reading of sound before the first note
const LATE_START = 5; // cost per second of starting early or late
// Cost per second that a note is too long or too short. Moving a boundary changes two notes, so this must be
// more than half the cost of a second of wrong notes (1 / FRAME). Otherwise, someone who stays on D when the
// tune goes up to E would be explained as "a long D and no E" instead of "sang D, not E".
const WRONG_LENGTH = 40;

interface Alignment {
  cost: number;
  /** For each note, the index of the reading where it begins. */
  starts: number[];
}

function align(frames: PitchFrame[], targets: Target[], shift: number): Alignment {
  const step = frames.length > 1 ? (frames.at(-1)!.time - frames[0]!.time) / (frames.length - 1) : FRAME;
  const weight = step / FRAME; // so that costs mean the same when we use fewer readings
  const total = frames.length;

  // misfit[n][f]: cost of singing note n during all readings before f.
  const misfit = targets.map((target) => {
    const sums = new Float64Array(total + 1);
    frames.forEach(({ midi }, f) => {
      sums[f + 1] = sums[f]! + (midi === null ? 0 : Math.min(WRONG_NOTE, Math.abs(midi - target.midi - shift)) * weight);
    });
    return sums;
  });

  // cost[f]: the best cost so far if the current note begins at reading f.
  let cost = new Float64Array(total);
  let before = 0;
  frames.forEach(({ time, midi }, f) => {
    cost[f] = before + Math.abs(time - targets[0]!.start) * LATE_START;
    if (midi !== null) before += SOUND_BEFORE_START * weight;
  });

  const previous: Int32Array[] = [];
  for (let n = 1; n < targets.length; n++) {
    const length = targets[n]!.start - targets[n - 1]!.start;
    const fit = misfit[n - 1]!;
    const next = new Float64Array(total).fill(Infinity);
    const from = new Int32Array(total);
    for (let f = 1; f < total; f++)
      for (let b = 0; b < f; b++) {
        const c = cost[b]! + fit[f]! - fit[b]! + Math.abs((f - b) * step - length) * WRONG_LENGTH;
        if (c < next[f]!) (next[f] = c), (from[f] = b);
      }
    previous.push(from);
    cost = next;
  }

  // The last note runs to the end of the recording. Stopping early is fine, but it can't swallow earlier notes.
  const last = misfit.at(-1)!;
  const lastLength = targets.at(-1)!.end - targets.at(-1)!.start;
  const soundEnds = frames.findLastIndex((f) => f.midi !== null);
  let best = Infinity;
  let start = 0;
  cost.forEach((c, f) => {
    const whole = c + last[total]! - last[f]! + Math.max(0, (soundEnds - f) * step - lastLength) * WRONG_LENGTH;
    if (whole < best) (best = whole), (start = f);
  });
  const starts = [start];
  for (const from of previous.reverse()) starts.unshift((start = from[start]!));
  return { cost: best, starts };
}

/** Try every pitch the singer might have started from, and keep the one that explains the take best. */
function bestAlignment(frames: PitchFrame[], targets: Target[]): number[] {
  const coarse = frames.filter((_, i) => i % 4 === 0);
  const sung = frames.filter((f) => f.midi !== null).length;
  let best = { cost: Infinity, shift: 0 };
  for (let shift = -24; shift <= 24; shift++) {
    // Prefer the plain explanation: the written notes, or failing that the same notes in another octave.
    const surprise = shift === 0 ? 0 : shift % 12 === 0 ? 0.05 : 0.3 + Math.abs(shift) * 0.005;
    const cost = align(coarse, targets, shift).cost + sung * surprise;
    if (cost < best.cost) best = { cost, shift };
  }
  return align(frames, targets, best.shift).starts;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export const average = (values: number[]) => values.reduce((sum, x) => sum + x, 0) / values.length;

/** The average of the values around one of them. */
export const smoothed = (values: number[], width: number, i: number) => average(values.slice(Math.max(0, i - (width >> 1)), i + (width >> 1) + 1));

/** The pitch of the settled part of a note, skipping the slide in and the fall-off at the end. */
export function heldPitch(readings: PitchFrame[], shortest = SHORTEST_NOTE): number | null {
  if (readings.length * FRAME < shortest) return null;
  const first = readings[0]!.time;
  const length = readings.at(-1)!.time - first;
  const settled = readings.filter((r) => r.time >= first + length * 0.25 && r.time <= first + length * 0.9);
  const held = (settled.length > 0 ? settled : readings).map((r) => r.midi!); // a quick, broken note may have nothing in the middle
  const around = (pitch: number) => held.filter((m) => Math.abs(m - pitch) <= 1.5);
  let near = around(median(held)); // the others are stray readings
  // Between two notes far apart, the middle can be a pitch that nobody sang. Then take the one with the most readings.
  if (near.length < held.length / 2) near = held.map(around).reduce((a, b) => (b.length > a.length ? b : a));
  // Evening out the vibrato first matters on short notes, which don't hold a whole number of waves. On notes much shorter
  // than one wave it would only mix in the slide from the note before.
  return median(near.length < (ONE_WAVE * 2) / 3 ? near : near.map((_, i) => smoothed(near, ONE_WAVE, i)));
}

/** Judge a take: how far was each note from the one that was asked for? */
export function scoreTake(frames: PitchFrame[], targets: Target[]): TakeResult {
  const missed = { notes: targets.map((target) => ({ target, verdict: "missed" as const, cents: null, sung: null })), octaves: 0 };
  if (frames.filter((f) => f.midi !== null).length * FRAME < SHORTEST_NOTE) return missed;

  const starts = bestAlignment(frames, targets);
  const readings = targets.map((_, n) => frames.slice(starts[n], starts[n + 1]).filter((f) => f.midi !== null));
  const pitches = readings.map((r) => heldPitch(r));
  const errors = pitches.flatMap((p, n) => (p === null ? [] : [p - targets[n]!.midi]));
  if (errors.length === 0) return missed;

  const typical = median(errors);
  const nearest = Math.round(typical / 12) || 0; // no -0
  const octaves = Math.abs(typical - nearest * 12) <= 3 ? nearest : 0;

  return { octaves, notes: targets.map((target, n) => resultOf(target, readings[n]!, pitches[n]!, octaves)) };
}
