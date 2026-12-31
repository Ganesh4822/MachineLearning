import type { VoiceRange } from "./music/exercises.ts";

const KEY = "singing-coach.range";

export function loadRange(): VoiceRange | null {
  try {
    const { low, high } = JSON.parse(localStorage.getItem(KEY) ?? "null") ?? {};
    return Number.isInteger(low) && Number.isInteger(high) && low < high ? { low, high } : null;
  } catch {
    return null; // storage is blocked or damaged: start fresh
  }
}

export function saveRange(range: VoiceRange) {
  try {
    localStorage.setItem(KEY, JSON.stringify(range));
  } catch {
    // Storage is blocked. The range still works until the page is closed.
  }
}
