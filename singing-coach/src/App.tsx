import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { Take } from "./audio/take.ts";
import { findExercise, type Setup, type VoiceRange } from "./music/exercises.ts";
import { deleteAllTakes, deleteTake, loadTakes, saveTake, type SavedTake } from "./saved/store.ts";
import { FindRange } from "./screens/FindRange.tsx";
import { Home } from "./screens/Home.tsx";
import { OpenTake } from "./screens/OpenTake.tsx";
import { Practice } from "./screens/Practice.tsx";
import { Progress } from "./screens/Progress.tsx";
import { loadRange, saveRange } from "./storage.ts";

// Screens live in the address (#range, #five-notes, #progress), so the phone's back button works
// and a reload returns to the same screen.
const onRouteChange = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};
const currentRoute = () => location.hash.slice(1);

export function App() {
  const route = useSyncExternalStore(onRouteChange, currentRoute);
  const [range, setRange] = useState(loadRange);
  const [takes, setTakes] = useState<SavedTake[] | null>(null); // oldest first; null until they have been read
  const [setups, setSetups] = useState<Record<string, Setup>>({}); // the starting note and speed last used for each exercise
  const [picked, setPicked] = useState<string>(); // what the progress screen shows, so it's still there after looking at a take
  useEffect(() => {
    const unreadable = (error: unknown) => (console.error(error), []);
    loadTakes().catch(unreadable).then((saved) => {
      const known = new Set(saved.map((t) => t.when));
      setTakes((sung) => [...saved, ...(sung ?? []).filter((t) => !known.has(t.when))]);
    });
  }, []);
  useLayoutEffect(() => {
    scrollTo(0, 0); // in braces: newer browsers return a promise here, which React would take for a clean-up function
  }, [route]);

  const chooseRange = (chosen: VoiceRange) => {
    saveRange(chosen);
    setRange(chosen);
    setSetups({});
    location.hash = "";
  };
  const adjust = (next: Setup) => setSetups((all) => ({ ...all, [next.exercise]: { ...all[next.exercise], ...next } }));
  const practise = (next: Setup) => {
    adjust(next);
    location.hash = next.exercise;
    scrollTo(0, 0);
  };
  const keep = (setup: Required<Setup>, take: Take) => {
    const saved: SavedTake = { ...setup, when: Date.now(), result: take.result, shapes: take.shapes };
    setTakes((all) => [...(all ?? []), saved]);
    setPicked(undefined);
    saveTake(saved, take).catch(console.error); // full or blocked storage shouldn't get in the way of singing
  };
  // These only disappear from the screen once they're gone from the device.
  const drop = async (when: number) => {
    await deleteTake(when);
    setTakes((all) => all!.filter((t) => t.when !== when));
    location.hash = "progress";
  };
  const dropAll = async () => {
    await deleteAllTakes();
    setTakes([]);
  };

  if (route === "range") return <FindRange onDone={chooseRange} />;
  if (range) {
    const exercise = findExercise(route);
    if (exercise) return <Practice key={route} exercise={exercise} range={range} setup={setups[route]} takes={takes ?? []} onAdjust={adjust} onPractise={practise} onTake={keep} />;
    if (takes) {
      const saved = takes.find((t) => route === `take-${t.when}`);
      if (saved) return <OpenTake key={route} saved={saved} takes={takes} range={range} onPractise={practise} onDelete={() => drop(saved.when)} />;
      if (route === "progress") return <Progress takes={takes} range={range} picked={picked} onPick={setPicked} onPractise={practise} onDeleteAll={dropAll} />;
    } else if (route) return null; // about to show one of those
  }
  return <Home range={range} takes={takes} onChoose={chooseRange} onPractise={practise} />;
}
