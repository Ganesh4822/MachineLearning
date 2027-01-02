import type { Setup } from "../music/exercises.ts";
import type { NoteResult } from "../scoring/score.ts";
import { nameOfLine, type Song } from "../songs/song.ts";
import type { Suggestion } from "./next.ts";
import { GOOD, type Performance } from "./tips.ts";

/** How one line went: so many of its notes were in tune. */
export interface LineScore {
  right: number;
  all: number;
}

export const scoreOf = (notes: NoteResult[]): LineScore => ({ right: notes.filter((n) => n.verdict === "in-tune").length, all: notes.length });
const wentWell = (score: LineScore | null | undefined) => !!score && score.right >= score.all * GOOD;

/** How each line of a song went the last time it was sung, alone or as part of it all. Takes are oldest first. */
export function lineScores(song: Song, takes: Performance[]): (LineScore | null)[] {
  const scores: (LineScore | null)[] = song.lines.map(() => null);
  for (const { exercise, line, result } of takes) {
    if (exercise !== song.id) continue;
    song.lines.forEach(({ from, to }, i) => {
      if (line !== undefined && line !== i) return;
      const notes = line === undefined ? result.notes.slice(from, to) : result.notes;
      if (notes.length === to - from) scores[i] = scoreOf(notes);
    });
  }
  return scores;
}

/** What to sing after a part of a song that went well. Null after a whole song, because then there's nothing left to fix. */
export function nextInSong(song: Song, take: Performance, takes: Performance[]): Suggestion | null {
  const { exercise, startingNote, slow, line } = take;
  const go = (change: Partial<Setup>, why: string): Suggestion => ({ next: { exercise, startingNote, slow, ...change }, why });
  if (slow) return go({ slow: false, ...(line !== undefined && { line }) }, "You’re ready for full speed.");
  if (line === undefined) return null;
  const scores = lineScores(song, [...takes, take]);
  const hardest = scores
    .flatMap((score, i) => (score && !wentWell(score) ? { i, score } : []))
    .sort((a, b) => a.score.right / a.score.all - b.score.right / b.score.all)[0];
  if (hardest) return go({ line: hardest.i }, `Last time, ${hardest.score.right} of its ${hardest.score.all} notes were in tune.`);
  return go({}, scores.every(wentWell) ? "Every line has gone well on its own." : `You’ve got “${nameOfLine(song, line)}”. Now put it back in its place.`);
}
