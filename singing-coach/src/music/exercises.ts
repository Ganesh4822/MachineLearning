import { keyUsesFlats } from "./notes.ts";

export interface Exercise {
  id: string;
  name: string;
  about: string;
  /** Semitones above the starting note. */
  steps: number[];
  minor?: boolean;
  /** Length of each note in beats. Default: one beat each, with a longer last note. */
  beats?: number[];
  /** Beats of silence after each note. */
  rest?: number;
}

/** What to sing: an exercise, and how. Anything left out is chosen to suit the singer. */
export interface Setup {
  exercise: string;
  startingNote?: number;
  slow?: boolean;
}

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

export const findExercise = (id: string) => EXERCISES.find((e) => e.id === id);

/** How many semitones the exercise covers from its lowest to its highest note. */
export const span = (exercise: Exercise) => Math.max(...exercise.steps) - Math.min(...exercise.steps);

export const fitsRange = (exercise: Exercise, range: VoiceRange) => span(exercise) <= range.high - range.low;

/** The lowest and highest starting notes that keep the whole exercise inside the range. */
export function startingNoteLimits(exercise: Exercise, range: VoiceRange) {
  const lowest = range.low - Math.min(...exercise.steps);
  return { lowest, highest: Math.max(lowest, range.high - Math.max(...exercise.steps)) };
}

/** A comfortable place to begin: a little below the middle of the singer's range. */
export function defaultStartingNote(exercise: Exercise, range: VoiceRange): number {
  const { lowest, highest } = startingNoteLimits(exercise, range);
  return Math.round(lowest + (highest - lowest) * 0.4);
}

export function targetsFor(exercise: Exercise, startingNote: number, slow = false): Target[] {
  const beat = beatLength(slow);
  let time = 0;
  return exercise.steps.map((step, i) => {
    const beats = exercise.beats?.[i] ?? (i === exercise.steps.length - 1 ? 2 : 1);
    const start = time;
    const end = start + beats * beat;
    time = end + (exercise.rest ?? 0) * beat;
    return { midi: startingNote + step, start, end };
  });
}

export const usesFlats = (exercise: Exercise, startingNote: number) => keyUsesFlats(startingNote, exercise.minor);
