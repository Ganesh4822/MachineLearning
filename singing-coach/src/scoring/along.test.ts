import { describe, expect, it } from "vitest";
import { sing, type Singer } from "../../test/singer.ts";
import { targetsFor, type Target } from "../music/exercises.ts";
import { BUILT_IN } from "../songs/builtin.ts";
import { scoreAlong } from "./along.ts";

const song = BUILT_IN.find((s) => s.id === "amazing-grace")!;
const targets = targetsFor(song, 50);
const judge = (how: Singer, tune: Target[] = targets, lines = song.lines) => scoreAlong(sing(tune, how), tune, lines).result;
const verdicts = (how: Singer) => new Set(judge(how).notes.map((n) => n.verdict));
const cents = (how: Singer) => judge(how).notes.map((n) => n.cents);

/** As if only some notes were sung differently. */
const only = (from: number, to: number, error: number | null, others: number | null = 0) => targets.map((_, i) => (i >= from && i < to ? error : others));

describe("judging someone who sings along", () => {
  it("calls good singing in tune, in every built-in song and at both speeds", () => {
    for (const song of BUILT_IN)
      for (const slow of [false, true]) {
        const tune = targetsFor(song, 50, slow);
        const { notes, octaves, late } = judge({}, tune, song.lines);
        expect(notes.filter((n) => n.verdict !== "in-tune"), song.name).toEqual([]);
        expect(octaves).toBe(0);
        expect(Math.abs(late!)).toBeLessThan(0.08);
      }
  });

  it("measures each note's own error", () => {
    const errors = targets.map((_, i) => [0, -35, 45, 15, -60, 30, 0, -20][i % 8]!);
    judge({ cents: errors }).notes.forEach((n, i) => expect(Math.abs(n.cents! - errors[i]!), `note ${i + 1}: heard ${n.cents}, sang ${errors[i]}`).toBeLessThanOrEqual(12));
  });

  it("forgives singing behind or ahead of the music, but notices", () => {
    for (const late of [0.3, -0.2]) {
      expect(verdicts({ late })).toEqual(new Set(["in-tune"]));
      expect(Math.abs(judge({ late }).late! - late)).toBeLessThan(0.08);
    }
  });

  it("copes with one line that comes in late", () => {
    const dragged = targets.map((t, i) => (i >= 9 && i < 16 ? { ...t, start: t.start + 0.3, end: t.end + 0.3 } : t));
    const { notes, late } = scoreAlong(sing(dragged), targets, song.lines).result;
    expect(notes.filter((n) => n.verdict === "in-tune").length).toBeGreaterThanOrEqual(31);
    expect(late).toBeLessThan(0.1); // most of it was on time
  });

  it("accepts another octave, even for one line, and moves that line to where it can be compared", () => {
    expect(judge({ semitones: -12 }).octaves).toBe(-1);
    expect(verdicts({ semitones: -12 })).toEqual(new Set(["in-tune"]));
    const { from, to } = song.lines[2]!;
    const { result, frames } = scoreAlong(sing(targets, { cents: only(from, to, -1200) }), targets, song.lines);
    expect(result.octaves).toBe(0);
    expect(result.notes.every((n) => n.verdict === "in-tune")).toBe(true);
    const inLine = frames.filter((f) => f.midi !== null && f.time > targets[from]!.start + 0.3 && f.time < targets[to - 1]!.end);
    expect(Math.min(...inLine.map((f) => f.midi!))).toBeGreaterThan(48);
  });

  it("doesn't mistake another key for the right one", () => {
    expect(cents({ semitones: -3 }).every((c) => Math.abs(c! + 300) < 15)).toBe(true);
  });

  it("marks notes that were left out, without blaming the others", () => {
    const { notes } = judge({ cents: only(9, 13, null) });
    expect(notes.map((n, i) => (n.verdict === "missed" ? i : -1)).filter((i) => i >= 0)).toEqual([9, 10, 11, 12]);
    expect(notes.filter((n) => n.verdict === "in-tune")).toHaveLength(28);
  });

  it("isn't confused by humming along with the band in a long break", () => {
    const tune: Target[] = [0, 2, 4, 2].flatMap((step, i) => [{ midi: 50 + step, start: i, end: i + 1 }, { midi: 50 + step, start: 20 + i, end: 21 + i }]).sort((a, b) => a.start - b.start);
    const frames = sing(tune).map((f) => (f.time > 6 && f.time < 18 ? { ...f, midi: 57 } : f));
    expect(scoreAlong(frames, tune, [{ from: 0, to: 4 }, { from: 4, to: 8 }]).result.notes.map((n) => n.verdict)).toEqual(Array(8).fill("in-tune"));
  });

  it("gives quick notes twice the room", () => {
    const quick: Target[] = Array.from({ length: 24 }, (_, i) => ({ midi: 50 + [0, 2, 4, 5, 4, 2][i % 6]!, start: i * 0.24, end: i * 0.24 + 0.24 }));
    const all = [{ from: 0, to: 24 }];
    const share = (error: number) => scoreAlong(sing(quick, { cents: error, slide: 0.04, gaps: 0 }), quick, all).result.notes.filter((n) => n.verdict === "in-tune").length / 24;
    expect(share(0)).toBe(1);
    expect(share(38)).toBeGreaterThan(0.9);
    expect(share(75)).toBeLessThan(0.1);
  });

  it("hears nothing in silence", () => {
    const { notes, octaves } = judge({ cents: targets.map(() => null) });
    expect([new Set(notes.map((n) => n.verdict)), octaves]).toEqual([new Set(["missed"]), 0]);
  });

  it("is quick, even for a long song", () => {
    const long: Target[] = Array.from({ length: 600 }, (_, i) => ({ midi: 50 + ((i * 7) % 12), start: i * 0.4, end: i * 0.4 + 0.4 }));
    const frames = sing(long);
    const began = performance.now();
    scoreAlong(frames, long, Array.from({ length: 60 }, (_, i) => ({ from: i * 10, to: i * 10 + 10 })));
    expect(performance.now() - began).toBeLessThan(1500);
  });
});
