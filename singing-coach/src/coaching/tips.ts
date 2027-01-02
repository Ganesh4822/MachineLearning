import { findExercise, fitsRange, startingNoteLimits, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { average, IN_TUNE_CENTS, median, type NoteResult, type TakeResult } from "../scoring/score.ts";
import type { Shape } from "./shape.ts";

/** Everything the coach needs to know about a finished take. */
export interface Performance extends Required<Setup> {
  result: TakeResult;
  shapes: (Shape | null)[];
}

export type Problem =
  | "start" | "missed" | "flat" | "sharp" | "sinking" | "rising" | "short-jumps" | "long-jumps" | "flat-top" | "sharp-top"
  | "wrong-notes" | "uneven" | "slides" | "unsteady" | "fading" | "climbing" | "rushing";

export interface Tip {
  problem: Problem;
  title: string;
  /** What was measured. */
  seen: string;
  advice: string;
  /** What to practise for it, or null to sing the same thing again. */
  next: Setup | null;
  /** How far past the point of being worth a mention: 1 is only just. */
  size: number;
}

type Heard = NoteResult & { cents: number };

/** The share of notes in tune that counts as having sung something well. */
export const GOOD = 0.8;
export const inTune = ({ notes }: TakeResult) => notes.filter((n) => n.verdict === "in-tune").length;

// Where each problem starts to be worth a mention, in cents unless it says otherwise.
const WRONG_START = 80;
const LEANING = 20;
const GROWING = 35; // for errors that build up as the tune goes on, or as it goes up
const UNEVEN = 25;
const WRONG_NOTE = 75;
const WAVERING = 35;
const DRIFTING = 35;
const JUMP = 3; // semitones
/** Seconds to reach a note before it counts as sliding. Further away takes longer, even for good singers. */
const SLIDING = (semitones: number) => 0.15 + 0.01 * semitones;

/** The one or two biggest problems in a take, biggest first, with something to practise for each. */
export function coach(take: Performance, range: VoiceRange): Tip[] {
  const heard = take.result.notes.filter((n): n is Heard => n.cents !== null);
  if (heard.length === 0) return [];
  const long = longNotes(take);
  // A voice that wavers or sags takes a while to settle on each note, which looks just like sliding.
  const sliding = long.length > 0 ? [] : slides(take);
  const found = [...missedNotes(take), ...pitchProblems(take, heard), ...long, ...sliding, ...rushing(heard)].map((tip) => ({ ...tip, next: reachable(tip.next, take, range) }));
  // Nothing stands out, but the take wasn't good enough to move on from either.
  if (found.length === 0 && inTune(take.result) < take.result.notes.length * GOOD) found.push({ ...uneven(take, heard.map((n) => n.cents)), title: "Close, but not all in tune" });
  found.sort((a, b) => b.size - a.size);
  // Two tips that lead to the same exercise are one thing to work on.
  return found.filter((tip, i) => found.findIndex((t) => t.next?.exercise === tip.next?.exercise) === i).slice(0, 2);
}

/** Keep a suggestion inside the singer's range and at their speed, and don't send them to what they have just sung. */
function reachable(next: Setup | null, take: Performance, range: VoiceRange): Setup | null {
  const exercise = next && findExercise(next.exercise);
  if (!exercise || !fitsRange(exercise, range)) return null;
  const { lowest, highest } = startingNoteLimits(exercise, range);
  const startingNote = next.startingNote === undefined ? undefined : Math.max(lowest, Math.min(highest, next.startingNote));
  const slow = next.slow ?? take.slow;
  const same = next.exercise === take.exercise && (startingNote ?? take.startingNote) === take.startingNote && slow === take.slow;
  if (same) return null;
  return { exercise: next.exercise, slow, ...(startingNote !== undefined && { startingNote }) };
}

const again = ({ exercise, startingNote, slow }: Performance, change: Partial<Setup>): Setup => ({ exercise, startingNote, slow, ...change });

/** The slower speed helps most people; if that's the speed they're at, something simpler. */
const easier = (take: Performance): Setup => (take.slow ? { exercise: take.exercise === "three-notes" ? "hold" : "three-notes", slow: true } : again(take, { slow: true }));

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const about = (cents: number) => `about ${Math.round(Math.abs(cents) / 5) * 5} cents`;

function missedNotes(take: Performance): Tip[] {
  const { notes } = take.result;
  const missed = notes.filter((n) => n.cents === null).map((n) => n.target.midi);
  if (missed.length === 0) return [];
  const heard = notes.filter((n) => n.cents !== null).map((n) => n.target.midi);
  const tip = { problem: "missed" as const, title: missed.length === 1 ? "One note went missing" : `${missed.length} notes went missing`, size: 1 + (4 * missed.length) / notes.length };
  const which = missed.length === 1 ? "It was the" : "They were the";
  const end = missed.length === 1 ? "one" : "ones";
  if (Math.min(...missed) > Math.max(...heard))
    return [{ ...tip, seen: `${which} highest ${end}.`, advice: "Start a few notes lower, where the top is easier to reach.", next: again(take, { startingNote: take.startingNote - 3 }) }];
  if (Math.max(...missed) < Math.min(...heard))
    return [{ ...tip, seen: `${which} lowest ${end}.`, advice: "Start a few notes higher, where the bottom is easier to reach.", next: again(take, { startingNote: take.startingNote + 3 }) }];
  return [{ ...tip, seen: `I couldn’t hear ${missed.length === 1 ? "it" : "them"}.`, advice: "Keep your voice going right through every note, and bring the phone a little closer.", next: null }];
}

function pitchProblems(take: Performance, heard: Heard[]): Tip[] {
  const middle = median(heard.map((n) => n.cents));
  const side = middle < 0 ? "low" : "high";

  if (take.result.notes.length === 1) {
    const { target } = heard[0]!;
    if (Math.abs(middle) >= WRONG_START)
      return [{ problem: "start", title: "That was a different note", seen: `You held ${noteName(target.midi + middle / 100)}, and the note was ${noteName(target.midi)}.`, advice: "Hum along with the three count-in notes, then stay on that note.", next: null, size: 4 }];
    return Math.abs(middle) > UNEVEN ? [leaning(middle, true)] : [];
  }

  // Every step was right, but from the wrong place. Judge the rest as if they had started on the right note.
  const shifted = heard.length === take.result.notes.length && Math.abs(middle) >= WRONG_START && heard.every((n) => Math.abs(n.cents - middle) <= 60);
  const tips: Tip[] = [];
  if (shifted)
    tips.push({ problem: "start", title: "Right tune, wrong starting note", seen: `You started ${count(Math.max(1, Math.round(Math.abs(middle) / 100)), "semitone")} too ${side}, then sang the steps to match.`, advice: "Hum along with the three count-in notes, then start on that same note.", next: { exercise: "hold" }, size: 4 });
  const errors = heard.map((n) => Math.max(-100, Math.min(100, n.cents - (shifted ? middle : 0))));

  const pattern = findPattern(heard, errors);
  if (pattern) tips.push(patternTip(pattern, take));
  const left = pattern?.left ?? errors;

  const wrong = heard.filter((_, i) => Math.abs(left[i]!) >= WRONG_NOTE);
  if (wrong.length > 0 && wrong.length <= heard.length / 3 && average(left.map(Math.abs).filter((e) => e < WRONG_NOTE)) < UNEVEN) tips.push(wrongNotes(wrong, take));
  else if (average(left.map(Math.abs)) >= UNEVEN) tips.push(uneven(take, left));
  return tips;
}

function uneven(take: Performance, errors: number[]): Tip {
  const cents = average(errors.map(Math.abs));
  const low = errors.some((e) => e < -IN_TUNE_CENTS);
  const high = errors.some((e) => e > IN_TUNE_CENTS);
  return {
    problem: "uneven",
    title: "Your notes landed unevenly",
    seen: `On average they were ${about(cents)} out, ${low && high ? "some too high and some too low" : `mostly too ${low ? "low" : "high"}`}.`,
    advice: take.slow ? "Get a shorter tune steady first, then come back to this one." : "Slow down. In one study, most untrained singers were as accurate as professionals once they sang slower.",
    next: easier(take),
    size: cents / UNEVEN,
  };
}

interface Pattern {
  kind: "leaning" | "over-time" | "with-height";
  /** The error at its largest: throughout, at the end, or on the highest note. */
  cents: number;
  /** What the pattern doesn't explain. */
  left: number[];
}

/**
 * The simplest explanation for a set of errors: the same everywhere, or none at first and growing as the tune goes on
 * or as it goes up. Only accepted if it accounts for a good part of them.
 */
function findPattern(heard: Heard[], errors: number[]): Pattern | null {
  const starts = heard.map((n) => n.target.start);
  const heights = heard.map((n) => n.target.midi);
  const scaled = (values: number[]) => values.map((v) => (v - Math.min(...values)) / (Math.max(...values) - Math.min(...values) || 1));
  const shapes: [Pattern["kind"], number, number[]][] = [["leaning", LEANING, heard.map(() => 1)]];
  if (heard.length >= 4) {
    shapes.push(["with-height", GROWING, scaled(heights)]);
    // In a tune that only goes up, later and higher are the same thing.
    if (heights.some((h, i) => i > 0 && h < heights[i - 1]!)) shapes.push(["over-time", GROWING, scaled(starts)]);
  }
  const before = average(errors.map(Math.abs));
  const fits = shapes.flatMap(([kind, limit, shape]) => {
    const cents = bestFit(errors, shape);
    const left = errors.map((e, i) => e - cents * shape[i]!);
    return Math.abs(cents) >= limit ? [{ kind, cents, left, remains: average(left.map(Math.abs)) }] : [];
  });
  const best = fits.sort((a, b) => a.remains - b.remains)[0];
  return best && best.remains <= before * 0.6 ? best : null;
}

/** The multiple of `shape` that comes closest to most of the errors: a median, so one wild note doesn't sway it. */
function bestFit(errors: number[], shape: number[]): number {
  const points = shape.flatMap((s, i) => (s > 0 ? [{ cents: errors[i]! / s, weight: s }] : [])).sort((a, b) => a.cents - b.cents);
  let half = points.reduce((sum, p) => sum + p.weight, 0) / 2;
  return points.find((p) => (half -= p.weight) <= 0)!.cents;
}

function patternTip({ kind, cents }: Pattern, take: Performance): Tip {
  if (kind === "leaning") return leaning(cents, false);
  const low = cents < 0;
  const size = Math.abs(cents) / GROWING;
  const off = `${about(cents)} too ${low ? "low" : "high"}`;
  if (kind === "over-time")
    return {
      problem: low ? "sinking" : "rising",
      title: low ? "You sank as you went along" : "You crept up as you went along",
      seen: `You began on pitch and finished ${off}.`,
      advice: "Keep the first note in your head. Each time the tune comes back to it, check that you’re still there.",
      next: take.exercise === "home-note" ? easier(take) : { exercise: "home-note" },
      size,
    };
  const { notes } = take.result;
  if (notes.some((n, i) => i > 0 && Math.abs(n.target.midi - notes[i - 1]!.target.midi) >= JUMP))
    return {
      problem: low ? "short-jumps" : "long-jumps",
      title: low ? "Your jumps fell short" : "Your jumps went too far",
      seen: `You reached the top ${off}.`,
      advice: "Hear the next note in your head before you leave the one you’re on.",
      next: take.exercise === "walk-jump" ? easier(take) : { exercise: "walk-jump" },
      size,
    };
  return {
    problem: low ? "flat-top" : "sharp-top",
    title: `Your top notes went ${low ? "flat" : "sharp"}`,
    seen: `The highest was ${off}, and the lower ones were closer.`,
    advice: low ? "Start a few notes lower until the top feels easy, then move up one note at a time." : "Ease off on the way up, because pushing harder raises the pitch.",
    next: again(take, { startingNote: take.startingNote - 3 }),
    size,
  };
}

const leaning = (cents: number, oneNote: boolean): Tip => ({
  problem: cents < 0 ? "flat" : "sharp",
  title: `${Math.abs(cents) < 50 ? "A little " : ""}${cents < 0 ? "flat" : "sharp"}${oneNote ? "" : " all the way through"}`.replace(/^./, (c) => c.toUpperCase()),
  seen: `${oneNote ? "You were" : "Most notes were"} ${about(cents)} too ${cents < 0 ? "low" : "high"}.`,
  advice:
    cents < 0
      ? "Hold one note and raise your voice until the line sits on the bright stripe. Remember how that feels, and aim there."
      : "Hold one note and ease your voice down until the line sits on the bright stripe. Try it softer too, because pushing harder raises the pitch.",
  next: { exercise: "hold" },
  size: Math.abs(cents) / LEANING,
});

function wrongNotes(wrong: Heard[], take: Performance): Tip {
  const place = (n: NoteResult) => ordinal(take.result.notes.indexOf(n) + 1);
  const [one] = wrong;
  return {
    problem: "wrong-notes",
    title: wrong.length === 1 ? "One note to fix" : `${wrong.length} notes to fix`,
    seen: wrong.length === 1 ? `The ${place(one!)} note was ${about(one!.cents)} too ${one!.cents < 0 ? "low" : "high"}.` : `The ${wrong.map(place).join(" and ")} notes were a long way off.`,
    advice: `Press “Hear the tune” and listen for ${wrong.length === 1 ? "just that note" : "just those"}. Then sing it slowly.`,
    next: easier(take),
    size: 1.5 + wrong.length / 2,
  };
}

const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

function longNotes({ shapes }: Performance): Tip[] {
  const held = shapes.flatMap((s) => s?.held ?? []);
  if (held.length === 0) return [];
  const wander = median(held.map((h) => h.wander));
  const drift = median(held.map((h) => h.drift));
  const [your, it] = held.length === 1 ? ["Your long note", "It"] : ["Your long notes", "They"];
  // A slow waver can look like a drift on a short note, so a drift has to stand out from it.
  if (Math.abs(drift) >= DRIFTING && Math.abs(drift) > wander * 1.5)
    return [
      drift < 0
        ? { problem: "fading", title: `${your} sank`, seen: `${it} dropped ${about(drift)} by the end.`, advice: "Pitch tends to fall when the breath runs low. Breathe in before you start, and keep the air coming right to the end.", next: { exercise: "hold" }, size: -drift / DRIFTING }
        : { problem: "climbing", title: `${your} crept up`, seen: `${it} rose ${about(drift)} by the end.`, advice: "Keep the air even, without pushing at the end: more push raises the pitch.", next: { exercise: "hold" }, size: drift / DRIFTING },
    ];
  if (wander < WAVERING) return [];
  return [{ problem: "unsteady", title: `${your} wavered`, seen: `${it} strayed ${about(wander)} either side.`, advice: "Take a calm breath and let it out at one even speed. Watch the line, and keep it as straight as you can.", next: { exercise: "hold" }, size: wander / WAVERING }];
}

function slides({ result: { notes }, shapes }: Performance): Tip[] {
  const sung = notes.flatMap((n, i) => (shapes[i] ? [{ time: shapes[i].slide, jump: i > 0 ? Math.abs(n.target.midi - notes[i - 1]!.target.midi) : 2 }] : []));
  const slow = sung.filter((s) => s.time >= (sung.length === 1 ? 0.3 : SLIDING(s.jump)));
  const enough = Math.min(sung.length, Math.max(2, sung.length / 3));
  if (slow.length === 0 || slow.length < enough) return [];
  return [
    {
      problem: "slides",
      title: sung.length === 1 ? "You slid into the note" : "You slid into your notes",
      seen: `${sung.length === 1 ? "You" : slow.length === sung.length ? "On every note you" : `On ${slow.length} of ${sung.length} notes you`} took about ${median(slow.map((s) => s.time)).toFixed(1)} seconds to reach the pitch.`,
      advice: "Hear the note in your head first, then start right on it. If you slide on purpose, save it for songs.",
      next: { exercise: "short-notes" },
      size: slow.length / enough,
    },
  ];
}

function rushing(heard: Heard[]): Tip[] {
  if (heard.length < 4) return [];
  const length = (time: (n: Heard) => number) => time(heard.at(-1)!) - time(heard[0]!);
  const asked = length((n) => n.target.start);
  const took = length((n) => n.sung!.start);
  if (took > asked * 0.8) return [];
  return [
    {
      problem: "rushing",
      title: "You rushed",
      seen: `You reached the last note in ${took.toFixed(1)} seconds instead of ${asked.toFixed(1)}.`,
      advice: "Tap the beat with your foot while you listen, and keep tapping while you sing.",
      next: null,
      size: (1 - took / asked) / 0.2,
    },
  ];
}
