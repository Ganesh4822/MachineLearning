import { describe, expect, it } from "vitest";
import { EXERCISES, targetsFor, type Target } from "../music/exercises.ts";
import { sing } from "../../test/singer.ts";
import { scoreTake, type PitchFrame } from "./score.ts";
import { describeNote, summarise } from "./summary.ts";

const tune = (id: string, start = 60) => targetsFor(EXERCISES.find((e) => e.id === id)!, start);

const centsOf = (frames: PitchFrame[], targets: Target[]) => scoreTake(frames, targets).notes.map((n) => n.cents);
const expectCents = (actual: (number | null)[], expected: (number | null)[], within = 8) => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((c, i) => {
    const e = expected[i]!;
    if (e === null) expect(c, `note ${i + 1}`).toBeNull();
    else {
      expect(c, `note ${i + 1}`).not.toBeNull();
      expect(Math.abs(c! - e), `note ${i + 1}: got ${c}, expected ${e}`).toBeLessThanOrEqual(within);
    }
  });
};

describe("scoring", () => {
  it("calls good singing in tune, on every exercise", () => {
    for (const { id } of EXERCISES) {
      const result = scoreTake(sing(tune(id)), tune(id));
      expect(result.notes.map((n) => n.verdict)).toEqual(tune(id).map(() => "in-tune"));
      expect(result.octaves).toBe(0);
    }
  });

  it("measures each note's own error", () => {
    const targets = tune("five-notes");
    const errors = [0, -30, 40, -55, 20, 0, -80, 35, -15];
    const result = scoreTake(sing(targets, { cents: errors }), targets);
    expectCents(result.notes.map((n) => n.cents), errors);
    expect(result.notes.map((n) => n.verdict)).toEqual(["in-tune", "slightly-off", "slightly-off", "off", "in-tune", "in-tune", "off", "slightly-off", "in-tune"]);
  });

  it("shows singing flat on purpose as flat", () => {
    const targets = tune("three-notes");
    const result = scoreTake(sing(targets, { cents: -40 }), targets);
    expectCents(result.notes.map((n) => n.cents), [-40, -40, -40, -40, -40]);
    expect(summarise(result)).toEqual({ headline: "0 of 5 notes in tune", detail: null });
  });

  it("is not fooled by late or slow singing", () => {
    const errors = [10, -20, 30, 0, -40, 15, 0, 25, -10];
    const targets = tune("five-notes");
    for (const late of [-0.1, 0.2, 0.5, 0.9]) expectCents(centsOf(sing(targets, { cents: errors, late }), targets), errors);
    for (const slower of [0.93, 1.08, 1.15]) expectCents(centsOf(sing(targets, { cents: errors, slower }), targets), errors, 10);
  });

  it("is not fooled by a pause in the middle", () => {
    const targets = tune("three-notes");
    const errors = [20, -30, 40, -20, 0];
    for (const pause of [0.3, 0.6]) expectCents(centsOf(sing(targets, { cents: errors, pause }), targets), errors, 12);
  });

  it("copes with slides, wide vibrato and breaths", () => {
    const targets = tune("chord");
    expectCents(centsOf(sing(targets, { cents: -30, slide: 0.2, vibrato: 60, gaps: 0.2 }), targets), [-30, -30, -30, -30, -30], 15);
  });

  it("hears the middle of a wide vibrato, wherever in the wave a note begins", () => {
    const targets = tune("five-notes");
    const errors = [0, -30, 40, -55, 20, 0, -80, 35, -15];
    for (const late of [0, 0.04, 0.08, 0.12, 0.16]) expectCents(centsOf(sing(targets, { cents: errors, vibrato: 95, late }), targets), errors);
  });

  it("accepts singing in another octave", () => {
    const targets = tune("three-notes");
    for (const octaves of [-1, 1]) {
      const result = scoreTake(sing(targets, { semitones: octaves * 12, cents: 10 }), targets);
      expect(result.octaves).toBe(octaves);
      expectCents(result.notes.map((n) => n.cents), [10, 10, 10, 10, 10]);
    }
    expect(summarise(scoreTake(sing(targets, { semitones: -12 }), targets)).detail).toMatch(/an octave lower/);
  });

  it("tells the right tune from the wrong starting note apart from singing out of tune", () => {
    const targets = tune("five-notes");
    for (const semitones of [2, -1, -3]) expectCents(centsOf(sing(targets, { semitones }), targets), targets.map(() => semitones * 100));
  });

  it("names the note that was sung instead", () => {
    const targets = tune("three-notes");
    // Stays on D when the tune goes up to E, with no breath in between.
    const short = scoreTake(sing(targets, { cents: [0, 0, -200, 0, 0], gaps: 0, slide: 0 }), targets);
    expectCents(short.notes.map((n) => n.cents), [0, 0, -200, 0, 0], 12);
    expect(describeNote(short.notes[2]!)).toBe("Sang D4, not E4");
    // Drones on C throughout.
    const droned = sing(targets, { cents: [0, -200, -400, -200, 0], gaps: 0, slide: 0 });
    expectCents(centsOf(droned, targets), [0, -200, -400, -200, 0], 12);
  });

  it("marks notes that were left out, without blaming the others", () => {
    const targets = tune("three-notes");
    const result = scoreTake(sing(targets, { cents: [0, 0, null, 0, 0] }), targets);
    expectCents(result.notes.map((n) => n.cents), [0, 0, null, 0, 0]);
    expect(summarise(result).headline).toBe("4 of 5 notes in tune");
    expectCents(centsOf(sing(targets, { cents: [0, 0, null, null, null] }), targets), [0, 0, null, null, null]);
  });

  it("scores tunes with rests in them", () => {
    const targets = tune("short-notes");
    const errors = [0, -30, 40, -20, 10];
    for (const late of [0, 0.3]) expectCents(centsOf(sing(targets, { cents: errors, late }), targets), errors);
  });

  it("knows when each note was really sung", () => {
    const targets = tune("five-notes");
    const { notes } = scoreTake(sing(targets, { late: 0.2, slower: 1.05, slide: 0 }), targets);
    notes.forEach(({ target, sung }, i) => {
      expect(Math.abs(sung!.start - (target.start * 1.05 + 0.2)), `start of note ${i + 1}`).toBeLessThanOrEqual(0.08);
      expect(Math.abs(sung!.end - (target.end * 1.05 + 0.2)), `end of note ${i + 1}`).toBeLessThanOrEqual(0.08);
    });
    expect(scoreTake(sing(targets, { cents: [0, 0, 0, null, 0, 0, 0, 0, 0] }), targets).notes[3]!.sung).toBeNull();
  });

  it("says so when nothing was sung", () => {
    const targets = tune("three-notes");
    const silence = sing(targets, { cents: [null, null, null, null, null] });
    expect(scoreTake(silence, targets).notes.every((n) => n.verdict === "missed")).toBe(true);
    expect(summarise(scoreTake([], targets)).headline).toMatch(/couldn’t hear/);
  });

  it("ignores a few wild readings", () => {
    const targets = tune("five-notes");
    const frames = sing(targets, { cents: 12 }).map((f, i) => (f.midi !== null && i % 11 === 0 ? { ...f, midi: f.midi - 12 } : f));
    expectCents(centsOf(frames, targets), targets.map(() => 12), 10);
  });
});
