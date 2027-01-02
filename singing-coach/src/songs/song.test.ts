import { describe, expect, it } from "vitest";
import { midiFile, type Track } from "../../test/midi.ts";
import { defaultStartingNote, fitsRange, startingNoteLimits, targetsFor } from "../music/exercises.ts";
import { BUILT_IN } from "./builtin.ts";
import { nameOfLine, newSong, NoTune, readSong, type Song } from "./song.ts";

type Notes = [midi: number, start: number, length: number][];
/** Notes one after the other, a beat each. */
const steps = (pitches: number[], from = 0): Notes => pitches.map((midi, i) => [midi, from + i, 1]);
const TUNE = steps([60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 62, 60]);
const CHORDS: Notes = [0, 4, 8, 12].flatMap((start) => [48, 52, 55].map((midi): Notes[number] => [midi, start, 4]));
const BASS: Notes = steps([36, 36, 43, 43, 36, 36, 43, 43, 36, 36, 43, 43, 36]);

const read = (tracks: Track[], name = "My song.mid"): Song => readSong(newSong(name, midiFile(tracks), 7));
const lines = (song: Song) => song.lines.map((_, i) => nameOfLine(song, i));
const tuneOf = (song: Song) => song.tunes.find((t) => t.part === song.tune)!.name;

describe("finding the tune in a file", () => {
  const band: Track[] = [{ name: "Piano", notes: CHORDS }, { name: "Bass", channel: 1, instrument: 33, notes: BASS }, { name: "Drums", channel: 9, notes: BASS }];

  it("goes by its name", () => {
    for (const name of ["Melody", "Vocals", "Lead vocal", "Chant", "Melodía"]) {
      const song = read([...band, { name, channel: 2, notes: TUNE }, { name: "Flute", channel: 3, instrument: 73, notes: TUNE.map(([m, s, l]) => [m + 7, s, l]) }]);
      expect([tuneOf(song), song.guessed]).toEqual([name, false]);
    }
  });

  it("goes by the words, even if something else has a better name", () => {
    const words = TUNE.map(([, start], i): [number, string] => [start + 0.02, `la${i % 4 === 3 ? " " : ""}`]);
    const song = read([{ name: "Words", words }, { name: "Strings", notes: TUNE }, { name: "Lead guitar", channel: 1, notes: TUNE.map(([m, s, l]) => [m + 3, s + 0.5, l / 2]) }]);
    expect([tuneOf(song), song.guessed]).toEqual(["Strings", false]);
  });

  it("goes by the notes if it has to, and admits that it's a guess", () => {
    const song = read([...band.map((t) => ({ ...t, name: "" })), { channel: 4, instrument: 73, notes: TUNE }]);
    expect([tuneOf(song), song.guessed]).toEqual(["Flute", true]);
    expect(song.steps).toEqual([0, 2, 4, 5, 7, 5, 4, 2, 0, 2, 4, 2, 0]);
  });

  it("can use another part instead, which makes it another song", () => {
    const saved = newSong("x.mid", midiFile([...band, { name: "Melody", channel: 2, notes: TUNE }, { name: "Flute", channel: 3, instrument: 73, notes: TUNE.map(([m, s, l]) => [m + 7, s, l]) }]), 7);
    const [usual, other] = [readSong(saved), readSong({ ...saved, tune: 4 })];
    expect([tuneOf(usual), tuneOf(other)]).toEqual(["Melody", "Flute"]);
    expect([usual.id, other.id]).toEqual(["song-7-3", "song-7-4"]);
  });

  it("tells parts apart that have the same name, or none", () => {
    const up = (by: number) => TUNE.map(([m, s, l]): Notes[number] => [m + by, s, l]);
    const song = read([{ name: "MIDI", instrument: 73, notes: TUNE }, { name: "MIDI", channel: 1, instrument: 56, notes: up(3) }, { channel: 2, instrument: 24, notes: up(4) }, { channel: 3, instrument: 25, notes: up(7) }]);
    expect(song.tunes.map((t) => t.name).sort()).toEqual(["Guitar", "Guitar 2", "MIDI: Brass", "MIDI: Flute"]);
  });

  it("says so if there's nothing to sing", () => {
    expect(() => read([band[2]!])).toThrow(NoTune);
    expect(() => read([{ name: "Nothing at all" }])).toThrow(NoTune);
  });

  it("leaves the tune to the singer", () => {
    const double: Track = { name: "Strings", channel: 5, notes: TUNE.map(([m, s, l]) => [m + 12, s, l]) };
    expect(read([...band, double, { name: "Melody", channel: 2, notes: TUNE }]).band.map((p) => p.name)).toEqual(["Piano", "Bass", "Drums"]);
  });
});

describe("the notes of the tune", () => {
  const notes = (tune: Notes) => {
    const { steps, times, written } = read([{ name: "Melody", notes: [...tune, ...steps8] }]);
    return tune.map((_, i) => [written + steps[i]!, times[i]!.start, times[i]!.end]);
  };
  const steps8 = steps([60, 62, 60, 62, 60, 62, 60, 62], 20);

  it("start at 0, and last until the next one if that comes soon", () => {
    expect(notes([[60, 4, 0.8], [62, 5, 1], [64, 8, 1]])).toEqual([[60, 0, 0.5], [62, 0.5, 1], [64, 2, 2.5]]);
  });

  it("are the top ones of chords", () => {
    expect(read([{ name: "Vocals", notes: [...TUNE, ...TUNE.map(([m, s, l]): Notes[number] => [m - 4, s, l])] }]).steps).toEqual(TUNE.map(([m]) => m - 60));
  });

  it("are kept when the file lets go of them early", () => {
    const short = TUNE.map(([m, s]): Notes[number] => [m, s, 0.2]); // a tenth of a second
    const { times } = read([{ name: "Melody", notes: [...short, [60, 15, 0.1]] }]);
    expect(times).toHaveLength(TUNE.length + 1);
    expect(times[1]!.start).toBeCloseTo(0.5);
    expect(times[1]!.end).toBeCloseTo(0.7); // long enough to sing
  });

  it("swallow ornaments that nobody could hit on purpose", () => {
    const ornament: Notes = [[60, 0, 1], [61, 1, 0.15], [62, 1.15, 0.85], [64, 2, 1]];
    expect(read([{ name: "Melody", notes: [...ornament, ...steps8] }]).times.slice(0, 3)).toEqual([{ start: 0, end: 0.5 }, { start: 0.5, end: 1 }, { start: 1, end: 1.5 }]);
  });
});

describe("lines and words", () => {
  const sung = (text: string[]): [number, string][] => text.map((t, i) => [i, t]);

  it("come from a karaoke file", () => {
    const words: [number, string][] = [[0, "@T*** The Song ***"], [0, "@TSomeone"], ...sung(["\\A", "ma", "zing ", "grace, ", "/how ", "sweet ", "the ", "sound", "\\that ", "saved ", "a ", "wretch ", "like"])];
    const song = read([{ name: "Words", words }, { name: "Melody", notes: TUNE }]);
    expect([song.name, song.about]).toEqual(["The Song", "Someone"]);
    expect(lines(song)).toEqual(["Amazing grace", "how sweet the sound", "that saved a wretch like"]);
    expect(song.words!.slice(0, 3).map((w) => w.trim())).toEqual(["A", "ma", "zing"]);
  });

  it("come from lyrics with hyphens and ends of lines", () => {
    const words: [number, string][] = [...sung(["A-", "ma-", "zing", "grace,\r", "how", "sweet", "the", "sound", "that", "saved", "a", "wretch", "like"]), [7.5, "\n"]];
    const song = read([{ words, lyrics: true }, { name: "Melody", channel: 1, notes: TUNE }]);
    expect(song.name).toBe("My song");
    expect(lines(song)).toEqual(["Amazing grace", "how sweet the sound", "that saved a wretch like"]);
  });

  it("keep a break whose first word has no note", () => {
    const words = sung(["one ", "two ", "three ", "four ", "five ", "six "]).concat([[5.6, "/lost "], [6, "seven "], [7, "eight "], [8, "nine "], [9, "ten "], [10, "eleven "]]);
    const gap = TUNE.filter(([, start]) => start !== 5).map(([m, s, l]): Notes[number] => [m, s, s === 4 ? 0.9 : l]);
    expect(lines(read([{ words }, { name: "Melody", channel: 1, notes: gap }]))[1]).toBe("seven eight nine ten eleven");
  });

  it("come from the rests if there are no words", () => {
    const song = read([{ name: "Melody", notes: [...steps([60, 62, 64, 62, 60]), ...steps([64, 65, 67, 65, 64], 8), ...steps([60, 62, 60], 16)] }]);
    expect(lines(song)).toEqual(["Line 1", "Line 2", "Line 3"]);
    expect(song.words).toBeNull();
  });

  it("are never too long to practise", () => {
    const song = read([{ name: "Melody", notes: steps(Array.from({ length: 80 }, (_, i) => 60 + (i % 5))) }]); // 40 seconds without a rest
    const lengths = song.lines.map(({ from, to }) => song.times[to - 1]!.end - song.times[from]!.start);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(10);
    expect(song.lines.map((l) => l.from)).toEqual([0, ...song.lines.slice(0, -1).map((l) => l.to)]);
  });

  it("leave a solo without words to the band", () => {
    const solo = steps([72, 74, 76, 74, 72], 20);
    const song = read([{ words: sung(Array(13).fill("la ")) }, { name: "Melody", channel: 1, notes: [...TUNE, ...solo] }]);
    expect(song.steps).toHaveLength(TUNE.length);
    expect(song.band.at(-1)!.notes.map((n) => n.midi)).toEqual([72, 74, 76, 74, 72]);
  });
});

describe("keys", () => {
  const [song] = BUILT_IN; // twelve semitones from its lowest to its highest note

  it("fit the singer", () => {
    for (const range of [{ low: 43, high: 62 }, { low: 57, high: 76 }]) {
      const notes = targetsFor(song!, defaultStartingNote(song!, range)).map((t) => t.midi);
      expect(Math.min(...notes)).toBeGreaterThanOrEqual(range.low);
      expect(Math.max(...notes)).toBeLessThanOrEqual(range.high);
    }
  });

  it("go over the range a little at both ends if a song is too wide for it", () => {
    const narrow = { low: 50, high: 57 };
    expect(fitsRange(song!, narrow)).toBe(false);
    const notes = targetsFor(song!, defaultStartingNote(song!, narrow)).map((t) => t.midi);
    expect([50 - Math.min(...notes), Math.max(...notes) - 57]).toEqual([3, 2]);
    const { lowest, highest } = startingNoteLimits(song!, narrow);
    expect(highest - lowest).toBeGreaterThan(6);
  });
});

describe("the built-in songs", () => {
  for (const song of BUILT_IN)
    it(`has notes, words and chords that go together: ${song.name}`, () => {
      expect(song.words!.filter((w) => w.trim()).length).toBeGreaterThan(song.times.length * 0.6);
      expect(lines(song).every((l) => !/^Line|_|-/.test(l))).toBe(true);
      // Most notes that begin with a chord belong to it, though old tunes like to lean on the ones next to it.
      // A beat too many or too few anywhere would spoil that from there on.
      const chords = song.band.find((p) => p.name === "Strings")!.notes;
      const together = song.times.flatMap(({ start }, i) => {
        const chord = chords.filter((c) => Math.abs(c.start - start) < 0.01).map((c) => c.midi % 12);
        return chord.length ? [chord.includes((song.written + song.steps[i]!) % 12)] : [];
      });
      expect(together.length).toBeGreaterThan(5);
      expect(together.filter(Boolean).length / together.length).toBeGreaterThan(0.65);
      // And the last one is sung while the last chord sounds.
      const last = Math.max(...chords.map((c) => c.start));
      expect(song.times.at(-1)!.end).toBeGreaterThan(last);
      expect(song.times.at(-1)!.end).toBeLessThanOrEqual(Math.max(...chords.map((c) => c.end)) + 0.01);
    });
});
