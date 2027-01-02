import { describe, expect, it } from "vitest";
import { performSong, RANGE } from "../../test/perform.ts";
import { addExercise } from "../music/exercises.ts";
import { BUILT_IN } from "../songs/builtin.ts";
import { practiseNext } from "./next.ts";
import { lineScores, nextInSong } from "./songs.ts";
import { coach } from "./tips.ts";

for (const song of BUILT_IN) addExercise(song);
const song = BUILT_IN.find((s) => s.id === "amazing-grace")!;
const { from, to } = song.lines[1]!;
/** Errors on the second line only. */
const badLine = song.times.map((_, i) => (i >= from && i < to ? (i % 2 ? 90 : -90) : 0));
const problems = (...sung: Parameters<typeof performSong>) => coach(performSong(...sung), RANGE).map((t) => t.problem);

describe("tips for songs", () => {
  it("finds nothing wrong with good singing, in every song and line", () => {
    for (const { id, lines } of BUILT_IN) for (const line of [undefined, ...lines.keys()]) expect(problems(id, {}, { line }), `${id} ${line}`).toEqual([]);
  });

  it("sends the singer to the hardest line, slowly", () => {
    const [tip, ...others] = coach(performSong(song.id, { cents: badLine }), RANGE);
    expect(others).toEqual([]);
    expect(tip).toMatchObject({ problem: "hard-line", next: { exercise: song.id, line: 1, slow: true } });
    expect(tip!.seen).toMatch(/^“that saved a wretch like me!” had 0 of 7 notes in tune\.$/);
  });

  it("offers the band in the singer's key", () => {
    const startingNote = 54;
    for (const line of [undefined, 2]) {
      const [tip] = coach(performSong(song.id, { semitones: -3 }, { line, startingNote }), RANGE);
      expect(tip).toMatchObject({ problem: "wrong-key", next: { exercise: song.id, startingNote: 51 } });
      expect(tip!.next!.line).toBe(line);
      expect(tip!.seen).toBe("You sang it 3 semitones lower than the music.");
    }
  });

  it("notices flat singing, and high notes that go flat", () => {
    expect(problems(song.id, { cents: -40 })[0]).toBe("flat");
    const steps = song.steps.map((s) => s - Math.max(...song.steps));
    const [tip] = coach(performSong(song.id, { cents: steps.map((s) => (s >= -3 ? -70 : 0)) }, { startingNote: 54 }), RANGE);
    expect(tip).toMatchObject({ problem: "flat-top", next: { exercise: song.id, startingNote: 52 } });
  });

  it("notices who is behind or ahead, but only if the headphones have been measured", () => {
    expect(problems(song.id, { late: 0.3 })).toEqual(["behind"]);
    expect(problems(song.id, { late: -0.25 })).toEqual(["ahead"]);
    const take = performSong(song.id, { late: 0.3 });
    delete take.result.late;
    expect(coach(take, RANGE)).toEqual([]);
  });

  it("lets a swallowed syllable pass, but not a missing note", () => {
    const leaveOut = (n: number) => problems("happy-birthday", { cents: [0, 1, 2, 3, 4, 5].map((i) => (i === n ? null : 0)) }, { line: 0 });
    expect(leaveOut(1)).toEqual([]); // the "py" of "happy"
    expect(leaveOut(2)).toEqual(["missed"]);
  });

  it("says nothing about sliding, which many styles do on purpose", () => {
    expect(problems(song.id, { slide: 0.35 }, { line: 0 })).not.toContain("slides");
  });
});

describe("working on a song", () => {
  const bad = performSong(song.id, { cents: badLine });
  const line = (n: number, how = {}, slow = false) => performSong(song.id, how, { line: n, slow });

  it("remembers how each line went last time", () => {
    expect(lineScores(song, [])).toEqual([null, null, null, null]);
    expect(lineScores(song, [bad])).toEqual([{ right: 9, all: 9 }, { right: 0, all: 7 }, { right: 9, all: 9 }, { right: 7, all: 7 }]);
    expect(lineScores(song, [bad, line(1)])[1]).toEqual({ right: 7, all: 7 });
    const short = { ...bad, result: { ...bad.result, notes: bad.result.notes.slice(0, 12) } }; // stopped in the second line
    expect(lineScores(song, [short])).toEqual([{ right: 9, all: 9 }, null, null, null]);
  });

  it("goes from slow to full speed, to the other hard lines, and back to the whole song", () => {
    expect(nextInSong(song, line(1, {}, true), [bad])!.next).toMatchObject({ line: 1, slow: false });
    expect(nextInSong(song, line(0), [bad])!.next).toMatchObject({ line: 1, slow: false });
    const whole = nextInSong(song, line(1), [bad])!.next;
    expect([whole.exercise, whole.line]).toEqual([song.id, undefined]);
    expect(nextInSong(song, performSong(song.id), [])).toBeNull();
  });

  it("counts problems from songs as habits, which exercises can help with", () => {
    const flat = performSong(song.id, { cents: -45 }, { line: 0 });
    expect(practiseNext([flat, flat], RANGE)).toMatchObject({ next: { exercise: "hold" }, why: "You sang flat in 2 of your last 2 takes." });
  });
});
