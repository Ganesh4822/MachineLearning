// Pitches are MIDI numbers: 60 is middle C, and 1 is a semitone (one piano key).
// Fractions are allowed: 60.5 is halfway between C4 and C♯4.

const SHARPS = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const FLATS = ["C", "D♭", "D", "E♭", "E", "F", "G♭", "G", "A♭", "A", "B♭", "B"];
const MAJOR_KEYS_WITH_FLATS = [1, 3, 5, 8, 10]; // D♭ E♭ F A♭ B♭

export const midiToHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
export const hzToMidi = (hz: number) => 69 + 12 * Math.log2(hz / 440);

export const pitchClass = (midi: number) => ((Math.round(midi) % 12) + 12) % 12;

/** Whether music in this key is normally written with flats (B♭) rather than sharps (A♯). */
export const keyUsesFlats = (root: number, minor = false) =>
  MAJOR_KEYS_WITH_FLATS.includes(pitchClass(minor ? root + 3 : root));

/** "C4", "F♯3": the nearest note, with its octave. */
export function noteName(midi: number, flats = false): string {
  const names = flats ? FLATS : SHARPS;
  return `${names[pitchClass(midi)]}${Math.floor(Math.round(midi) / 12) - 1}`;
}

export const isBlackKey = (midi: number) => [1, 3, 6, 8, 10].includes(pitchClass(midi));
