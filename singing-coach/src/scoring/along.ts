import type { Line, Target } from "../music/exercises.ts";
import { FRAME, SHORTEST_NOTE, heldPitch, median, resultOf, type PitchFrame, type TakeResult } from "./score.ts";

/*
 * Judging someone who sings along with music.
 *
 * In the exercises people set their own time. Here there is a clock to follow, but nobody follows it exactly: some
 * sing a little behind the beat all the way through, or come in late on one line. So we first look for how far behind
 * the singing is as a whole, then for each line, and then let every note begin a little sooner or later than that.
 */
const EARLIEST = -0.3; // seconds
const LATEST = 0.8;
const LINE_MOVES = 0.35; // how much further off a single line may be
const NOTE_MOVES = 0.25; // and a single note
const SQUEEZE = 0.3; // the most of its length that a note may lose at either end when its neighbours move
const KEEPS_TIME = 0.35; // what being a second away from the rest costs a line, as a share of its match
const PULL = 20; // what being a second away from its line costs a note, in readings of a wrong note
const OVERRUN = 0.5; // a note may be held this much longer before it counts as something else

export function scoreAlong(frames: PitchFrame[], targets: Target[], lines: Line[]): { result: TakeResult; frames: PitchFrame[] } {
  const first = frames[0]?.time ?? 0;
  const index = (time: number) => Math.round((time - first) / FRAME);
  const sung = frames.filter((f) => f.midi !== null).length;
  const missed: TakeResult = { octaves: 0, notes: targets.map((target) => resultOf(target, [], null, 0)) };
  if (sung * FRAME < SHORTEST_NOTE) return { result: missed, frames };

  /** How many readings are on the right note if the singing is this late and this many semitones away. Close ones count in part. */
  const match = ({ from, to }: Line, late: number, shift: number, every = 1) => {
    let right = 0;
    for (let n = from; n < to; n++) {
      const { midi, start, end } = targets[n]!;
      for (let f = Math.max(0, index(start + late)), last = Math.min(frames.length, index(end + late)); f < last; f += every) {
        const heard = frames[f]!.midi;
        if (heard !== null) right += Math.max(0, 1 - Math.abs(heard - midi - shift));
      }
    }
    return right * every;
  };
  const best = <T>(options: T[], value: (option: T) => number): T => {
    const values = options.map(value);
    return options[values.indexOf(Math.max(...values))]!;
  };
  const range = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

  // The whole song first. Prefer the plain explanation: the written notes, or failing that the same notes in another octave.
  const all = { from: 0, to: targets.length };
  const surprise = (shift: number) => (shift === 0 ? 0 : shift % 12 === 0 ? 0.05 : 0.3 + Math.abs(shift) * 0.005);
  const options = range(-24, 24, 1).flatMap((shift) => range(EARLIEST, LATEST, FRAME * 3).map((late) => ({ shift, late })));
  const whole = best(options, ({ shift, late }) => match(all, late, shift, 3) / sung - surprise(shift) - Math.abs(late) * 0.05);

  // Then each line. Many people sing a high chorus an octave lower.
  const places = lines.map((line) => {
    const length = targets.slice(line.from, line.to).reduce((sum, t) => sum + t.end - t.start, 0) / FRAME;
    const octaves = [whole.shift, whole.shift - 12, whole.shift + 12];
    const near = octaves.flatMap((shift) => range(-LINE_MOVES, LINE_MOVES, FRAME).map((by) => ({ shift, by })));
    const { shift, by } = best(near, (o) => match(line, whole.late + o.by, o.shift) / length - Math.abs(o.by) * KEEPS_TIME - (o.shift === whole.shift ? 0 : 0.15));
    const octave = Math.round(shift / 12) || 0; // no -0
    return { ...line, late: whole.late + by, shift, octave: Math.abs(shift - octave * 12) <= 3 ? octave : 0 };
  });
  const placeOf = targets.map((_, n) => places.find((p) => n >= p.from && n < p.to)!);
  const expected = targets.map((t, n) => t.start + placeOf[n]!.late);

  const starts = findStarts(frames, targets, placeOf, expected, index);
  const octaves = median(places.map((p) => p.octave)) | 0;
  const notes = targets.map((target, n) => {
    const end = Math.min(starts[n + 1] ?? frames.length, index(target.end + placeOf[n]!.late + OVERRUN));
    const readings = frames.slice(starts[n], end).filter((f) => f.midi !== null);
    // What is left of a quick note can be very short, but it takes a few readings to tell.
    const shortest = Math.max(FRAME * 3, Math.min(SHORTEST_NOTE, (target.end - target.start) * (1 - 2 * SQUEEZE)));
    return resultOf(target, readings, heldPitch(readings, shortest), placeOf[n]!.octave);
  });

  const late = notes.flatMap((n) => (n.sung ? [n.sung.start - n.target.start] : []));
  // Lines sung in another octave than most are moved over, so that the voice can be drawn on top of the notes.
  const moves = places.filter((p) => p.octave !== octaves).map((p) => ({ from: starts[p.from]!, to: starts[p.to] ?? Infinity, by: (octaves - p.octave) * 12 }));
  const moved = moves.length === 0 ? frames : frames.map((f, i) => ({ ...f, midi: f.midi === null ? null : f.midi + (moves.find((m) => i >= m.from && i < m.to)?.by ?? 0) }));
  return { result: { octaves, notes, late: late.length > 0 ? median(late) : 0 }, frames: moved };
}

/** The reading where each note begins: close to when it should, and where the pitch changes. */
function findStarts(frames: PitchFrame[], targets: Target[], places: { shift: number }[], expected: number[], index: (time: number) => number): number[] {
  const window = targets.map((t, n) => {
    const before = targets[n - 1];
    const sooner = Math.min(NOTE_MOVES, before ? t.start - before.end + (before.end - before.start) * SQUEEZE : Infinity);
    const later = Math.min(NOTE_MOVES, (t.end - t.start) * SQUEEZE);
    const from = Math.max(0, Math.min(frames.length, index(expected[n]! - sooner)));
    return { from, to: Math.max(from, Math.min(frames.length, index(expected[n]! + later))) };
  });
  const misfit = (n: number) => {
    const { from } = window[n]!;
    const to = window[n + 1]?.to ?? from;
    const sums = [0];
    for (let f = from; f < to; f++) {
      const heard = frames[f]!.midi;
      sums.push(sums.at(-1)! + (heard === null ? 0 : Math.min(1, Math.abs(heard - targets[n]!.midi - places[n]!.shift))));
    }
    return (f: number) => sums[Math.max(0, Math.min(sums.length - 1, f - from))]!;
  };
  const pull = (n: number, f: number) => Math.abs(f - index(expected[n]!)) * FRAME * PULL;

  // cost[i]: the best way to have got here if note n begins at reading window[n].from + i
  let cost = Array.from({ length: window[0]!.to - window[0]!.from + 1 }, (_, i) => pull(0, window[0]!.from + i));
  const from: number[][] = [];
  for (let n = 1; n < targets.length; n++) {
    const fit = misfit(n - 1);
    const [before, here] = [window[n - 1]!, window[n]!];
    const back: number[] = [];
    const next: number[] = [];
    let best = { cost: Infinity, at: before.from };
    let a = before.from;
    for (let b = here.from; b <= here.to; b++) {
      for (; a <= Math.min(before.to, b); a++) {
        const c = cost[a - before.from]! - fit(a);
        if (c < best.cost) best = { cost: c, at: a };
      }
      next.push(best.cost + fit(b) + pull(n, b));
      back.push(best.at);
    }
    from.push(back);
    cost = next;
  }
  const last = window.at(-1)!;
  let at = last.from + cost.indexOf(Math.min(...cost));
  const starts = [at];
  for (let n = targets.length - 1; n > 0; n--) starts.unshift((at = from[n - 1]![at - window[n]!.from]!));
  return starts;
}
