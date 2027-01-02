import { keyUsesFlats } from "./notes.ts";

export interface Exercise {
  id: string;
  name: string;
  about: string;
  /** Semitones above the starting note. */
  steps: number[];
  minor?: boolean;
  /** Semitones from the starting note to the one the key is named after. Exercises start on that one. */
  root?: number;
  /** Length of each note in beats. Default: one beat each, with a longer last note. */
  beats?: number[];
  /** Beats of silence after each note. */
  rest?: number;
  /** Songs go by seconds instead of beats: when each note is sung, with the first one starting at 0. */
  times?: { start: number; end: number }[];
  /** Songs are also split into lines, to practise one at a time. */
  lines?: Line[];
}

/** Some notes of a song that belong together, counting from 0. `to` is the first note after them. */
export interface Line {
  from: number;
  to: number;
}

/** What to sing: an exercise, and how. Anything left out is chosen to suit the singer. */
export interface Setup {
  exercise: string;
  startingNote?: number;
  slow?: boolean;
  /** Which line of a song, counting from 0. Left out for all of it. */
  line?: number;
}

/** The same with nothing left to choose. */
export type Chosen = Required<Omit<Setup, "line">> & Pick<Setup, "line">;

/** The lowest and highest notes that feel comfortable, as MIDI numbers. */
export interface VoiceRange {
  low: number;
  high: number;
}

/** One note to sing. Times are in seconds from the start of the tune. */
export interface Target {
  midi: number;
  start: number;
  end: number;
}

/** Seconds per beat. The slow speed is 50 beats a minute. */
export const beatLength = (slow: boolean) => (slow ? 1.2 : 0.75);

// Easiest first. No pattern repeats a note back to back, so every note change can be heard.
export const EXERCISES: Exercise[] = [
  { id: "hold", name: "Hold one note", about: "Keep a single note steady", steps: [0], beats: [6] },
  { id: "three-notes", name: "Three steps", about: "Up two steps and back down", steps: [0, 2, 4, 2, 0] },
  { id: "short-notes", name: "Short and clean", about: "Start each note right on pitch", steps: [0, 2, 4, 2, 0], beats: [1, 1, 1, 1, 1], rest: 1 },
  { id: "five-notes", name: "Five-note scale", about: "The classic warm-up", steps: [0, 2, 4, 5, 7, 5, 4, 2, 0] },
  { id: "minor", name: "Minor five notes", about: "The same shape, but sadder", steps: [0, 2, 3, 5, 7, 5, 3, 2, 0], minor: true },
  { id: "home-note", name: "There and back", about: "Keep returning to the first note", steps: [0, 2, 0, 4, 0, 5, 0, 7, 0] },
  { id: "walk-jump", name: "Walk, then jump", about: "Find a note by steps, then leap to it", steps: [0, 2, 4, 5, 7, 0, 7, 0] },
  { id: "chord", name: "Broken chord", about: "Jump between the notes of a chord", steps: [0, 4, 7, 4, 0] },
  { id: "octave", name: "Octave reach", about: "Bigger jumps, a full octave up", steps: [0, 4, 7, 12, 7, 4, 0] },
  { id: "scale", name: "Full scale", about: "Do re mi, all the way up", steps: [0, 2, 4, 5, 7, 9, 11, 12] },
];

const known = new Map(EXERCISES.map((e) => [e.id, e]));

/** An exercise, or a song that has been read, by its id. */
export const findExercise = (id: string) => known.get(id);
export const addExercise = (exercise: Exercise) => void known.set(exercise.id, exercise);
export const removeExercise = (id: string) => void known.delete(id);

/** How many semitones the exercise covers from its lowest to its highest note. */
export const span = (exercise: Exercise) => Math.max(...exercise.steps) - Math.min(...exercise.steps);

export const fitsRange = (exercise: Exercise, range: VoiceRange) => span(exercise) <= range.high - range.low;

const SONG_ROOM = 3; // semitones

/**
 * The lowest and highest starting notes that keep the whole exercise inside the range. Songs may go a little further,
 * because many are too wide for most voices, and people know best where theirs feels good.
 */
export function startingNoteLimits(exercise: Exercise, range: VoiceRange) {
  const { low, high } = edges(exercise, range);
  if (exercise.times) return { lowest: Math.min(low, high) - SONG_ROOM, highest: Math.max(low, high) + SONG_ROOM };
  return { lowest: low, highest: Math.max(low, high) };
}

/** The starting notes that put the lowest note at the bottom of the range, and the highest one at the top. */
const edges = ({ steps }: Exercise, range: VoiceRange) => ({ low: range.low - Math.min(...steps), high: range.high - Math.max(...steps) });

/** A comfortable place to begin: a little below the middle of the singer's range. */
export function defaultStartingNote(exercise: Exercise, range: VoiceRange): number {
  const { low, high } = edges(exercise, range);
  if (!exercise.times && high < low) return low;
  return Math.round(Math.min(low, high) + Math.abs(high - low) * 0.4);
}

/** How much longer a song takes at the slow speed. */
export const SLOW_SONG = 4 / 3;

/** The notes to sing. The first one starts at 0, whether it's for the whole tune or for one line of a song. */
export function targetsFor(exercise: Exercise, startingNote: number, slow = false, line?: number): Target[] {
  const { steps, times, lines } = exercise;
  if (times) {
    const { from, to } = line === undefined ? { from: 0, to: times.length } : lines![line]!;
    const stretch = slow ? SLOW_SONG : 1;
    return times.slice(from, to).map(({ start, end }, i) => ({ midi: startingNote + steps[from + i]!, start: (start - times[from]!.start) * stretch, end: (end - times[from]!.start) * stretch }));
  }
  const beat = beatLength(slow);
  let time = 0;
  return steps.map((step, i) => {
    const beats = exercise.beats?.[i] ?? (i === steps.length - 1 ? 2 : 1);
    const start = time;
    const end = start + beats * beat;
    time = end + (exercise.rest ?? 0) * beat;
    return { midi: startingNote + step, start, end };
  });
}

export const usesFlats = (exercise: Exercise, startingNote: number) => keyUsesFlats(startingNote + (exercise.root ?? 0), exercise.minor);
