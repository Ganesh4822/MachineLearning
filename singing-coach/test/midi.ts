/** A track for a test file. Times and lengths are in beats. */
export interface Track {
  name?: string;
  channel?: number;
  /** Its number in General MIDI. */
  instrument?: number;
  notes?: [midi: number, start: number, length: number][];
  words?: [beat: number, text: string][];
  /** Mark the words as lyrics. Karaoke files have them as plain text. */
  lyrics?: boolean;
  /** Anything else, as raw bytes. */
  events?: [beat: number, ...bytes: number[]][];
}

const TICKS = 96; // to a beat

const number = (value: number): number[] => (value < 128 ? [value] : [...number(value >> 7).map((b) => b | 128), value & 127]);
const size = (value: number) => [value >> 24, value >> 16, value >> 8, value].map((b) => b & 255);
const letters = (text: string) => [...text].map((c) => c.charCodeAt(0));
export const textEvent = (type: number, text: string, bytes = [...new TextEncoder().encode(text)]) => [0xff, type, ...number(bytes.length), ...bytes];

/** A MIDI file, made from scratch. */
export function midiFile(tracks: Track[], { tempo = 120 } = {}): Uint8Array<ArrayBuffer> {
  const micros = Math.round(6e7 / tempo);
  const chunks = tracks.map(({ name, channel = 0, instrument, notes = [], words = [], lyrics, events = [] }, i) => {
    const all: [tick: number, bytes: number[]][] = [];
    const at = (beat: number, bytes: number[]) => all.push([Math.round(beat * TICKS), bytes]);
    if (i === 0) at(0, [0xff, 0x51, 3, micros >> 16, (micros >> 8) & 255, micros & 255]);
    if (name !== undefined) at(0, textEvent(3, name));
    if (instrument !== undefined) at(0, [0xc0 | channel, instrument]);
    for (const [beat, ...bytes] of events) at(beat, bytes);
    for (const [beat, text] of words) at(beat, textEvent(lyrics ? 5 : 1, text));
    for (const [midi, start, length] of notes) {
      at(start + length, [0x80 | channel, midi, 0]);
      at(start, [0x90 | channel, midi, 100]);
    }
    const order = all.map(([tick, bytes], n) => ({ tick, bytes, n })).sort((a, b) => a.tick - b.tick || Number(a.bytes[0]! >> 4 === 9) - Number(b.bytes[0]! >> 4 === 9) || a.n - b.n);
    const bytes = order.flatMap(({ tick, bytes }, n) => [...number(tick - (order[n - 1]?.tick ?? 0)), ...bytes]);
    bytes.push(0, 0xff, 0x2f, 0);
    return [...letters("MTrk"), ...size(bytes.length), ...bytes];
  });
  return Uint8Array.from([...letters("MThd"), ...size(6), 0, 1, 0, tracks.length, 0, TICKS, ...chunks.flat()]);
}
