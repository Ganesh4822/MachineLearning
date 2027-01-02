import { findExercise, type Exercise, type Line, type Setup } from "../music/exercises.ts";
import { median } from "../scoring/score.ts";
import { readMidi, type MidiFile, type MidiNote, type MidiPart, type MidiText } from "./midi.ts";

/** A song to sing along with: a long exercise, with words and a band. */
export interface Song extends Exercise {
  times: NonNullable<Exercise["times"]>;
  lines: Line[];
  /** The first note as written in the file, as a MIDI number. */
  written: number;
  /** What is sung on each note, or an empty string while a word goes on. Null if the file has no words. */
  words: string[] | null;
  /** Everyone but the singer, on the same clock as the tune. An intro comes before 0. */
  band: MidiPart[];
  /** The length of a beat at some moment, in seconds. */
  beatAt(time: number): number;
  /** The parts that could be the tune, the likeliest first, and the one that is being used. */
  tunes: { part: number; name: string }[];
  tune: number;
  /** Nothing in the file says which part is the tune, so it may be the wrong one. */
  guessed: boolean;
}

interface Syllable {
  time: number;
  text: string;
  /** The first of a new line. */
  first: boolean;
}

/** Instruments in General MIDI come in 16 families of 8. */
const FAMILIES = ["Piano", "Bells", "Organ", "Guitar", "Bass", "Solo strings", "Strings or choir", "Brass", "Saxophone or oboe", "Flute", "Synthesizer", "Soft synthesizer", "Synthesizer effect", "Folk instrument", "Percussion", "Sound effect"];
const family = (part: MidiPart) => median(part.notes.map((n) => n.instrument)) >> 3;
const [BASS, PERCUSSION] = [4, 14];

const TOGETHER = 0.03; // seconds; notes this close start at the same time
const HELD = 0.2; // files often let go of a note this much too early; people sing on until the next one
const SHORTEST = 0.12; // when the next note comes sooner than this, the first is an ornament, not something to sing by itself

/** One note at a time: the top one where several sound together. */
export function oneAtATime(notes: MidiNote[]): MidiNote[] {
  const line: MidiNote[] = [];
  for (const note of [...notes].sort((a, b) => a.start - b.start || b.midi - a.midi)) {
    const last = line.at(-1);
    if (last && note.midi < last.midi && (note.start < last.start + TOGETHER || note.end <= last.end + TOGETHER)) continue; // sounds below it
    if (last && note.start < last.start + TOGETHER) line.pop();
    else if (last) last.end = Math.min(last.end, note.start);
    line.push({ ...note });
  }
  line.forEach((note, i) => {
    const next = line[i + 1]?.start ?? Infinity;
    note.end = next - note.end < HELD ? next : Math.max(note.end, note.start + HELD);
  });
  // An ornament becomes the start of the note it leads to.
  return line.filter((note, i) => {
    if (note.end - note.start >= SHORTEST) return true;
    line[i + 1]!.start = note.start;
    return false;
  });
}

/** The words, if the file has any: either marked as such, or as the text of a karaoke file. */
function findWords(texts: MidiText[]): Syllable[] {
  const lyrics = texts.some((t) => t.lyric) ? texts.filter((t) => t.lyric) : texts;
  const tracks = [...new Set(lyrics.map((t) => t.track))].map((track) => lyrics.filter((t) => t.track === track));
  const [most = []] = tracks.sort((a, b) => b.length - a.length);
  const words: Syllable[] = [];
  let first = true;
  for (const { time, text } of most) {
    if (/^[@%]/.test(text)) continue; // notes about the file
    const clean = text.replace(/[\r\n\\/]/g, "");
    if (/^[\r\n\\/]/.test(text)) first = true;
    if (clean.trim()) {
      words.push({ time, text: clean, first });
      first = false;
    }
    if (/.[\r\n]$/.test(text)) first = true;
  }
  return words.length < 10 ? [] : words;
}

const ON_TIME = 0.08; // seconds between a word and its note

/** How well words and notes go together, from 0 to 1: the share of each that has a partner. */
function agreement(words: number[], notes: number[]): number {
  if (words.length === 0 || notes.length === 0) return 0;
  const paired = (from: number[], to: number[]) => {
    let i = 0;
    return from.filter((time) => {
      while (i < to.length && to[i]! < time - ON_TIME) i++;
      return i < to.length && to[i]! <= time + ON_TIME;
    }).length;
  };
  return (paired(words, notes) + paired(notes, words)) / (words.length + notes.length);
}

const NAMED = /melod|vocal|\bvoc|voice|voix|\bvoz|\bvox|\bchant|\bcant|gesang|stimme|\bsing|\bsop/i;
const IN_THE_BACK = /back|\bb\.?g|harm|choir|chor|[2-9]\s*$/i;

/** How likely this part is the sung tune. Above 1 there's real evidence for it: its name, or the words. */
function likelihood(part: MidiPart, loudest: number, words: number[], length: number): number {
  const line = oneAtATime(part.notes);
  if (part.drums || line.length < 8 || family(part) === BASS || family(part) >= PERCUSSION) return 0;
  const starts = line.map((n) => n.start);
  const share = (good: (n: MidiNote, i: number) => boolean) => line.filter(good).length / line.length;
  const between = (x: number, none: number, full: number) => Math.max(0, Math.min(1, (x - none) / (full - none)));

  const height = median(line.map((n) => n.midi));
  const alone = line.length / part.notes.length; // chords have many notes for each one of the line
  const steps = share((n, i) => i === 0 || Math.abs(n.midi - line[i - 1]!.midi) <= 4);
  const busy = new Set(line.flatMap((n) => [Math.floor(n.start / 2), Math.floor(n.end / 2)])).size / (length / 2);
  const gap = median(line.map((n, i) => (i === 0 ? 0.4 : n.start - line[i - 1]!.start)));
  const seen = new Set<string>();
  const repeats = share((_, i) => {
    const shape = line.slice(i, i + 8).map((n) => n.midi).join();
    return seen.has(shape) || !seen.add(shape);
  });
  const singable = alone * steps * between(height, 45, 57) * between(height, 91, 79) * between(busy, 0, 0.5) * between(gap, 0.08, 0.2) * between(repeats, 1, 0.5);
  const loud = median(part.notes.map((n) => n.loud)) / loudest;
  const named = NAMED.test(part.name) ? (IN_THE_BACK.test(part.name) ? 0.3 : 1) : 0;
  const sung = agreement(words, starts);
  return singable * (0.5 + Math.min(1, loud) / 2) + named + (sung > 0.5 ? sung * 2 : 0);
}

const LONGEST_LINE = 10; // seconds
const BREATH = 0.8; // a rest this long ends a line, unless the words go on
const LONGEST_REST = 2.5; // and this one always does

/** Split a stretch of the tune at its longest rests, until every piece is short enough to practise. */
function splitLine(notes: MidiNote[], line: Line, breath: number): Line[] {
  const { from, to } = line;
  const length = notes[to - 1]!.end - notes[from]!.start;
  let best = { at: 0, rest: -1 };
  for (let at = from + 1; at < to; at++) {
    const rest = notes[at]!.start - notes[at - 1]!.end;
    const held = notes[at - 1]!.end - notes[at - 1]!.start;
    if (rest >= breath) best = rest > best.rest ? { at, rest } : best;
    // Without a proper rest, a long note is the next best place to stop. Not near the ends, which would leave scraps.
    else if (length > LONGEST_LINE && at - from >= 3 && to - at >= 3 && rest + held / 10 > best.rest) best = { at, rest: rest + held / 10 };
  }
  if (best.at === 0) return [line];
  return [...splitLine(notes, { from, to: best.at }, breath), ...splitLine(notes, { from: best.at, to }, breath)];
}

/** Lines that are too short to practise join the one they are closest to. */
function joinScraps(notes: MidiNote[], lines: Line[]): Line[] {
  const joined = [...lines];
  const length = (a: Line, b = a) => notes[b.to - 1]!.end - notes[a.from]!.start;
  for (let i = 0; i < joined.length; i++) {
    const line = joined[i]!;
    if (line.to - line.from >= 3 && length(line) >= 1.5) continue;
    const neighbours = [i - 1, i].filter((a) => joined[a] && joined[a + 1] && length(joined[a]!, joined[a + 1]!) <= LONGEST_LINE);
    const rest = (a: number) => notes[joined[a + 1]!.from]!.start - notes[joined[a]!.to - 1]!.end;
    const [a] = neighbours.sort((x, y) => rest(x) - rest(y));
    if (a === undefined || rest(a) > LONGEST_REST) continue;
    joined.splice(a, 2, { from: joined[a]!.from, to: joined[a + 1]!.to });
    i = Math.max(-1, a - 1); // look at the new line again
  }
  return joined;
}

/** Put each syllable on its note. `firsts` are the notes that begin a new line. */
function placeWords(notes: MidiNote[], syllables: Syllable[]): { words: string[]; firsts: Set<number> } {
  const spaced = syllables.some((s) => /^\s|\s$/.test(s.text));
  const words = notes.map(() => "");
  const firsts = new Set<number>();
  let newLine = false;
  for (const { time, text, first } of syllables) {
    newLine ||= first;
    const after = notes.findIndex((n) => n.start > time);
    const before = (after < 0 ? notes.length : after) - 1;
    const near = [before, before + 1].filter((i) => notes[i] && Math.abs(notes[i].start - time) <= ON_TIME * 2);
    const on = near.sort((a, b) => Math.abs(notes[a]!.start - time) - Math.abs(notes[b]!.start - time))[0] ?? (notes[before] && time < notes[before].end ? before : undefined);
    if (on === undefined) continue; // not part of the tune: a title, or the backing singers
    // Some files mark the end of a word with a space, others the middle of one with a hyphen.
    words[on] += (newLine ? " " : "") + (spaced ? text : text.endsWith("-") ? text.slice(0, -1) : `${text} `);
    if (newLine) firsts.add(on);
    newLine = false;
  }
  return { words, firsts };
}

const shifted = (notes: MidiNote[], by: number): MidiNote[] => notes.map((n) => ({ ...n, start: n.start + by, end: n.end + by, fades: n.fades + by }));

/** Whether a part plays the tune too, maybe in another octave. The band leaves it to the singer. */
function doubles(part: MidiPart, tune: MidiNote[]): boolean {
  const shared = part.notes.filter((n) => tune.some((t) => Math.abs(t.start - n.start) < ON_TIME && (t.midi - n.midi) % 12 === 0)).length;
  return shared > part.notes.length * 0.7 && shared > tune.length * 0.3;
}

/** A name for each part. Where they have none, or the same one, the instrument helps, and after that a number. */
function named(parts: MidiPart[]): string[] {
  const instrument = (part: MidiPart) => FAMILIES[family(part)]!;
  const names = parts.map((p) => (!p.name ? instrument(p) : parts.some((other) => other !== p && other.name === p.name) ? `${p.name}: ${instrument(p)}` : p.name));
  return names.map((name, i) => {
    const before = names.slice(0, i).filter((other) => other === name).length;
    return before ? `${name} ${before + 1}` : name;
  });
}

export interface SongFile {
  id: string;
  /** Used if the file doesn't give a title. */
  name: string;
  file: MidiFile;
  /** Which part of the file is the tune. Left out, the likeliest one is used. */
  tune?: number;
}

export class NoTune extends Error {}

export function makeSong({ id, name, file, tune: chosen }: SongFile): Song {
  const syllables = findWords(file.texts);
  const loudest = Math.max(...file.parts.filter((p) => !p.drums).map((p) => median(p.notes.map((n) => n.loud))), 0.01);
  const length = file.parts.reduce((end, p) => p.notes.reduce((e, n) => Math.max(e, n.end), end), 0);
  const rated = file.parts
    .map((part, i) => ({ i, part, rate: likelihood(part, loudest, syllables.map((s) => s.time), length) }))
    .filter((r) => r.rate > 0)
    .sort((a, b) => b.rate - a.rate);
  if (rated.length === 0) throw new NoTune("There's nothing to sing in this file");
  const { i: tune, part, rate } = rated.find((r) => r.i === chosen) ?? rated[0]!;

  let notes = oneAtATime(part.notes);
  const matches = agreement(syllables.map((s) => s.time), notes.map((n) => n.start)) > 0.4;
  let { words, firsts } = placeWords(notes, matches ? syllables : []);
  const begins = [0, ...[...firsts].filter((i) => i > 0).sort((a, b) => a - b)];
  let lines = begins.map((from, i) => ({ from, to: begins[i + 1] ?? notes.length })).flatMap((line) => splitLine(notes, line, matches ? LONGEST_REST : BREATH));
  lines = joinScraps(notes, lines);

  // In a song with words, a line without any is a solo. The band plays it.
  const solos = matches ? lines.filter((l) => words.slice(l.from, l.to).every((w) => !w.trim())) : [];
  const solo = solos.flatMap((l) => notes.slice(l.from, l.to));
  if (solos.length > 0 && solos.length < lines.length) {
    const sung = lines.filter((l) => !solos.includes(l));
    words = sung.flatMap((l) => words.slice(l.from, l.to));
    notes = sung.flatMap((l) => notes.slice(l.from, l.to));
    let from = 0;
    lines = sung.map((l) => ({ from, to: (from += l.to - l.from) }));
  }

  const zero = notes[0]!.start;
  const first = notes[0]!.midi;
  const kept = new Set([...notes, ...solo].map((n) => `${n.midi} ${n.start}`));
  const below = part.notes.filter((n) => !kept.has(`${n.midi} ${n.start}`)); // harmony in the same part
  const others = file.parts.filter((p, i) => i !== tune && !doubles(p, notes));
  const band = [...others, { ...part, notes: [...solo, ...below] }].filter((p) => p.notes.length > 0).map((p) => ({ ...p, notes: shifted(p.notes, -zero) }));

  // Titles are often decorated: "*** traditional ***".
  const [title, by] = file.texts.filter((t) => /^@T/.test(t.text)).map((t) => t.text.slice(2).replace(/^[^\p{L}\p{N}'"(¿¡]+|[^\p{L}\p{N}'").!?]+$/gu, ""));
  const last = notes.at(-1)!.end - zero;
  return {
    id,
    name: title || name,
    about: by || `${Math.floor(last / 60)}:${String(Math.floor(last % 60)).padStart(2, "0")} of singing`,
    steps: notes.map((n) => n.midi - first),
    written: first,
    times: notes.map((n) => ({ start: n.start - zero, end: n.end - zero })),
    ...(file.key && { minor: file.key.minor, root: file.key.tonic - first }),
    words: matches ? words : null,
    lines,
    band,
    beatAt: (time) => file.beats.findLast((b) => b.from <= time + zero)?.length ?? file.beats[0]!.length,
    tunes: named(rated.map((r) => r.part)).map((name, n) => ({ part: rated[n]!.i, name })),
    tune,
    guessed: chosen === undefined && rate <= 1,
  };
}

/** Beats of music before the first note. */
export const LEAD = 4;

/** The length of a beat to count in with. People can't follow very quick or slow ones, so that may be two beats of the song, or half of one. */
export function countingBeat(song: Song, time: number, slower: number): number {
  let beat = song.beatAt(time) * slower;
  while (beat < 0.5) beat *= 2;
  while (beat > 1.1) beat /= 2;
  return beat;
}

export const findSong = (id: string): Song | undefined => {
  const found = findExercise(id);
  return found && "band" in found ? (found as Song) : undefined;
};

/** The words of a line without the comma after them, or its number if the song has none. */
export function nameOfLine({ words, lines }: Song, line: number): string {
  const { from, to } = lines[line]!;
  const text = (words ?? []).slice(from, to).join("").replace(/\s+/g, " ").replace(/[\s,;:.]+$/, "").trim();
  return text || `Line ${line + 1}`;
}

/** What to sing, or what a take is of: "Five-note scale, slow", or "Amazing Grace: “was blind, but now I see”". */
export function titleOf({ exercise: id, line, slow }: Setup): string {
  const song = line === undefined ? undefined : findSong(id);
  return `${findExercise(id)!.name}${song ? `: “${nameOfLine(song, line!)}”` : ""}${slow ? ", slow" : ""}`;
}

/** A song that the singer added. The whole file is kept, so that a better reader can make more of it some day. */
export interface SavedSong {
  /** When it was added, in milliseconds. Also its key in the database. */
  added: number;
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** Which part of the file is the tune, and whether that was only a guess. */
  tune: number;
  guessed: boolean;
}

/** A song that was added. Another part as its tune makes it another song, so that their takes aren't mixed up. */
export function readSong({ added, name, bytes, tune, guessed }: SavedSong): Song {
  return { ...makeSong({ id: `song-${added}-${tune}`, name, file: readMidi(bytes), tune }), guessed };
}

/** What to keep of a file with a song in it, with a guess at which part is the tune. Throws if there's nothing to sing. */
export function newSong(fileName: string, bytes: Uint8Array<ArrayBuffer>, added = Date.now()): SavedSong {
  const name = fileName.replace(/\.\w+$/, "").replaceAll("_", " ").trim() || "My song";
  const { tune, guessed } = makeSong({ id: "", name, file: readMidi(bytes) });
  return { added, name, bytes, tune, guessed };
}
