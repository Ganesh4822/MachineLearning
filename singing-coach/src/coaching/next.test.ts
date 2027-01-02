import { describe, expect, it } from "vitest";
import { perform, RANGE } from "../../test/perform.ts";
import { EXERCISES } from "../music/exercises.ts";
import { habitsIn, practiseNext } from "./next.ts";

describe("what to practise next", () => {
  it("starts with the easiest exercise, and moves on once it goes well", () => {
    expect(practiseNext([], RANGE)).toEqual({ next: { exercise: "hold", slow: false }, why: "A good place to start." });
    const takes = [perform("hold")];
    expect(practiseNext(takes, RANGE)).toEqual({ next: { exercise: "three-notes", slow: false }, why: "You haven’t sung this one yet." });
    takes.push(perform("three-notes", { cents: [0, 0, 60, 40, 0] }));
    expect(practiseNext(takes, RANGE)).toEqual({ next: { exercise: "three-notes", slow: false }, why: "Your best so far is 3 of 5 notes in tune." });
    takes.push(perform("three-notes"));
    expect(practiseNext(takes, RANGE).next).toEqual({ exercise: "short-notes", slow: false });
  });

  it("goes back to full speed once the slow speed goes well", () => {
    const slowly = perform("three-notes", {}, { slow: true });
    expect(practiseNext([perform("hold"), slowly], RANGE)).toEqual({ next: { exercise: "three-notes", slow: false }, why: "You’ve only sung this one slowly." });
    const before = perform("three-notes", { cents: [0, 50, -50, 45, 0] });
    expect(practiseNext([perform("hold"), before, slowly], RANGE)).toEqual({ next: { exercise: "three-notes", slow: false }, why: "Your best so far is 2 of 5 notes in tune." });
  });

  it("works on a problem that keeps coming up before moving on", () => {
    const flat = perform("three-notes", { cents: -45 });
    expect(practiseNext([perform("hold"), flat], RANGE).next.exercise).toBe("three-notes"); // once can be chance
    expect(practiseNext([flat, perform("hold"), flat], RANGE)).toEqual({ next: { exercise: "hold", slow: false }, why: "You sang flat in 2 of your last 3 takes." });
  });

  it("goes back to the tune once the exercise for the problem goes well", () => {
    const flat = perform("three-notes", { cents: -45 });
    expect(practiseNext([flat, flat, perform("hold", { cents: -45 })], RANGE).next.exercise).toBe("hold");
    expect(practiseNext([flat, flat, perform("hold")], RANGE).next.exercise).toBe("three-notes");
    expect(practiseNext([flat, flat, perform("hold"), perform("three-notes")], RANGE).next.exercise).toBe("short-notes"); // and then on, not back to holding notes
    expect(practiseNext([flat, flat, perform("hold"), flat], RANGE).next.exercise).toBe("hold"); // unless it comes up again
  });

  it("forgets a problem that stopped a while ago", () => {
    const flat = perform("three-notes", { cents: -45 });
    const good = Array.from({ length: 6 }, () => perform("three-notes"));
    expect(practiseNext([flat, flat, flat, ...good], RANGE).why).not.toContain("flat");
  });

  it("puts big, recent problems first", () => {
    const slides = perform("five-notes", { slide: 0.35 });
    const flat = perform("five-notes", { cents: -45 });
    expect(habitsIn([slides, slides, flat, flat], RANGE).map((h) => [h.problem, h.times])).toEqual([["flat", 2], ["slides", 2]]);
  });

  it("goes back to the hardest exercise, a little higher, when everything has gone well", () => {
    const takes = EXERCISES.map((e) => perform(e.id, {}, { startingNote: 55 }));
    expect(practiseNext(takes, RANGE).next).toEqual({ exercise: "scale", slow: false, startingNote: 56 });
    const highest = [...takes, perform("scale", {}, { startingNote: 60 })]; // as high as this voice goes
    expect(practiseNext(highest, RANGE).next).toEqual({ exercise: "scale", slow: false, startingNote: 60 });
  });

  it("leaves out exercises that are too wide for the voice", () => {
    const narrow = { low: 55, high: 62 };
    const takes = EXERCISES.map((e) => perform(e.id, {}, { startingNote: 55 }));
    expect(practiseNext(takes, narrow).next.exercise).toBe("chord");
  });
});
