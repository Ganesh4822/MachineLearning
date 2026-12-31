import { noteName } from "../music/notes.ts";
import { median, type NoteResult, type TakeResult } from "./score.ts";

export interface Summary {
  headline: string;
  /** The one thing worth knowing about this take, if there is one. */
  detail: string | null;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function summarise({ notes, octaves }: TakeResult): Summary {
  const heard = notes.flatMap((n) => (n.cents === null ? [] : [n.cents]));
  if (heard.length === 0)
    return { headline: "I couldn’t hear any singing", detail: "Hold the phone a little closer, sing out, and check that the microphone isn’t muted." };

  const inTune = notes.filter((n) => n.verdict === "in-tune").length;
  const headline = notes.length === 1 ? describeNote(notes[0]!) : inTune === notes.length ? `All ${notes.length} notes in tune` : `${inTune} of ${notes.length} notes in tune`;
  return { headline, detail: detailFor(notes, heard, octaves) };
}

function detailFor(notes: NoteResult[], heard: number[], octaves: number): string | null {
  const middle = median(heard);
  const side = middle < 0 ? "low" : "high";

  // Every step of the tune was right, but from the wrong place: a different problem from singing out of tune.
  if (notes.length > 1 && heard.length === notes.length && Math.abs(middle) >= 80 && heard.every((c) => Math.abs(c - middle) <= 60))
    return `You had the tune right, but started ${count(Math.max(1, Math.round(Math.abs(middle) / 100)), "semitone")} too ${side}. Listen to the first note again before you sing.`;

  const missed = notes.length - heard.length;
  if (missed > 0) return `I couldn’t hear ${missed === 1 ? "one of the notes" : `${missed} of the notes`}. Hold each one until the line reaches the end of its block.`;

  // Leaning one way on most notes is the pattern a listener notices.
  const leaning = heard.filter((c) => Math.sign(c) === Math.sign(middle) && Math.abs(c) >= 10).length;
  if (notes.length > 1 && Math.abs(middle) >= 15 && leaning >= notes.length * 0.7)
    return `You’re singing a little ${middle < 0 ? "flat (too low)" : "sharp (too high)"} most of the time, by about ${Math.round(Math.abs(middle) / 5) * 5} cents.`;

  if (octaves !== 0) return `You sang ${Math.abs(octaves) === 1 ? "an octave" : `${Math.abs(octaves)} octaves`} ${octaves < 0 ? "lower" : "higher"} than written. That’s fine: it’s the same tune.`;
  return null;
}

/** "In tune", "32 cents flat", "Sang D4, not E4". */
export function describeNote({ target, cents, verdict }: NoteResult, flats = false): string {
  if (cents === null) return "Not heard";
  if (verdict === "in-tune") return "In tune";
  const sung = noteName(target.midi + cents / 100, flats);
  if (sung !== noteName(target.midi, flats)) return `Sang ${sung}, not ${noteName(target.midi, flats)}`;
  return `${Math.abs(cents)} cents ${cents < 0 ? "flat" : "sharp"}`;
}
