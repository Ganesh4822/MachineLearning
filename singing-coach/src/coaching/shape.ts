import { average, FRAME, median, ONE_WAVE, smoothed, type PitchFrame, type TakeResult } from "../scoring/score.ts";

/** How a note was sung, apart from whether it was the right pitch. */
export interface Shape {
  /** Seconds spent getting to the note, after leaving the one before or after starting to sing. */
  slide: number;
  /** The rest is only measured on notes that were held for a while. */
  held: HeldNote | null;
}

export interface HeldNote {
  /** How far the pitch had moved by the end, in cents. Negative means it sank. */
  drift: number;
  /** How far it strayed either side, in cents, not counting vibrato or a steady drift. */
  wander: number;
  vibrato: { perSecond: number; cents: number } | null;
}

const ON_THE_NOTE = 0.5; // semitones
const ON_THE_WAY = 4; // semitones outside the two notes; readings further off are mistakes, not slides
const readings = (seconds: number) => Math.round(seconds / FRAME);
const SLOWEST_WAVE = readings(0.24); // of vibrato
const SETTLING = readings(0.1); // left out at the start of a held note
const LETTING_GO = readings(0.15); // left out at the end, where the pitch often drops away
const SHORTEST_HELD = readings(0.6);

export function shapesOf(frames: PitchFrame[], { notes, octaves }: TakeResult): (Shape | null)[] {
  const pitches = notes.map((n) => (n.cents === null ? null : n.target.midi + octaves * 12 + n.cents / 100));
  return notes.map(({ sung }, n) => {
    if (!sung) return null;
    const first = frames.findIndex((f) => f.time >= sung.start);
    const last = frames.findLastIndex((f) => f.time <= sung.end);
    const { left, landed } = findSlide(frames, first, last, pitches[n]!, pitches[n - 1] ?? null);
    const settled = frames.slice(landed + SETTLING, last + 1 - LETTING_GO).flatMap((f) => (f.midi !== null && Math.abs(f.midi - pitches[n]!) < ON_THE_WAY ? f.midi : []));
    return { slide: (landed - left) * FRAME, held: settled.length >= SHORTEST_HELD ? measureHeld(settled) : null };
  });
}

const CLEAR_VIBRATO = 25; // cents either side; smaller waves are in most voices, and count as straying

/** How steady the long notes were: "You held the long note within 12 cents either side." Null if there weren't any. */
export function describeHeld(shapes: (Shape | null)[]): string | null {
  const held = shapes.flatMap((s) => s?.held ?? []);
  if (held.length === 0) return null;
  const waves = held.flatMap((h) => (h.vibrato && h.vibrato.cents >= CLEAR_VIBRATO ? h.vibrato : []));
  const clear = waves.length > held.length / 2;
  const vibrato = clear ? `, with a vibrato of ${median(waves.map((v) => v.perSecond)).toFixed(1)} waves a second` : "";
  const cents = Math.round(median(held.map((h) => h.wander + Math.abs(h.drift) / 2 + (clear ? 0 : (h.vibrato?.cents ?? 0)))));
  return `You held the long note${held.length === 1 ? "" : "s"} within ${cents} cent${cents === 1 ? "" : "s"} either side${vibrato}.`;
}

/** When the voice left the note before (or began), and when it arrived on this one. */
function findSlide(frames: PitchFrame[], first: number, last: number, note: number, before: number | null) {
  // Arrived means on the note and staying around it. Looking at one wave at a time keeps vibrato from counting as leaving.
  const arrived = (i: number) => {
    const midi = frames[i]!.midi;
    if (midi === null || Math.abs(midi - note) > ON_THE_NOTE) return false;
    const next = frames.slice(i, Math.min(last + 1, i + ONE_WAVE)).flatMap((f) => f.midi ?? []);
    return Math.abs(average(next) - note) <= ON_THE_NOTE;
  };
  let landed = first;
  while (landed < last && !arrived(landed)) landed++;

  const onTheWay = (i: number) => {
    const midi = frames[i]?.midi ?? null;
    if (midi === null || (before !== null && Math.abs(midi - before) <= ON_THE_NOTE)) return false;
    return midi > Math.min(note, before ?? note) - ON_THE_WAY && midi < Math.max(note, before ?? note) + ON_THE_WAY;
  };
  let left = landed;
  while (onTheWay(left - 1)) left--;
  return { left, landed };
}

function measureHeld(pitches: number[]): HeldNote {
  const { wave, match } = findWave(pitches.map((x, i) => x - smoothed(pitches, SLOWEST_WAVE, i)));
  const slow = pitches.map((_, i) => smoothed(pitches, wave, i)); // without the vibrato, if there is any
  const quick = reach(pitches.map((x, i) => x - slow[i]!));
  const vibrato = match >= 0.5 && quick >= 15 ? { perSecond: 1 / (wave * FRAME), cents: quick } : null;

  // Comparing the first and last thirds ignores stray readings. Their middles are two thirds of the note apart.
  const third = Math.round(slow.length / 3);
  const start = median(slow.slice(0, third));
  const end = median(slow.slice(-third));
  const slope = (end - start) / (slow.length - third);
  const strays = (vibrato ? slow : pitches).map((x, i) => x - start - slope * (i - (third - 1) / 2));
  return { drift: slope * slow.length * 100, wander: reach(strays), vibrato };
}

/** The length of wave, from four to eight a second, after which the pitch best repeats itself. 1 is a perfect match. */
function findWave(pitches: number[]) {
  const size = pitches.reduce((sum, x) => sum + x * x, 0) / pitches.length;
  let best = { wave: SLOWEST_WAVE, match: 0 };
  for (let wave = readings(1 / 8); wave <= readings(1 / 4); wave++) {
    const match = average(pitches.slice(wave).map((x, i) => x * pitches[i]!)) / size;
    if (match > best.match) best = { wave, match };
  }
  return best;
}

/** How far from zero the values stay for 80% of the time, in cents. For a smooth wave that is its height. */
const reach = (values: number[]) => values.map(Math.abs).sort((a, b) => a - b)[Math.floor(values.length * 0.8)]! * 100;
