import { describe, expect, it } from "vitest";
import { perform, RANGE } from "../../test/perform.ts";
import type { Singer } from "../../test/singer.ts";
import { EXERCISES, type Setup, type VoiceRange } from "../music/exercises.ts";
import { coach } from "./tips.ts";

const tips = (id: string, how: Singer, setup?: Partial<Setup>) => coach(perform(id, how, setup), RANGE);
const first = (id: string, how: Singer, setup?: Partial<Setup>) => tips(id, how, setup)[0];

describe("tips", () => {
  it("finds nothing wrong with good singing, on every exercise and at both speeds", () => {
    for (const { id } of EXERCISES) for (const slow of [false, true]) expect(tips(id, {}, { slow }), `${id} ${slow}`).toEqual([]);
  });

  it("tells flat and sharp from uneven", () => {
    expect(first("five-notes", { cents: -40 })).toMatchObject({ problem: "flat", title: "A little flat all the way through", seen: "Most notes were about 40 cents too low.", next: { exercise: "hold" } });
    expect(first("five-notes", { cents: 60 })).toMatchObject({ problem: "sharp", title: "Sharp all the way through" });
    expect(first("hold", { cents: -35 })).toMatchObject({ problem: "flat", title: "A little flat", next: null }); // it's already the exercise for that
    const uneven = first("five-notes", { cents: [40, -40, 45, -35, 40, -45, 35, -40, 40] });
    expect(uneven).toMatchObject({ problem: "uneven", next: { exercise: "five-notes", slow: true } });
    expect(uneven!.seen).toContain("some too high and some too low");
  });

  it("sends someone who is uneven at the slow speed to a shorter tune", () => {
    const cents = [40, -40, 45, -35, 40, -45, 35, -40, 40];
    expect(first("five-notes", { cents }, { slow: true })).toMatchObject({ problem: "uneven", next: { exercise: "three-notes", slow: true } });
  });

  it("notices the right tune from the wrong note", () => {
    for (const [semitones, words] of [[2, "2 semitones too high"], [-1, "1 semitone too low"]] as const) {
      const found = tips("five-notes", { semitones });
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ problem: "start", next: { exercise: "hold" } });
      expect(found[0]!.seen).toContain(words);
    }
    expect(first("hold", { semitones: 3 }, { startingNote: 60 })).toMatchObject({ problem: "start", seen: "You held D♯4, and the note was C4." });
  });

  it("stays at the singer's speed", () => {
    expect(first("five-notes", { cents: -45 }, { slow: true })!.next).toEqual({ exercise: "hold", slow: true });
    expect(first("five-notes", { cents: -45 })!.next).toEqual({ exercise: "hold", slow: false });
  });

  it("says nothing against singing in another octave", () => {
    expect(tips("five-notes", { semitones: -12 })).toEqual([]);
  });

  it("notices pitch that moves as the tune goes on, or as it goes up", () => {
    expect(first("five-notes", { cents: [0, -8, -15, -22, -30, -38, -45, -52, -60] })).toMatchObject({ problem: "sinking", next: { exercise: "home-note" } });
    expect(first("five-notes", { cents: [0, 8, 15, 22, 30, 38, 45, 52, 60] })).toMatchObject({ problem: "rising", next: { exercise: "home-note" } });
    const top = first("five-notes", { cents: [0, -15, -30, -42, -60, -42, -30, -15, 0] }, { startingNote: 60 });
    expect(top).toMatchObject({ problem: "flat-top", next: { exercise: "five-notes", startingNote: 57 } });
    expect(first("chord", { cents: [0, -35, -60, -35, 0] })).toMatchObject({ problem: "short-jumps", next: { exercise: "walk-jump" } });
  });

  it("picks out one or two wrong notes", () => {
    expect(first("five-notes", { cents: [0, 0, 0, -180, 0, 0, 0, 0, 0] })).toMatchObject({ problem: "wrong-notes", title: "One note to fix", seen: "The 4th note was about 180 cents too low.", next: { exercise: "five-notes", slow: true } });
  });

  it("explains notes that weren't sung", () => {
    const from = { startingNote: 55 };
    expect(first("three-notes", { cents: [0, 0, null, 0, 0] }, from)).toMatchObject({ problem: "missed", title: "One note went missing", seen: "It was the highest one.", next: { exercise: "three-notes", startingNote: 52 } });
    expect(first("five-notes", { cents: [0, 0, 0, 0, 0, null, 0, 0, 0] })).toMatchObject({ problem: "missed", seen: "I couldn’t hear it.", next: null });
    expect(tips("three-notes", { cents: [null, null, null, null, null] })).toEqual([]); // the screen already says nothing was heard
  });

  it("notices how notes were sung, not only their pitch", () => {
    expect(first("five-notes", { slide: 0.35 })).toMatchObject({ problem: "slides", next: { exercise: "short-notes" } });
    expect(first("hold", { wander: 60 })).toMatchObject({ problem: "unsteady" });
    expect(first("hold", { drift: -90 })).toMatchObject({ problem: "fading" });
    expect(first("hold", { drift: 90 })).toMatchObject({ problem: "climbing" });
    expect(first("five-notes", { slower: 0.7 })).toMatchObject({ problem: "rushing" });
  });

  it("doesn't mistake a wavering voice for sliding", () => {
    for (const late of [0, 0.1, 0.2, 0.3, 0.4, 0.5]) expect(tips("three-notes", { wander: 60, late }).map((t) => t.problem)).not.toContain("slides");
  });

  it("doesn't mistake vibrato for an unsteady voice", () => {
    for (const id of ["hold", "three-notes"]) expect(tips(id, { vibrato: 70 })).toEqual([]);
  });

  it("gives at most two tips, the biggest first, and never two for the same exercise", () => {
    // Sinks, slides and rushes.
    const found = tips("five-notes", { cents: [0, -8, -15, -22, -30, -38, -45, -52, -60], slide: 0.25, slower: 0.75 });
    expect(found).toHaveLength(2);
    expect(found[0]!.size).toBeGreaterThanOrEqual(found[1]!.size);
    expect(found[0]!.next!.exercise).not.toBe(found[1]!.next!.exercise);
    // Flat and wavering are both for "Hold one note".
    expect(tips("three-notes", { cents: -45, wander: 60 })).toHaveLength(1);
  });

  it("always has something to say when fewer than 8 in 10 notes were in tune", () => {
    const found = tips("three-notes", { cents: [0, -32, 0, -32, 0] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: "Close, but not all in tune" });
    expect(found[0]!.seen).toContain("mostly too low");
  });

  it("only suggests what the singer can reach", () => {
    const narrow: VoiceRange = { low: 60, high: 64 }; // too narrow for "There and back"
    const sinking = perform("three-notes", { cents: [0, -20, -40, -60, -80] }, { startingNote: 60 });
    expect(coach(sinking, RANGE)[0]).toMatchObject({ problem: "sinking", next: { exercise: "home-note" } });
    expect(coach(sinking, narrow)[0]).toMatchObject({ problem: "sinking", next: null });
    // The top was flat, but this is as low as the voice goes.
    const top = perform("five-notes", { cents: [0, -15, -30, -42, -60, -42, -30, -15, 0] }, { startingNote: 48 });
    expect(coach(top, RANGE)[0]).toMatchObject({ problem: "flat-top", next: null });
  });
});
