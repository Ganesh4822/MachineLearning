import { shapesOf } from "../src/coaching/shape.ts";
import type { Performance } from "../src/coaching/tips.ts";
import { defaultStartingNote, findExercise, targetsFor, type Setup, type VoiceRange } from "../src/music/exercises.ts";
import { scoreAlong } from "../src/scoring/along.ts";
import { scoreTake } from "../src/scoring/score.ts";
import { sing, type Singer } from "./singer.ts";

export const RANGE: VoiceRange = { low: 48, high: 72 };

/** A finished take by an imaginary singer. */
export function perform(id: string, how: Singer = {}, { startingNote = defaultStartingNote(findExercise(id)!, RANGE), slow = false }: Partial<Setup> = {}): Performance {
  const targets = targetsFor(findExercise(id)!, startingNote, slow);
  const frames = sing(targets, { late: 0.1, ...how });
  const result = scoreTake(frames, targets);
  return { exercise: id, startingNote, slow, result, shapes: shapesOf(frames, result) };
}

/** The same for a song, or for one line of it, which is sung along with the music. */
export function performSong(id: string, how: Singer = {}, { startingNote, slow = false, line }: Partial<Setup> = {}): Performance {
  const song = findExercise(id)!;
  const first = startingNote ?? defaultStartingNote(song, RANGE);
  const targets = targetsFor(song, first, slow, line);
  const { result, frames } = scoreAlong(sing(targets, how), targets, line === undefined ? song.lines! : [{ from: 0, to: targets.length }]);
  return { exercise: id, startingNote: first, slow, ...(line !== undefined && { line }), result, shapes: shapesOf(frames, result) };
}
