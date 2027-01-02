import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { lighter, type Take } from "./audio/take.ts";
import { addExercise, findExercise, removeExercise, type Chosen, type Setup, type VoiceRange } from "./music/exercises.ts";
import { deleteAllTakes, deleteSong, deleteTake, loadSongs, loadTakes, saveSong, saveTake, type SavedTake } from "./saved/store.ts";
import { FindRange } from "./screens/FindRange.tsx";
import { Headphones } from "./screens/Headphones.tsx";
import { Home } from "./screens/Home.tsx";
import { OpenTake } from "./screens/OpenTake.tsx";
import { Practice } from "./screens/Practice.tsx";
import { Progress } from "./screens/Progress.tsx";
import { Songs } from "./screens/Songs.tsx";
import { SongScreen } from "./screens/SongScreen.tsx";
import { BUILT_IN } from "./songs/builtin.ts";
import { NotMidi } from "./songs/midi.ts";
import { findSong, newSong, readSong, type SavedSong, type Song } from "./songs/song.ts";
import { loadDelay, loadRange, saveDelay, saveRange } from "./storage.ts";

// Screens live in the address (#range, #five-notes, #amazing-grace-line-2), so the phone's back button works
// and a reload returns to the same screen.
const onRouteChange = (changed: () => void) => {
  addEventListener("hashchange", changed);
  return () => removeEventListener("hashchange", changed);
};
const currentRoute = () => location.hash.slice(1);

/** A song that the singer added, as it is kept and ready to sing. */
interface Added {
  saved: SavedSong;
  song: Song;
}

const BIGGEST_SONG = 5e6; // bytes; MIDI files are a tenth of that at most, and a video picked by mistake could fill the memory
for (const song of BUILT_IN) addExercise(song);

/** Read the songs on this device. One that can't be read any more shouldn't keep the others away. */
async function readSongs(): Promise<Added[]> {
  return (await loadSongs()).flatMap((saved) => {
    try {
      const song = readSong(saved);
      addExercise(song);
      return { saved, song };
    } catch (error) {
      console.error(error);
      return [];
    }
  });
}

export function App() {
  const route = useSyncExternalStore(onRouteChange, currentRoute);
  const [, id, lineNumber] = /^(.*?)(?:-line-(\d+))?$/.exec(route)!;
  const line = lineNumber === undefined ? undefined : Number(lineNumber) - 1;
  const [range, setRange] = useState(loadRange);
  const [delay, setDelay] = useState(loadDelay); // of the headphones
  const [added, setAdded] = useState<Added[]>([]); // oldest first
  const [takes, setTakes] = useState<SavedTake[] | null>(null); // oldest first; null until they have been read, and the songs too
  const [setups, setSetups] = useState<Record<string, Setup>>({}); // the starting note and speed last used for each exercise
  const [picked, setPicked] = useState<string>(); // what the progress screen shows, so it's still there after looking at a take
  const [lastSong, setLastSong] = useState("songs"); // where to go back to after setting up the headphones
  useEffect(() => {
    const unreadable = (error: unknown) => (console.error(error), []);
    readSongs()
      .catch(unreadable)
      .then((songs) => (setAdded(songs), loadTakes()))
      .catch(unreadable)
      .then((saved) => {
        const known = new Set(saved.map((t) => t.when));
        setTakes((sung) => [...saved, ...(sung ?? []).filter((t) => !known.has(t.when))]);
      });
  }, []);
  useLayoutEffect(() => {
    scrollTo(0, 0); // in braces: newer browsers return a promise here, which React would take for a clean-up function
    if (findSong(id!)) setLastSong(route);
  }, [route, id]);

  const chooseRange = (chosen: VoiceRange) => {
    saveRange(chosen);
    setRange(chosen);
    setSetups({});
    location.hash = "";
  };
  const measured = (found: number) => {
    saveDelay(found);
    setDelay(found);
  };
  const adjust = (next: Setup) => setSetups((all) => ({ ...all, [next.exercise]: { ...all[next.exercise], ...next } }));
  const practise = (next: Setup) => {
    adjust(next);
    location.hash = `${next.exercise}${next.line === undefined ? "" : `-line-${next.line + 1}`}`;
    scrollTo(0, 0);
  };
  const keep = (setup: Chosen, take: Take) => {
    const saved: SavedTake = { ...setup, when: Date.now(), result: take.result, shapes: take.shapes };
    setTakes((all) => [...(all ?? []), saved]);
    setPicked(undefined);
    lighter(take).then((small) => saveTake(saved, small)).catch(console.error); // full or blocked storage shouldn't get in the way of singing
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

  const addSong = async (file: File) => {
    if (file.size > BIGGEST_SONG) throw new NotMidi("Too big to be a MIDI file");
    const saved = newSong(file.name, new Uint8Array(await file.arrayBuffer()));
    const song = readSong(saved);
    addExercise(song);
    setAdded((all) => [...all, { saved, song }]);
    location.hash = song.id;
    saveSong(saved).catch(console.error);
  };
  const changeTune = async ({ saved, song }: Added, tune: number) => {
    const changed = { ...saved, tune, guessed: false };
    const other = readSong(changed);
    addExercise(other);
    setAdded((all) => all.map((a) => (a.song === song ? { saved: changed, song: other } : a)));
    await saveSong(changed);
    location.replace(`#${other.id}`);
    removeExercise(song.id);
    setTakes(await loadTakes()); // not those of the other tune, but those of this one, if it was picked before
  };
  const removeSong = async ({ saved, song }: Added) => {
    await deleteSong(saved.added);
    setTakes((all) => all!.filter((t) => t.exercise !== song.id));
    setAdded((all) => all.filter((a) => a.song !== song));
    location.hash = "songs";
    removeExercise(song.id);
  };

  if (route === "range") return <FindRange onDone={chooseRange} />;
  if (route === "headphones") return <Headphones delay={delay} back={`#${lastSong}`} onMeasured={measured} />;
  if (range) {
    const exercise = findExercise(id!);
    const song = findSong(id!);
    const known = takes ?? [];
    if (song && (line === undefined || song.lines[line])) {
      const own = added.find((a) => a.song === song);
      return (
        <SongScreen
          key={id}
          song={song}
          line={line}
          range={range}
          setup={setups[id!]}
          takes={known}
          delay={delay}
          onAdjust={adjust}
          onPractise={practise}
          onTake={keep}
          {...(own && { onTune: (part: number) => void changeTune(own, part), onRemove: () => void removeSong(own) })}
        />
      );
    }
    if (exercise && !song) return <Practice key={route} exercise={exercise} range={range} setup={setups[route]} takes={known} onAdjust={adjust} onPractise={practise} onTake={keep} />;
    if (route === "songs") return <Songs songs={[...added.map((a) => a.song).toReversed(), ...BUILT_IN]} takes={known} onAdd={addSong} />;
    if (takes) {
      const saved = takes.find((t) => id === `take-${t.when}`);
      if (saved) return <OpenTake key={id} saved={saved} line={line} takes={takes} range={range} delay={delay} onPractise={practise} onDelete={() => drop(saved.when)} />;
      if (route === "progress") return <Progress takes={takes} range={range} picked={picked} onPick={setPicked} onPractise={practise} onDeleteAll={dropAll} />;
    } else if (route) return null; // about to show one of those, or a song that is still being read
  }
  return <Home range={range} takes={takes} onChoose={chooseRange} onPractise={practise} />;
}
