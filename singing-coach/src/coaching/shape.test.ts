import { describe, expect, it } from "vitest";
import { sing, type Singer } from "../../test/singer.ts";
import { findExercise, targetsFor } from "../music/exercises.ts";
import { scoreTake } from "../scoring/score.ts";
import { describeHeld, shapesOf } from "./shape.ts";

function shapes(id: string, how: Singer) {
  const targets = targetsFor(findExercise(id)!, 60);
  const frames = sing(targets, how);
  return shapesOf(frames, scoreTake(frames, targets));
}

const near = (actual: number, expected: number, within: number) => expect(Math.abs(actual - expected), `got ${actual}, expected ${expected}`).toBeLessThanOrEqual(within);

describe("how notes are sung", () => {
  it("times the slide into each note", () => {
    for (const shape of shapes("five-notes", { slide: 0 })) near(shape!.slide, 0, 0.05);
    // This singer climbs two semitones in 0.4 seconds, and has arrived once within half a semitone. On the way up,
    // the first half semitone still belongs to the note before.
    const wanted = [0.3, 0.2, 0.2, 0.3, 0.3];
    shapes("three-notes", { slide: 0.4, gaps: 0.1, vibrato: 0 }).forEach((shape, i) => near(shape!.slide, wanted[i]!, 0.04));
  });

  it("measures how far a held note drifts and wanders", () => {
    const only = (how: Singer) => shapes("hold", how)[0]!.held!;
    near(only({}).drift, 0, 5);
    near(only({ vibrato: 90 }).drift, 0, 10);
    near(only({}).wander, 0, 5);
    near(only({ drift: -80 }).drift, -75, 12); // the very start and end are left out
    near(only({ wander: 50 }).wander, 48, 8);
  });

  it("finds vibrato, and its speed", () => {
    const { vibrato } = shapes("hold", { vibrato: 50 })[0]!.held!;
    near(vibrato!.perSecond, 5.5, 0.3);
    near(vibrato!.cents, 48, 8);
    expect(shapes("hold", { vibrato: 0 })[0]!.held!.vibrato).toBeNull();
    expect(shapes("hold", { vibrato: 0, wander: 50 })[0]!.held!.vibrato).toBeNull();
  });

  it("measures steadiness only on long notes", () => {
    expect(shapes("five-notes", {}).map((s) => s!.held !== null)).toEqual([false, false, false, false, false, false, false, false, true]);
  });

  it("puts it in words", () => {
    expect(describeHeld(shapes("hold", { vibrato: 0, wander: 40 }))).toMatch(/^You held the long note within (3|4)\d cents either side\.$/);
    expect(describeHeld(shapes("hold", { vibrato: 0, drift: -80 }))).toMatch(/within (3|4)\d cents either side\.$/); // sinking isn't steady either
    expect(describeHeld(shapes("hold", { vibrato: 50 }))).toMatch(/with a vibrato of 5\.\d waves a second\.$/);
    expect(describeHeld(shapes("hold", { vibrato: 18 }))).toMatch(/within (1|2)\d cents either side\.$/); // too small to call vibrato, but not perfectly still
    expect(describeHeld(shapes("short-notes", {}))).toBeNull();
  });

  it("has nothing to say about a note that wasn't sung", () => {
    expect(shapes("three-notes", { cents: [0, 0, null, 0, 0] })[2]).toBeNull();
  });
});
