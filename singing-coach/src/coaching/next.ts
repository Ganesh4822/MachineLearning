import { EXERCISES, fitsRange, startingNoteLimits, type Setup, type VoiceRange } from "../music/exercises.ts";
import { GOOD, coach, inTune, type Performance, type Problem } from "./tips.ts";

export interface Suggestion {
  next: Setup;
  why: string;
}

/** Each problem as a habit, to be followed by "in 3 of your last 6 takes". */
export const HABITS: Record<Problem, string> = {
  start: "You started on a different note",
  missed: "Notes went missing",
  flat: "You sang flat",
  sharp: "You sang sharp",
  sinking: "You sank as you went along",
  rising: "You crept up as you went along",
  "short-jumps": "Your jumps fell short",
  "long-jumps": "Your jumps went too far",
  "flat-top": "Your top notes went flat",
  "sharp-top": "Your top notes went sharp",
  "wrong-notes": "You had a note or two to fix",
  uneven: "Your notes landed unevenly",
  slides: "You slid into your notes",
  unsteady: "Your long notes wavered",
  fading: "Your long notes sank",
  climbing: "Your long notes crept up",
  rushing: "You rushed",
  "wrong-key": "You sang in another key than the band",
  behind: "You were behind the music",
  ahead: "You were ahead of the music",
  "hard-line": "One line gave you trouble",
};

const RECENT = 6;

export interface Habit {
  problem: Problem;
  /** In how many of the takes it came up, and the latest of them. */
  times: number;
  last: Performance;
  /** What to practise for it. */
  next: Setup;
}

/** Problems that came up in at least two of these takes, the biggest and most recent first. Takes are oldest first. */
export function habitsIn(takes: Performance[], range: VoiceRange): Habit[] {
  const habits = new Map<Problem, Habit & { weight: number }>();
  takes.toReversed().forEach((take, age) => {
    for (const { problem, size, next } of coach(take, range)) {
      // With nothing better to practise, go back to what was being sung.
      const { exercise, startingNote, slow, line } = take;
      const habit = habits.get(problem) ?? { problem, times: 0, weight: 0, last: take, next: next ?? { exercise, startingNote, slow, ...(line !== undefined && { line }) } };
      habits.set(problem, { ...habit, times: habit.times + 1, weight: habit.weight + size * 0.8 ** age });
    }
  });
  return [...habits.values()].filter((h) => h.times >= 2).sort((a, b) => b.weight - a.weight);
}

/** What to practise next: whatever keeps coming up, or failing that the next step up. Takes are oldest first. */
export function practiseNext(takes: Performance[], range: VoiceRange): Suggestion {
  const recent = takes.slice(-RECENT);
  // A problem is dealt with once the exercise for it goes well, or the tune it came up in does.
  const dealtWith = ({ last, next }: Habit) =>
    recent.slice(recent.lastIndexOf(last) + 1).some((t) => [next.exercise, last.exercise].includes(t.exercise) && coach(t, range).length === 0);
  const worst = habitsIn(recent, range).find((h) => !dealtWith(h));
  return worst ? { next: worst.next, why: `${HABITS[worst.problem]} in ${worst.times} of your last ${recent.length} takes.` } : nextStep(takes, range);
}

/** The easiest exercise that hasn't gone well at full speed yet. */
export function nextStep(takes: Performance[], range: VoiceRange): Suggestion {
  const reachable = EXERCISES.filter((e) => fitsRange(e, range));
  for (const { id, steps } of reachable) {
    const sung = takes.filter((t) => t.exercise === id);
    const best = Math.max(...sung.filter((t) => !t.slow).map((t) => inTune(t.result))); // -Infinity if there are none
    if (best >= steps.length * GOOD) continue;
    const next = { exercise: id, slow: false };
    if (takes.length === 0) return { next, why: "A good place to start." };
    if (sung.length === 0) return { next, why: "You haven’t sung this one yet." };
    if (best < 0) return { next, why: "You’ve only sung this one slowly." };
    return { next, why: steps.length === 1 ? "You haven’t had this one in tune yet." : `Your best so far is ${best} of ${steps.length} notes in tune.` };
  }
  // Everything has gone well, so go back to the hardest one and start it a note higher than last time.
  const hardest = reachable.at(-1)!;
  const last = takes.findLast((t) => t.exercise === hardest.id)!;
  const { highest } = startingNoteLimits(hardest, range);
  return { next: { exercise: hardest.id, slow: false, startingNote: Math.min(highest, last.startingNote + 1) }, why: "You’ve had every exercise in tune. Try this one a little higher." };
}
