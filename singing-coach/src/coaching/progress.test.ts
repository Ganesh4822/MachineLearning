import { describe, expect, it } from "vitest";
import { EXERCISES } from "../music/exercises.ts";
import { ENOUGH_TAKES, distance, trendOf } from "./progress.ts";
import type { Performance } from "./tips.ts";

/** A take whose notes were all this many cents out. */
const take = (cents: number | null, exercise = "three-notes", slow = false) => {
  const notes = Array.from({ length: 5 }, () => ({ cents }));
  return { exercise, slow, startingNote: 60, shapes: [], result: { notes, octaves: 0 } } as unknown as Performance;
};

/** Ordinary ups and downs from one take to the next, in a fixed order so that the test always gives the same answer. */
const UPS_AND_DOWNS = [3, -6, 8, -2, -9, 5, 1, -4, 9, -7, 2, 6, -8, 4, -1, 7, -5, -3, 0, 8];
const takes = (level: (i: number) => number, n = 20) => Array.from({ length: n }, (_, i) => take(level(i) + UPS_AND_DOWNS[i % 20]!));

describe("progress", () => {
  it("measures how far off a take was, and doesn't let one wild note count for too much", () => {
    const result = (cents: (number | null)[]) => ({ notes: cents.map((c) => ({ cents: c })), octaves: 0 }) as unknown as Performance["result"];
    expect(distance(result([10, -20, 30, 0]))).toBe(15);
    expect(distance(result([0, -700]))).toBe(50);
    expect(distance(result([0, null]))).toBe(50);
  });

  it("says nothing until there are enough takes", () => {
    expect(trendOf([])).toBeNull();
    expect(trendOf(takes(() => 30, ENOUGH_TAKES - 1))).toBeNull();
    expect(trendOf(takes(() => 30, ENOUGH_TAKES))).not.toBeNull();
    expect(trendOf(EXERCISES.map((e) => take(30, e.id)))).toBeNull(); // one of each: nothing to compare
  });

  it("sees real improvement, and gives its size", () => {
    const trend = trendOf(takes((i) => 60 - 2 * i))!;
    expect(trend.sure).toBe("clear");
    expect(trend.before).toBeGreaterThan(50);
    expect(trend.now).toBeLessThan(30);
  });

  it("isn't taken in by ups and downs", () => {
    expect(trendOf(takes(() => 30))!.sure).toBe("no");
  });

  it("also sees it getting worse", () => {
    const trend = trendOf(takes((i) => 20 + 2 * i))!;
    expect(trend.sure).toBe("clear");
    expect(trend.now).toBeGreaterThan(trend.before);
  });

  it("doesn't mistake moving on to harder exercises for getting worse", () => {
    const easy = Array.from({ length: 12 }, (_, i) => take(20 + UPS_AND_DOWNS[i]!));
    const hard = Array.from({ length: 12 }, (_, i) => take(50 + UPS_AND_DOWNS[i]!, "octave"));
    expect(trendOf([...easy, ...hard])!.sure).toBe("no");
    const fast = Array.from({ length: 12 }, (_, i) => take(20 + UPS_AND_DOWNS[i]!, "octave", true));
    expect(trendOf([...fast, ...hard])!.sure).toBe("no");
  });
});
