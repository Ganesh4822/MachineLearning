import { expect, it } from "vitest";
import { heldNotes } from "./held.ts";

const readings = (seconds: number, midi: (t: number) => number | null) =>
  Array.from({ length: Math.round(seconds / 0.016) }, (_, i) => ({ time: i * 0.016, midi: midi(i * 0.016) }));

it("finds the note held at the bottom of a slide, not the slide itself", () => {
  const slide = readings(4, (t) => (t < 2.5 ? 55 - t * 5 : 42.2 + 0.3 * Math.sin(t * 35)));
  expect(heldNotes(slide)).toEqual({ low: 42, high: 42 });
});

it("ignores squeaks, gaps and silence", () => {
  const voice = readings(3, (t) => (t < 1 ? 60 : t < 1.1 ? 84 : t < 1.3 ? null : 64));
  expect(heldNotes(voice)).toEqual({ low: 60, high: 64 });
  expect(heldNotes(readings(2, () => null))).toBeNull();
  expect(heldNotes([])).toBeNull();
});
