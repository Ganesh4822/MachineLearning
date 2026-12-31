import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { EXERCISES, type VoiceRange } from "./music/exercises.ts";
import { Home } from "./screens/Home.tsx";
import { Practice } from "./screens/Practice.tsx";
import { FindRange } from "./screens/FindRange.tsx";
import { loadRange, saveRange } from "./storage.ts";

// Screens live in the address (#range, #five-notes), so the phone's back button works
// and a reload returns to the same screen.
const onRouteChange = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};
const currentRoute = () => location.hash.slice(1);

export function App() {
  const route = useSyncExternalStore(onRouteChange, currentRoute);
  const [range, setRange] = useState(loadRange);
  useLayoutEffect(() => {
    scrollTo(0, 0); // in braces: newer browsers return a promise here, which React would take for a clean-up function
  }, [route]);

  const chooseRange = (chosen: VoiceRange) => {
    saveRange(chosen);
    setRange(chosen);
    location.hash = "";
  };

  if (route === "range") return <FindRange onDone={chooseRange} />;
  const exercise = EXERCISES.find((e) => e.id === route);
  if (exercise && range) return <Practice key={exercise.id} exercise={exercise} range={range} />;
  return <Home range={range} onChoose={chooseRange} />;
}
