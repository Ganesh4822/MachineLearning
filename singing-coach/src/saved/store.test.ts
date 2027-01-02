import { afterEach, describe, expect, it, vi } from "vitest";
import { midiFile } from "../../test/midi.ts";
import { perform, performSong } from "../../test/perform.ts";
import { addExercise, removeExercise } from "../music/exercises.ts";
import { BUILT_IN } from "../songs/builtin.ts";
import { newSong, readSong } from "../songs/song.ts";
import { deleteAllTakes, deleteSong, deleteTake, lasting, loadSongs, loadTakes, openTake, recordingsToDrop, saveSong, saveTake, type SavedTake } from "./store.ts";

for (const song of BUILT_IN) addExercise(song);

const DAY = 24 * 60 * 60 * 1000;
const saved = (when: number, exercise = "three-notes"): SavedTake => ({ ...perform(exercise), when });
const sound = (take: SavedTake) => ({ samples: Float32Array.from([0, 0.5, -1, 2]), sampleRate: 48000, before: 0.15, frames: [{ time: 0, midi: 60 }], result: take.result, shapes: take.shapes });

describe("how long a browser keeps takes", () => {
  afterEach(() => void vi.unstubAllGlobals());

  function inBrowser({ safari = false, framed = false, homeScreen = false }) {
    const window = { ...(safari && { GestureEvent: class {} }) };
    vi.stubGlobal("window", Object.assign(window, { top: framed ? {} : window }));
    vi.stubGlobal("matchMedia", () => ({ matches: homeScreen }));
    return lasting();
  }

  it("warns about Safari's shorter memory", () => {
    expect(inBrowser({})).toBe("kept");
    expect(inBrowser({ framed: true })).toBe("kept");
    expect(inBrowser({ safari: true })).toBe("a-week");
    expect(inBrowser({ safari: true, homeScreen: true })).toBe("kept");
    expect(inBrowser({ safari: true, framed: true })).toBe("a-visit");
  });
});

// There is no browser database here, so this also covers browsers that don't allow one. The end-to-end tests use the real thing.
describe("saved takes, when the browser won't save them", () => {
  it("keeps them until the page is closed, oldest first", async () => {
    const [first, second] = [saved(1 * DAY), saved(2 * DAY, "hold")];
    await saveTake(second, sound(second));
    await saveTake(first, sound(first));
    expect(lasting()).toBe("until-closed");
    expect(await loadTakes()).toEqual([first, second]);

    const open = await openTake(first);
    expect(open.result).toEqual(first.result);
    expect([...open.samples].map((x) => Math.round(x * 1000) / 1000)).toEqual([0, 0.5, -1, 1]); // too loud is cut off, not wrapped round
    expect(open.frames).toEqual([{ time: 0, midi: 60 }]);

    await deleteTake(first.when);
    expect(await loadTakes()).toEqual([second]);
    expect((await openTake(first)).samples).toHaveLength(0);
    await deleteAllTakes();
    expect(await loadTakes()).toEqual([]);
  });
});

describe("saved songs", () => {
  const file = midiFile([{ name: "Melody", notes: [60, 62, 64, 65, 67, 65, 64, 62, 60, 62].map((midi, i) => [midi, i, 1]) }]);

  it("come back as they were, with their takes, and go away together", async () => {
    const saved = newSong("mine.mid", file, 5);
    const song = readSong(saved);
    await saveSong(saved);
    expect((await loadSongs()).map((s) => readSong(s).steps)).toEqual([song.steps]);

    addExercise(song);
    const [mine, other] = [{ ...performSong(song.id), when: 1 * DAY }, { ...performSong("twinkle", {}, { line: 2 }), when: 2 * DAY }];
    for (const take of [mine, other]) await saveTake(take, sound(take));
    expect(await loadTakes()).toEqual([mine, other]);

    removeExercise(song.id); // as long as a song hasn't been read, its takes wait
    expect(await loadTakes()).toEqual([other]);
    addExercise(song);
    await deleteSong(5);
    expect([await loadSongs(), await loadTakes()]).toEqual([[], [other]]);
    expect((await openTake(mine)).samples).toHaveLength(0);
    await deleteAllTakes();
  });

  it("don't show takes that no longer have the same notes", async () => {
    const take = { ...performSong("twinkle", {}, { line: 2 }), when: 3 * DAY };
    await saveTake({ ...take, line: 99 }, sound(take));
    await saveTake({ ...take, when: 4 * DAY, result: { ...take.result, notes: take.result.notes.slice(1) } }, sound(take));
    expect(await loadTakes()).toEqual([]);
    await deleteAllTakes();
  });
});

describe("which recordings to keep", () => {
  const takes = Array.from({ length: 60 }, (_, i) => ({ when: i, exercise: i % 2 ? "hold" : "chord" }));
  const all = takes.map((t) => t.when);

  it("drops the oldest, apart from the first of each exercise", () => {
    expect(recordingsToDrop(takes, all).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("keeps only the newest five whole songs, but lines like any other take", () => {
    const songs = Array.from({ length: 16 }, (_, i) => ({ when: i, exercise: "twinkle", ...(i % 2 && { line: i % 6 }) }));
    expect(recordingsToDrop(songs, songs.map((t) => t.when))).toEqual([0, 2, 4]);
  });

  it("drops nothing while there are few, or when they're already gone", () => {
    expect(recordingsToDrop(takes.slice(0, 50), all)).toEqual([]);
    expect(recordingsToDrop(takes, all.slice(10))).toEqual([]);
  });
});
