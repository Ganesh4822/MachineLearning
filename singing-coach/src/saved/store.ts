import { openDB, type DBSchema } from "idb";
import type { Take } from "../audio/take.ts";
import type { Performance } from "../coaching/tips.ts";
import { findExercise } from "../music/exercises.ts";
import type { SavedSong } from "../songs/song.ts";

/** What is kept of every take. It's small, so the app never throws these away. */
export interface SavedTake extends Performance {
  /** When it was sung, in milliseconds. Also its key in the database. */
  when: number;
}

/** The sound of a take and the line it drew: too big to keep for all of them. */
interface Recording extends Pick<Take, "sampleRate" | "before" | "frames"> {
  samples: Int16Array<ArrayBuffer>;
}

type Name = "takes" | "recordings" | "songs";

interface Schema extends DBSchema {
  takes: { key: number; value: SavedTake };
  recordings: { key: number; value: Recording };
  songs: { key: number; value: SavedSong };
}

/** The parts of the database used here. */
interface Shelves {
  getAll(name: "takes"): Promise<SavedTake[]>;
  getAll(name: "songs"): Promise<SavedSong[]>;
  getAllKeys(name: "recordings"): Promise<number[]>;
  get(name: "recordings", when: number): Promise<Recording | undefined>;
  put(name: "takes", take: SavedTake): Promise<unknown>;
  put(name: "songs", song: SavedSong): Promise<unknown>;
  put(name: "recordings", recording: Recording, when: number): Promise<unknown>;
  delete(name: Name, key: number): Promise<void>;
  clear(name: Name): Promise<void>;
}

const NEWEST_KEPT = 50;
const SONGS_KEPT = 5; // whole ones, which are big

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
  return openDB<Schema>("singing-coach", 2, {
    upgrade(db, before) {
      if (before < 1) {
        db.createObjectStore("takes", { keyPath: "when" });
        db.createObjectStore("recordings");
      }
      if (before < 2) db.createObjectStore("songs", { keyPath: "added" });
    },
    blocking(_now, _wanted, event) {
      (event.target as IDBDatabase).close(); // a newer version of the app needs it
      opening = undefined;
    },
    terminated: () => (opening = undefined), // phones sometimes drop the connection: open it again next time
  });
}

function inMemory(): Shelves {
  const shelves = { takes: new Map<number, unknown>(), recordings: new Map<number, unknown>(), songs: new Map<number, unknown>() };
  const keyOf = (value: object) => ("when" in value ? value.when : "added" in value ? value.added : 0) as number;
  return {
    getAll: async (name: Name) => [...shelves[name].values()] as never,
    getAllKeys: async (name) => [...shelves[name].keys()],
    get: async (name, key) => shelves[name].get(key) as Recording | undefined,
    put: async (name: Name, value: object, key?: number) => shelves[name].set(key ?? keyOf(value), value),
    delete: async (name, key) => void shelves[name].delete(key),
    clear: async (name) => shelves[name].clear(),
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

/** Oldest first. Takes of songs are only found once the songs themselves have been read. */
export async function loadTakes(): Promise<SavedTake[]> {
  const takes = await (await shelves()).getAll("takes");
  return takes.filter(stillFits).sort((a, b) => a.when - b.when);
}

/** Whether a take has the same notes as what it's a take of. They could change if songs are read differently one day. */
function stillFits({ exercise: id, line, result }: SavedTake): boolean {
  const exercise = findExercise(id);
  if (!exercise?.times) return !!exercise;
  if (line === undefined) return result.notes.length <= exercise.times.length;
  const { from, to } = exercise.lines![line] ?? { from: 0, to: 0 };
  return result.notes.length === to - from;
}

export async function saveTake(take: SavedTake, { samples, sampleRate, before, frames }: Take): Promise<void> {
  const db = await shelves();
  await db.put("takes", take);
  const small = new Int16Array(samples.length);
  for (let i = 0; i < small.length; i++) small[i] = Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767);
  await db.put("recordings", { samples: small, sampleRate, before, frames }, take.when);
  for (const when of recordingsToDrop(await db.getAll("takes"), await db.getAllKeys("recordings"))) await db.delete("recordings", when);
}

/** All but the newest recordings, and the first one of each exercise, which is there to look back on. Whole songs are big, so there are fewer of those. */
export function recordingsToDrop(takes: Pick<SavedTake, "when" | "exercise" | "line">[], recorded: number[]): number[] {
  const newestFirst = [...takes].sort((a, b) => b.when - a.when);
  const wholeSong = (t: (typeof takes)[number]) => t.line === undefined && !!findExercise(t.exercise)?.times;
  const first = new Map(newestFirst.map((t) => [t.exercise, t.when])); // the oldest of each overwrites the others
  const old = newestFirst.slice(NEWEST_KEPT).filter((t) => first.get(t.exercise) !== t.when);
  const dropped = new Set([...old, ...newestFirst.filter(wholeSong).slice(SONGS_KEPT)].map((t) => t.when));
  return recorded.filter((when) => dropped.has(when));
}

/** A saved take, ready to look at and play. Its sound and line are empty if they're no longer kept. */
export async function openTake({ when, result, shapes }: SavedTake): Promise<Take> {
  const kept = await (await shelves()).get("recordings", when).catch(() => undefined);
  if (!kept) return { samples: new Float32Array(), sampleRate: 48000, before: 0, frames: [], result, shapes };
  const samples = new Float32Array(kept.samples.length);
  for (let i = 0; i < samples.length; i++) samples[i] = kept.samples[i]! / 32767;
  return { ...kept, samples, result, shapes };
}

export async function deleteTake(when: number): Promise<void> {
  const db = await shelves();
  await Promise.all([db.delete("takes", when), db.delete("recordings", when)]);
}

/** The songs that were added, oldest first. */
export async function loadSongs(): Promise<SavedSong[]> {
  return (await (await shelves()).getAll("songs")).sort((a, b) => a.added - b.added);
}

/** Save a new song, or a change to one. */
export async function saveSong(song: SavedSong): Promise<void> {
  await (await shelves()).put("songs", song);
}

/** Delete a song with all takes of it, whichever part of the file was its tune. */
export async function deleteSong(added: number): Promise<void> {
  const db = await shelves();
  const takes = (await db.getAll("takes")).filter((t) => t.exercise.startsWith(`song-${added}-`));
  await Promise.all([db.delete("songs", added), ...takes.map((t) => deleteTake(t.when))]);
}

export async function deleteAllTakes(): Promise<void> {
  const db = await shelves();
  await Promise.all([db.clear("takes"), db.clear("recordings")]);
}
