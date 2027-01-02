import type { MidiFile, MidiNote, MidiText } from "./midi.ts";
import { makeSong, type Song } from "./song.ts";

// Songs so old that anyone may use them. Each line has its notes, as letters with their octave and length in beats
// (one if left out), and below them a syllable for each note. "_" means that the syllable before it goes on.
// Chords are given for each bar, starting at the first full one. Two or three in a bar share it equally.

interface Sheet {
  id: string;
  name: string;
  about: string;
  key: [tonic: number, minor?: boolean];
  beatsPerBar: 3 | 4;
  beatsPerMinute: number;
  /** Beats sung before the first full bar. */
  pickup: number;
  lines: [notes: string, words: string][];
  chords: string;
}

const SHEETS: Sheet[] = [
  {
    id: "happy-birthday",
    name: "Happy Birthday",
    about: "Short, with one big jump",
    key: [5],
    beatsPerBar: 3,
    beatsPerMinute: 100,
    pickup: 1,
    lines: [
      ["C4:.75 C4:.25 D4 C4 F4 E4:2", "Hap- py birth- day to you,"],
      ["C4:.75 C4:.25 D4 C4 G4 F4:2", "hap- py birth- day to you,"],
      ["C4:.75 C4:.25 C5 A4 F4 E4 D4", "hap- py birth- day, dear sing- er,"],
      ["Bb4:.75 Bb4:.25 A4 F4 G4 F4:2", "hap- py birth- day to you!"],
    ],
    chords: "F | C | C7 | F | F | Bb | F F C7 | F",
  },
  {
    id: "twinkle",
    name: "Twinkle, Twinkle, Little Star",
    about: "The easiest one",
    key: [0],
    beatsPerBar: 4,
    beatsPerMinute: 100,
    pickup: 0,
    lines: [
      ["C4 C4 G4 G4 A4 A4 G4:2", "Twin- kle, twin- kle, lit- tle star,"],
      ["F4 F4 E4 E4 D4 D4 C4:2", "how I won- der what you are!"],
      ["G4 G4 F4 F4 E4 E4 D4:2", "Up a- bove the world so high,"],
      ["G4 G4 F4 F4 E4 E4 D4:2", "like a dia- mond in the sky."],
      ["C4 C4 G4 G4 A4 A4 G4:2", "Twin- kle, twin- kle, lit- tle star,"],
      ["F4 F4 E4 E4 D4 D4 C4:2", "how I won- der what you are!"],
    ],
    chords: "C | F C | F C | G7 C | C F | C G | C F | C G | C | F C | F C | G7 C",
  },
  {
    id: "amazing-grace",
    name: "Amazing Grace",
    about: "Slow, with long notes",
    key: [7],
    beatsPerBar: 3,
    beatsPerMinute: 84,
    pickup: 1,
    lines: [
      ["D4 G4:2 B4:.5 G4:.5 B4:2 A4 G4:2 E4 D4:2", "A- maz- ing _ grace, how sweet the sound"],
      ["D4 G4:2 B4:.5 G4:.5 B4:2 A4 D5:5", "that saved a _ wretch like me!"],
      ["B4 D5:2 B4:.5 G4:.5 B4:2 A4 G4:2 E4 D4:2", "I once was _ lost, but now am found,"],
      ["D4 G4:2 B4:.5 G4:.5 B4:2 A4 G4:5", "was blind, but _ now I see."],
    ],
    chords: "G | G | C | G | G | Em | D | D7 | G | G7 | C | G | Em | G G D7 | G | G",
  },
  {
    id: "auld-lang-syne",
    name: "Auld Lang Syne",
    about: "For the turn of the year",
    key: [5],
    beatsPerBar: 4,
    beatsPerMinute: 96,
    pickup: 1,
    lines: [
      ["C4 F4:1.5 F4:.5 F4 A4 G4:1.5 F4:.5 G4", "Should auld ac- quaint- ance be for- got,"],
      ["A4 F4:1.5 F4:.5 A4 C5 D5:3", "and nev- er brought to mind?"],
      ["D5 C5:1.5 A4:.5 A4 F4 G4:1.5 F4:.5 G4", "Should auld ac- quaint- ance be for- got,"],
      ["A4 F4:1.5 D4:.5 D4 C4 F4:3", "and days of auld lang syne?"],
      ["D5 C5:1.5 A4:.5 A4 F4 G4:1.5 F4:.5 G4", "For auld _ lang _ syne, my dear,"],
      ["D5 C5:1.5 A4:.5 A4 C5 D5:3", "for auld _ lang _ syne,"],
      ["D5 C5:1.5 A4:.5 A4 F4 G4:1.5 F4:.5 G4", "we'll take a cup of kind- ness yet"],
      ["A4 F4:1.5 D4:.5 D4 C4 F4:3", "for auld _ lang _ syne."],
    ],
    chords: "F | C7 | F | Bb | F | C7 | Bb C7 | F | F | C7 | F | Bb | F | C7 | Bb C7 | F",
  },
  {
    id: "greensleeves",
    name: "Greensleeves",
    about: "Minor, and it reaches high",
    key: [9, true],
    beatsPerBar: 3,
    beatsPerMinute: 126,
    pickup: 1,
    lines: [
      ["A4 C5:2 D5 E5:1.5 F5:.5 E5 D5:2 B4", "A- las, my love, you do me wrong"],
      ["G4:1.5 A4:.5 B4 C5:2 A4 A4:1.5 G#4:.5 A4 B4:2 G#4 E4:2", "to cast me off dis- cour- te- ous- ly _ _"],
      ["A4 C5:2 D5 E5:1.5 F5:.5 E5 D5:2 B4", "for I have loved you well and long,"],
      ["G4:1.5 A4:.5 B4 C5:1.5 B4:.5 A4 G#4:1.5 F#4:.5 G#4 A4:6", "de- light- ing in _ your com- _ pa- ny."],
      ["G5:3 G5:1.5 F#5:.5 E5 D5:2 B4", "Green- sleeves was all my joy,"],
      ["G4:1.5 A4:.5 B4 C5:2 A4 A4:1.5 G#4:.5 A4 B4:2 G#4 E4:3", "Green- _ sleeves was my de- _ _ light, _ _"],
      ["G5:3 G5:1.5 F#5:.5 E5 D5:2 B4 G4:1.5", "Green- sleeves was my heart of gold,"],
      ["A4:.5 B4 C5:1.5 B4:.5 A4 G#4:1.5 F#4:.5 G#4 A4:5", "and who but my la- dy _ Green- sleeves."],
    ],
    chords: "Am | C | G | Em | Am | Am | E | E | Am | C | G | Em | Am | E | Am | Am | C | C | G | Em | Am | Am | E | E | C | C | G | Em | Am | E | Am | Am",
  },
  {
    id: "silent-night",
    name: "Silent Night",
    about: "Gentle, over a wide range",
    key: [0],
    beatsPerBar: 3,
    beatsPerMinute: 120,
    pickup: 0,
    lines: [
      ["G4:1.5 A4:.5 G4 E4:3 G4:1.5 A4:.5 G4 E4:3", "Si- _ lent night, ho- _ ly night,"],
      ["D5:2 D5 B4:3 C5:2 C5 G4:3", "all is calm, all is bright"],
      ["A4:2 A4 C5:1.5 B4:.5 A4 G4:1.5 A4:.5 G4 E4:3", "round yon vir- _ gin moth- er and child,"],
      ["A4:2 A4 C5:1.5 B4:.5 A4 G4:1.5 A4:.5 G4 E4:3", "ho- ly in- fant so ten- der and mild."],
      ["D5:2 D5 F5:1.5 D5:.5 B4 C5:3 E5:3", "Sleep in heav- en- ly peace, _"],
      ["C5 G4 E4 G4:1.5 F4:.5 D4 C4:5", "sleep _ in heav- en- ly peace."],
    ],
    chords: "C | C | C | C | G7 | G7 | C | C | F | F | C | C | F | F | C | C | G7 | G7 | C | C | C | G7 | C | C",
  },
];

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const pitch = (name: string) => LETTERS[name[0]!]! + (name[1] === "#" ? 1 : name[1] === "b" ? -1 : 0);

const INTRO_BARS = 2;
const [PIANO, BASS, STRINGS] = [0, 32, 48];
const UP_AND_DOWN = [0, 1, 2, 3, 2, 1]; // the order in which the piano plays the notes of a chord

function read(sheet: Sheet): MidiFile {
  const beat = 60 / sheet.beatsPerMinute;
  const note = (midi: number, from: number, beats: number, loud: number, instrument: number): MidiNote => ({ midi, start: from * beat, end: (from + beats) * beat, fades: (from + beats) * beat, loud, instrument });

  // The tune and its words, in beats from the start of the intro.
  const tune: MidiNote[] = [];
  const texts: MidiText[] = [];
  let at = INTRO_BARS * sheet.beatsPerBar - sheet.pickup;
  for (const [notes, words] of sheet.lines) {
    const syllables = words.split(" ");
    notes.split(" ").forEach((written, i) => {
      const [, name, octave, beats = "1"] = /^([A-G][#b]?)(\d)(?::([\d.]+))?$/.exec(written)!;
      tune.push(note((Number(octave) + 1) * 12 + pitch(name!), at, Number(beats), 1, PIANO));
      const syllable = syllables[i]!;
      if (syllable !== "_") texts.push({ time: at * beat, text: (i === 0 ? "/" : "") + (syllable.endsWith("-") ? syllable.slice(0, -1) : `${syllable} `), track: 0, lyric: true });
      at += Number(beats);
    });
  }

  // The band: a piano goes up and down through each chord, over a bass and quiet strings.
  const [piano, bass, strings]: [MidiNote[], MidiNote[], MidiNote[]] = [[], [], []];
  const bars = sheet.chords.split(" | ");
  const intro = [bars[0]!.split(" ")[0]!, bars[0]!.split(" ")[0]!];
  [...intro, ...bars].forEach((bar, b) => {
    const chords = bar.split(" ");
    const beats = sheet.beatsPerBar / chords.length;
    chords.forEach((chord, c) => {
      const from = b * sheet.beatsPerBar + c * beats;
      const root = 48 + ((pitch(chord) + 12) % 12); // in the octave below middle C
      const third = /m/.test(chord) ? 3 : 4;
      const spread = [root, root + 7, root + 12, root + 12 + third];
      for (let i = 0; i < beats * 2; i++) piano.push(note(spread[UP_AND_DOWN[i % 6]!]!, from + i / 2, 1, i === 0 ? 0.4 : 0.3, PIANO));
      bass.push(note(root > 52 ? root - 24 : root - 12, from, beats, 0.5, BASS));
      for (const step of [0, third, 7, ...(/7/.test(chord) ? [10] : [])]) strings.push(note(root + 12 + step > 69 ? root + step : root + 12 + step, from, beats, 0.12, STRINGS));
    });
  });

  const part = (name: string, notes: MidiNote[], side = 0) => ({ name, drums: false, side, notes });
  const [tonic, minor = false] = sheet.key;
  return { parts: [part("Melody", tune), part("Piano", piano, -0.3), part("Bass", bass), part("Strings", strings, 0.3)], texts, beats: [{ from: 0, length: beat }], key: { tonic, minor } };
}

export const BUILT_IN: Song[] = SHEETS.map((sheet) => ({ ...makeSong({ id: sheet.id, name: sheet.name, file: read(sheet), tune: 0 }), about: sheet.about }));
