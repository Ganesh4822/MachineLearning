// Reads MIDI files. Karaoke files (.kar) are MIDI files too, with the words in them.
// Many on the web are slightly broken, so whatever could be read before the damage is kept.

export interface MidiNote {
  midi: number;
  /** In seconds from the start of the song. */
  start: number;
  /** When the key is let go. */
  end: number;
  /** When the sound stops, which is later if the pedal is down. */
  fades: number;
  /** From 0 to 1. */
  loud: number;
  /** The instrument's number in General MIDI, the list that nearly all files use. */
  instrument: number;
}

/** What one track plays on one channel: usually one instrument. */
export interface MidiPart {
  name: string;
  drums: boolean;
  /** From -1 (left) to 1 (right). */
  side: number;
  notes: MidiNote[];
}

export interface MidiText {
  time: number;
  text: string;
  track: number;
  /** Marked as words to sing. Karaoke files use plain text instead. */
  lyric: boolean;
}

export interface MidiFile {
  parts: MidiPart[];
  texts: MidiText[];
  /** The length of a beat, and when it changes. In order, starting at 0. */
  beats: { from: number; length: number }[];
  /** The note the key is named after (0 is C), if the file says. */
  key: { tonic: number; minor: boolean } | null;
}

export class NotMidi extends Error {}

type Event =
  | { tick: number; track: number; kind: "note"; channel: number; midi: number; velocity: number }
  | { tick: number; track: number; kind: "control"; channel: number; control: number; value: number }
  | { tick: number; track: number; kind: "instrument"; channel: number; value: number }
  | { tick: number; track: number; kind: "text"; type: number; bytes: Uint8Array }
  | { tick: number; track: number; kind: "tempo" | "time" | "key"; bytes: Uint8Array };

const [TEXT, TRACK_NAME, LYRIC] = [1, 3, 5];
const DRUMS = 9;
const CONTROL = { volume: 7, side: 10, expression: 11, pedal: 64 };

/** Nobody rests for this many beats. A longer wait means that the file is damaged from here on. */
const LONGEST_WAIT = 1000;

function readTrack(bytes: Uint8Array, track: number, ticksPerBeat: number): Event[] {
  const events: Event[] = [];
  let at = 0;
  let tick = 0;
  let running = 0;
  const next = () => {
    if (at >= bytes.length) throw new RangeError("The track ends in the middle of something");
    return bytes[at++]!;
  };
  const number = () => {
    for (let value = 0; ; ) {
      const byte = next();
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
  };
  try {
    while (at < bytes.length) {
      const wait = number();
      if (wait > LONGEST_WAIT * ticksPerBeat) throw new RangeError("A wait that can't be meant");
      tick += wait;
      let status = next();
      if (status < 0x80) {
        status = running; // the same kind of event as the last one
        at--;
      } else if (status < 0xf0) running = status;
      const channel = status & 15;
      const here = { tick, track };
      switch (status >> 4) {
        case 8:
        case 9: {
          const midi = next() & 127;
          const velocity = next() & 127;
          events.push({ ...here, kind: "note", channel, midi, velocity: status >> 4 === 9 ? velocity : 0 });
          break;
        }
        case 11:
          events.push({ ...here, kind: "control", channel, control: next() & 127, value: next() & 127 });
          break;
        case 12:
          events.push({ ...here, kind: "instrument", channel, value: next() & 127 });
          break;
        case 10:
        case 14:
          at += 2;
          break;
        case 13:
          at += 1;
          break;
        case 15: {
          if (status === 0xff) {
            const type = next();
            const length = number();
            const data = bytes.subarray(at, (at += length));
            if (type === TEXT || type === LYRIC || type === TRACK_NAME) events.push({ ...here, kind: "text", type, bytes: data });
            else if (type === 0x51 && length >= 3) events.push({ ...here, kind: "tempo", bytes: data });
            else if (type === 0x58 && length >= 2) events.push({ ...here, kind: "time", bytes: data });
            else if (type === 0x59 && length >= 2) events.push({ ...here, kind: "key", bytes: data });
            else if (type === 0x2f) return events;
          } else if (status === 0xf0 || status === 0xf7) {
            const length = number(); // this moves `at` too
            at += length;
          } else at += { 0xf1: 1, 0xf2: 2, 0xf3: 1 }[status] ?? 0;
          break;
        }
        default:
          throw new RangeError("An event without a kind");
      }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return events;
}

/** A file uses one way of writing letters throughout: the modern one, or the one Windows used in the nineties. */
function textReader(texts: Uint8Array[]): (bytes: Uint8Array) => string {
  let reader = new TextDecoder("utf-8", { fatal: true });
  try {
    for (const bytes of texts) reader.decode(bytes);
  } catch {
    reader = new TextDecoder("windows-1252");
  }
  return (bytes) => reader.decode(bytes).replaceAll("\0", "");
}

export function readMidi(data: Uint8Array): MidiFile {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const named = (at: number, name: string) => [...name].every((letter, i) => data[at + i] === letter.charCodeAt(0));
  // Some files have a wrapper around the real one, which then starts a little further on.
  const header = Array.from({ length: 64 }, (_, i) => i).find((at) => at + 14 <= data.length && named(at, "MThd"));
  if (header === undefined) throw new NotMidi("This isn't a MIDI file");
  const division = view.getInt16(header + 12);

  const events: Event[] = [];
  let tracks = 0;
  for (let at = header + 8 + view.getUint32(header + 4); at + 8 <= data.length; at += 8 + view.getUint32(at + 4))
    if (named(at, "MTrk")) for (const event of readTrack(data.subarray(at + 8, at + 8 + view.getUint32(at + 4)), tracks++, Math.abs(division))) events.push(event);
  // All tracks together in the order things happen. At the same moment, settings come before the notes they are for.
  events.sort((a, b) => a.tick - b.tick || Number(a.kind === "note") - Number(b.kind === "note"));

  const text = textReader(events.flatMap((e) => (e.kind === "text" ? [e.bytes] : [])));
  const names: string[] = [];
  const texts: MidiText[] = [];
  const parts = new Map<number, MidiPart>();
  const beats = [{ from: 0, length: 0.5 }];
  let key: MidiFile["key"] = null;
  const channels = Array.from({ length: 16 }, () => ({ volume: 100, expression: 127, side: 64, instrument: 0, pedal: false }));
  const sounding = new Map<number, MidiNote>(); // by track, channel and key
  const ringing = new Map<number, MidiNote>(); // let go, but the pedal is down

  // Usually a tick is a share of a beat, so its length follows the tempo. In a few files it's a fixed share of a second.
  let tickLength = division > 0 ? 0.5 / division : 1 / (-(division >> 8) * (division & 255));
  let quartersPerBeat = 1;
  let secondsPerQuarter = 0.5;
  let now = 0;
  let lastTick = 0;
  const newBeat = () => {
    const length = quartersPerBeat * secondsPerQuarter;
    if (beats.at(-1)!.from === now) beats.pop();
    beats.push({ from: now, length });
  };
  const loudness = (channel: number, velocity: number) => ((velocity * channels[channel]!.volume * channels[channel]!.expression) / 127 ** 3) ** 2;
  const velocities = new Map<MidiNote, number>();
  const stop = (from: Map<number, MidiNote>, id: number) => {
    const note = from.get(id);
    if (note) note.fades = now;
    from.delete(id);
  };

  for (const event of events) {
    now += (event.tick - lastTick) * tickLength;
    lastTick = event.tick;
    switch (event.kind) {
      case "note": {
        const { track, channel, midi, velocity } = event;
        const place = track * 16 + channel;
        const id = place * 128 + midi;
        const settings = channels[channel]!;
        const before = sounding.get(id);
        if (before) {
          before.end = before.fades = now;
          sounding.delete(id);
          if (settings.pedal && channel !== DRUMS) ringing.set(id, before);
        }
        if (velocity === 0) break;
        stop(ringing, id);
        const note = { midi, start: now, end: Infinity, fades: Infinity, loud: loudness(channel, velocity), instrument: settings.instrument };
        velocities.set(note, velocity);
        sounding.set(id, note);
        const part = parts.get(place) ?? { name: "", drums: channel === DRUMS, side: Math.max(-1, (settings.side - 64) / 63), notes: [] };
        part.notes.push(note);
        parts.set(place, part);
        break;
      }
      case "control": {
        const { channel, control, value } = event;
        const settings = channels[channel]!;
        if (control === CONTROL.side) settings.side = value;
        else if (control === CONTROL.pedal) {
          settings.pedal = value >= 64;
          if (!settings.pedal) for (const id of [...ringing.keys()]) if ((id >> 7) % 16 === channel) stop(ringing, id);
        } else if (control === CONTROL.volume || control === CONTROL.expression) {
          settings[control === CONTROL.volume ? "volume" : "expression"] = value;
          // Strings are often faded in from nothing. Use the loudest a note gets, so it isn't silent here.
          for (const [id, note] of sounding) if ((id >> 7) % 16 === channel) note.loud = Math.max(note.loud, loudness(channel, velocities.get(note)!));
        }
        break;
      }
      case "instrument":
        channels[event.channel]!.instrument = event.value;
        break;
      case "text": {
        const words = text(event.bytes);
        if (event.type === TRACK_NAME && !words.startsWith("@")) names[event.track] ??= words.trim(); // some karaoke files have the title here
        else texts.push({ time: now, text: words, track: event.track, lyric: event.type === LYRIC });
        break;
      }
      case "tempo":
        secondsPerQuarter = Math.max(0.05, ((event.bytes[0]! << 16) | (event.bytes[1]! << 8) | event.bytes[2]!) / 1e6);
        if (division > 0) tickLength = secondsPerQuarter / division;
        newBeat();
        break;
      case "time": {
        const [count, size] = [event.bytes[0]!, 4 / 2 ** event.bytes[1]!];
        quartersPerBeat = size * (size < 1 && count > 3 && count % 3 === 0 ? 3 : 1); // 6/8 is felt as two long beats
        newBeat();
        break;
      }
      case "key": {
        const minor = event.bytes[1] === 1;
        const sharps = (event.bytes[0]! << 24) >> 24; // negative for flats
        key ??= { tonic: (((sharps * 7 + (minor ? 9 : 0)) % 12) + 12) % 12, minor };
      }
    }
  }
  for (const note of [...sounding.values(), ...ringing.values()]) {
    note.end = Math.min(note.end, now);
    note.fades = now;
  }
  const found = [...parts].sort(([a], [b]) => a - b).map(([place, part]) => ({ ...part, name: names[place >> 4] ?? "" }));
  return { parts: found, texts, beats, key };
}
