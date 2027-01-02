import { openDB, type DBSchema } from "idb";
import type { Take } from "../audio/take.ts";
import type { Performance } from "../coaching/tips.ts";
import { findExercise } from "../music/exercises.ts";

/** What is kept of every take. It's small, so the app never throws these away. */
export interface SavedTake extends Performance {
  /** When it was sung, in milliseconds. Also its key in the database. */
  when: number;
}

/** The sound of a take and the line it drew: too big to keep for all of them. */
interface Recording extends Pick<Take, "sampleRate" | "before" | "frames"> {
  samples: Int16Array<ArrayBuffer>;
}

type Name = "takes" | "recordings";

interface Schema extends DBSchema {
  takes: { key: number; value: SavedTake };
  recordings: { key: number; value: Recording };
}

/** The parts of the database used here. */
interface Shelves {
  getAll(name: "takes"): Promise<SavedTake[]>;
  getAllKeys(name: "recordings"): Promise<number[]>;
  get(name: "recordings", when: number): Promise<Recording | undefined>;
  put(name: "takes", take: SavedTake): Promise<unknown>;
  put(name: "recordings", recording: Recording, when: number): Promise<unknown>;
  delete(name: Name, when: number): Promise<void>;
  clear(name: Name): Promise<void>;
}

const NEWEST_KEPT = 50;

let opening: Promise<Shelves> | undefined;
let blocked = false;

/** The browser's own database, on this device. If it's blocked, takes last until the page is closed. */
const shelves = (): Promise<Shelves> =>
  (opening ??= open().catch(() => {
    blocked = true;
    return inMemory();
  }));

// "async" matters here: where storage is blocked, some browsers throw at once.
async function open(): Promise<Shelves> {
  return openDB<Schema>("singing-coach", 1, {
    upgrade(db) {
      db.createObjectStore("takes", { keyPath: "when" });
      db.createObjectStore("recordings");
    },
    blocking(_now, _wanted, event) {
      (event.target as IDBDatabase).close(); // a newer version of the app needs it
      opening = undefined;
    },
    terminated: () => (opening = undefined), // phones sometimes drop the connection: open it again next time
  });
}

function inMemory(): Shelves {
  const takes = new Map<number, SavedTake>();
  const recordings = new Map<number, Recording>();
  const named = (name: Name): Map<number, unknown> => (name === "takes" ? takes : recordings);
  return {
    getAll: async () => [...takes.values()],
    getAllKeys: async () => [...recordings.keys()],
    get: async (_, when) => recordings.get(when),
    put: async (name: Name, value: SavedTake | Recording, when?: number) => named(name).set(when ?? (value as SavedTake).when, value),
    delete: async (name, when) => void named(name).delete(when),
    clear: async (name) => named(name).clear(),
  };
}

/**
 * How long this browser may keep things. Safari, and so every browser on an iPhone, forgets what a page saved after
 * a week without a visit, unless the page was added to the home screen. Inside another site's page, it can forget
 * as soon as it closes.
 */
export function lasting(): "kept" | "a-week" | "a-visit" | "until-closed" {
  if (blocked) return "until-closed";
  if (!("GestureEvent" in window)) return "kept"; // only Safari's engine has these
  if (window.top !== window) return "a-visit";
  return matchMedia("(display-mode: standalone)").matches ? "kept" : "a-week";
}

/** Oldest first. */
export async function loadTakes(): Promise<SavedTake[]> {
  const takes = await (await shelves()).getAll("takes");
  return takes.filter((t) => findExercise(t.exercise)).sort((a, b) => a.when - b.when);
}

export async function saveTake(take: SavedTake, { samples, sampleRate, before, frames }: Take): Promise<void> {
  const db = await shelves();
  await db.put("takes", take);
  const small = Int16Array.from(samples, (x) => Math.round(Math.max(-1, Math.min(1, x)) * 32767));
  await db.put("recordings", { samples: small, sampleRate, before, frames }, take.when);
  for (const when of recordingsToDrop(await db.getAll("takes"), await db.getAllKeys("recordings"))) await db.delete("recordings", when);
}

/** All but the newest recordings, and the first one of each exercise, which is there to look back on. */
export function recordingsToDrop(takes: Pick<SavedTake, "when" | "exercise">[], recorded: number[]): number[] {
  const newestFirst = [...takes].sort((a, b) => b.when - a.when);
  const first = new Map(newestFirst.map((t) => [t.exercise, t.when])); // the oldest of each overwrites the others
  const old = newestFirst.slice(NEWEST_KEPT).filter((t) => first.get(t.exercise) !== t.when);
  return old.map((t) => t.when).filter((when) => recorded.includes(when));
}

/** A saved take, ready to look at and play. Its sound and line are empty if they're no longer kept. */
export async function openTake({ when, result, shapes }: SavedTake): Promise<Take> {
  const kept = await (await shelves()).get("recordings", when).catch(() => undefined);
  if (!kept) return { samples: new Float32Array(), sampleRate: 48000, before: 0, frames: [], result, shapes };
  return { ...kept, samples: Float32Array.from(kept.samples, (x) => x / 32767), result, shapes };
}

export async function deleteTake(when: number): Promise<void> {
  const db = await shelves();
  await Promise.all([db.delete("takes", when), db.delete("recordings", when)]);
}

export async function deleteAllTakes(): Promise<void> {
  const db = await shelves();
  await Promise.all([db.clear("takes"), db.clear("recordings")]);
}
