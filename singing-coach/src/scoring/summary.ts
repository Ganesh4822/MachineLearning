import { noteName } from "../music/notes.ts";
import type { NoteResult, TakeResult } from "./score.ts";

export interface Summary {
  headline: string;
  /** Something worth knowing that isn't a mistake. */
  detail: string | null;
}

export function summarise({ notes, octaves }: TakeResult): Summary {
  if (notes.every((n) => n.cents === null))
    return { headline: "I couldn’t hear any singing", detail: "Hold the phone a little closer, sing out, and check that the microphone isn’t muted." };

  const inTune = notes.filter((n) => n.verdict === "in-tune").length;
  const headline = notes.length === 1 ? describeNote(notes[0]!) : inTune === notes.length ? `All ${notes.length} notes in tune` : `${inTune} of ${notes.length} notes in tune`;
  const far = Math.abs(octaves) === 1 ? "an octave" : `${Math.abs(octaves)} octaves`;
  return { headline, detail: octaves === 0 ? null : `You sang ${far} ${octaves < 0 ? "lower" : "higher"} than written. That’s fine: it’s the same tune.` };
}

/** "In tune", "32 cents flat", "Sang D4, not E4". */
export function describeNote({ target, cents, verdict }: NoteResult, flats = false): string {
  if (cents === null) return "Not heard";
  if (verdict === "in-tune") return "In tune";
  const sung = noteName(target.midi + cents / 100, flats);
  if (sung !== noteName(target.midi, flats)) return `Sang ${sung}, not ${noteName(target.midi, flats)}`;
  return `${Math.abs(cents)} cents ${cents < 0 ? "flat" : "sharp"}`;
}
