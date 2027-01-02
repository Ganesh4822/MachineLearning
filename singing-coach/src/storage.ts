import type { VoiceRange } from "./music/exercises.ts";

const RANGE = "singing-coach.range";
const DELAY = "singing-coach.delay";

function load(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null; // storage is blocked or damaged: start fresh
  }
}

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is blocked. It still works until the page is closed.
  }
}

export function loadRange(): VoiceRange | null {
  const { low, high } = (load(RANGE) ?? {}) as Partial<VoiceRange>;
  return Number.isInteger(low) && Number.isInteger(high) && low! < high! ? { low: low!, high: high! } : null;
}
export const saveRange = (range: VoiceRange) => save(RANGE, range);

/** The delay of this device with its headphones, in seconds, if it has been measured. */
export function loadDelay(): number | null {
  const delay = load(DELAY);
  return typeof delay === "number" && delay >= 0 && delay < 2 ? delay : null;
}
export const saveDelay = (delay: number) => save(DELAY, delay);
