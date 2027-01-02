import { describe, expect, it } from "vitest";
import { midiFile, textEvent } from "../../test/midi.ts";
import { NotMidi, readMidi } from "./midi.ts";

const TUNE: [number, number, number][] = [[60, 0, 1], [62, 1, 1], [64, 2, 2]];
const times = (notes: { midi: number; start: number; end: number }[]) => notes.map((n) => [n.midi, n.start, n.end]);

describe("reading MIDI files", () => {
  it("reads notes, names and instruments, in seconds", () => {
    const { parts } = readMidi(midiFile([{ name: "Melody", instrument: 73, notes: TUNE }, { name: "Drums", channel: 9, notes: [[36, 0, 1]] }]));
    expect(parts.map((p) => [p.name, p.drums])).toEqual([["Melody", false], ["Drums", true]]);
    expect(times(parts[0]!.notes)).toEqual([[60, 0, 0.5], [62, 0.5, 1], [64, 1, 2]]);
    expect(parts[0]!.notes[0]!.instrument).toBe(73);
  });

  it("follows changes of tempo", () => {
    const halfSpeed: [number, ...number[]] = [2, 0xff, 0x51, 3, 0x0f, 0x42, 0x40]; // a second for each beat, from the third on
    const { parts, beats } = readMidi(midiFile([{ events: [halfSpeed] }, { notes: TUNE }]));
    expect(times(parts[0]!.notes)).toEqual([[60, 0, 0.5], [62, 0.5, 1], [64, 1, 3]]);
    expect(beats).toEqual([{ from: 0, length: 0.5 }, { from: 1, length: 1 }]);
  });

  it("knows that six eighths are two beats, not six", () => {
    expect(readMidi(midiFile([{ events: [[0, 0xff, 0x58, 4, 6, 3, 24, 8]], notes: TUNE }])).beats).toEqual([{ from: 0, length: 0.75 }]);
  });

  it("finds its place again after a message for one make of instrument", () => {
    const long = [0xf0, 0x81, 0x00, ...Array(127).fill(1), 0xf7]; // its length takes two bytes
    expect(times(readMidi(midiFile([{ events: [[0.5, ...long]], notes: TUNE }])).parts[0]!.notes)).toEqual([[60, 0, 0.5], [62, 0.5, 1], [64, 1, 2]]);
  });

  it("lets notes ring while the pedal is down", () => {
    const [note] = readMidi(midiFile([{ events: [[0, 0xb0, 64, 127], [3, 0xb0, 64, 0]], notes: [[60, 0, 1]] }])).parts[0]!.notes;
    expect([note!.end, note!.fades]).toEqual([0.5, 1.5]);
  });

  it("reads letters from before and after everyone agreed on how to write them", () => {
    const named = (bytes: number[]) => readMidi(midiFile([{ events: [[0, ...textEvent(3, "", bytes)]], notes: TUNE }])).parts[0]!.name;
    expect(named([0x4d, 0x65, 0x6c, 0x6f, 0x64, 0xed, 0x61])).toBe("Melodía"); // as Windows wrote it in the nineties
    expect(named([...new TextEncoder().encode("Mélodie")])).toBe("Mélodie");
  });

  it("keeps what it could read of a damaged file", () => {
    const whole = midiFile([{ notes: TUNE }, { channel: 1, notes: TUNE }]);
    expect(readMidi(whole.subarray(0, whole.length - 14)).parts.map((p) => p.notes.length)).toEqual([3, 2]);
    const nonsense = midiFile([{ notes: TUNE, events: [[3, 0xf8, 0xff, 0xff, 0xff, 0x7f, 0x90, 99, 99]] }]); // then a wait of months
    expect(Math.max(...readMidi(nonsense).parts[0]!.notes.map((n) => n.end))).toBeLessThan(3);
  });

  it("says so when a file is something else", () => {
    for (const other of [new Uint8Array(), new TextEncoder().encode("ID3 this is an MP3 with a song in it")]) expect(() => readMidi(other)).toThrow(NotMidi);
    expect(readMidi(midiFile([{ name: "Nothing" }])).parts).toEqual([]);
  });
});
