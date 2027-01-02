import { average, type TakeResult } from "../scoring/score.ts";
import type { Performance } from "./tips.ts";

/** How far a take was from its notes, in cents, on average. A note that was missed or more than a semitone out counts as 100. */
export const distance = ({ notes }: TakeResult) => average(notes.map((n) => Math.min(100, Math.abs(n.cents ?? 100))));

export interface Trend {
  /** How far off the notes were when the singer started, and how far off they are now, in cents. */
  before: number;
  now: number;
  /** "clear" is more than the ups and downs from one take to the next would explain. "maybe" could still be luck. */
  sure: "clear" | "maybe" | "no";
}

/** Fewer takes than this say nothing about progress. */
export const ENOUGH_TAKES = 10;
// In standard errors. "Clear" has to be strict, because people look after every take, and good and bad days come in runs.
// Of imaginary singers who never changed, 2 to 6 in 100 were told at some point in 60 takes that they had clearly improved.
const CLEAR = 3.5;
const MAYBE = 2;

/** The same exercise, or line of a song, at the same speed: the only takes it's fair to compare. */
export const sameThing = ({ exercise, line, slow }: Pick<Performance, "exercise" | "line" | "slow">) => `${exercise}${line === undefined ? "" : ` line ${line}`}${slow ? " slow" : ""}`;

/**
 * Is the singer getting closer to the notes? Every exercise has its own level, and they all share one rate of change,
 * so moving on to harder exercises doesn't look like getting worse. Takes are oldest first.
 */
export function trendOf(takes: Performance[]): Trend | null {
  const groups = new Map<string, { x: number; y: number; weight: number }[]>();
  takes.forEach((take, x) => {
    const key = sameThing(take);
    const notes = take.result.notes.length;
    // Logarithms, because going from 40 to 20 cents is as big a step as from 20 to 10. Takes with more notes say more.
    groups.set(key, [...(groups.get(key) ?? []), { x, y: Math.log(EVEN_OUT + distance(take.result)), weight: notes / (notes + 3) }]);
  });
  const spare = takes.length - groups.size - 1; // readings left over to judge the ups and downs by
  if (takes.length < ENOUGH_TAKES || spare < ENOUGH_TAKES / 2) return null;

  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const group of groups.values()) {
    const middle = centre(group);
    for (const { x, y, weight } of group) {
      xx += weight * (x - middle.x) ** 2;
      xy += weight * (x - middle.x) * (y - middle.y);
      yy += weight * (y - middle.y) ** 2;
    }
  }
  const change = xy / xx; // per take
  const error = Math.sqrt(Math.max(0, yy - change * xy) / spare / xx);
  const size = Math.abs(change) / error;
  const middle = centre([...groups.values()].flat());
  const at = (x: number) => Math.exp(middle.y + change * (x - middle.x)) - EVEN_OUT;
  return { before: at(0), now: at(takes.length - 1), sure: size > CLEAR ? "clear" : size > MAYBE ? "maybe" : "no" };
}

const EVEN_OUT = 10; // cents, so that a lucky take right on the note doesn't count for too much

function centre(points: { x: number; y: number; weight: number }[]) {
  const total = points.reduce((sum, p) => sum + p.weight, 0);
  const mean = (of: "x" | "y") => points.reduce((sum, p) => sum + p.weight * p[of], 0) / total;
  return { x: mean("x"), y: mean("y") };
}
