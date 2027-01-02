import { describe, expect, it } from "vitest";
import { EXERCISES, beatLength, defaultStartingNote, fitsRange, startingNoteLimits, targetsFor, usesFlats } from "./exercises.ts";
import { hzToMidi, midiToHz, noteName } from "./notes.ts";

describe("notes", () => {
  it("names notes and converts to and from frequency", () => {
    expect(noteName(60)).toBe("C4");
    expect(noteName(69)).toBe("A4");
    expect(noteName(40)).toBe("E2");
    expect(noteName(59.6)).toBe("C4");
    expect(midiToHz(69)).toBe(440);
    expect(hzToMidi(261.6256)).toBeCloseTo(60, 3);
  });

  it("spells notes the way the key is normally written", () => {
    expect(noteName(70, false)).toBe("A♯4");
    expect(noteName(70, true)).toBe("B♭4");
    const major = EXERCISES.find((e) => e.id === "five-notes")!;
    const minor = EXERCISES.find((e) => e.id === "minor")!;
    expect(usesFlats(major, 53)).toBe(true); // F major has B♭
    expect(usesFlats(major, 50)).toBe(false); // D major has F♯
    expect(usesFlats(minor, 48)).toBe(true); // C minor has E♭
    expect(usesFlats(minor, 57)).toBe(false); // A minor has neither
  });
});

describe("exercises", () => {
  const ranges = [
    { low: 40, high: 64 }, // low voice, E2–E4
    { low: 57, high: 81 }, // high voice, A3–A5
    { low: 50, high: 62 }, // just an octave
  ];

  it("stays inside the singer's range at every allowed starting note", () => {
    for (const range of ranges)
      for (const exercise of EXERCISES) {
        expect(fitsRange(exercise, range)).toBe(true);
        const { lowest, highest } = startingNoteLimits(exercise, range);
        for (const start of [lowest, defaultStartingNote(exercise, range), highest]) {
          const notes = targetsFor(exercise, start).map((t) => t.midi);
          expect(Math.min(...notes)).toBeGreaterThanOrEqual(range.low);
          expect(Math.max(...notes)).toBeLessThanOrEqual(range.high);
        }
      }
  });

  it("keeps the tune the same at the slow speed", () => {
    for (const exercise of EXERCISES) {
      const [usual, slow] = [targetsFor(exercise, 60), targetsFor(exercise, 60, true)];
      const ratio = beatLength(true) / beatLength(false);
      expect(slow.map((t) => t.midi)).toEqual(usual.map((t) => t.midi));
      slow.forEach((t, i) => expect(t.start).toBeCloseTo(usual[i]!.start * ratio));
    }
  });

  it("still gives a starting note when the exercise is wider than the range", () => {
    const narrow = { low: 50, high: 57 };
    const octave = EXERCISES.find((e) => e.id === "octave")!;
    expect(fitsRange(octave, narrow)).toBe(false);
    expect(defaultStartingNote(octave, narrow)).toBe(50);
  });

  it("leaves only the rests it means to, and never repeats a note back to back", () => {
    for (const exercise of EXERCISES) {
      const targets = targetsFor(exercise, 60);
      targets.slice(1).forEach((t, i) => {
        expect(t.start - targets[i]!.end).toBeCloseTo((exercise.rest ?? 0) * beatLength(false));
        expect(t.midi).not.toBe(targets[i]!.midi);
      });
    }
  });
});
