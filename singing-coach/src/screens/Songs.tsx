import { useState } from "react";
import { scoreOf } from "../coaching/songs.ts";
import type { Performance } from "../coaching/tips.ts";
import { explain } from "../problems.ts";
import type { Song } from "../songs/song.ts";
import { ExerciseRow } from "./ExerciseRow.tsx";

interface Props {
  /** Those that were added first, then the built-in ones. */
  songs: Song[];
  takes: Performance[];
  /** Read a file and go to the song in it. */
  onAdd(file: File): Promise<void>;
}

export function Songs({ songs, takes, onAdd }: Props) {
  const [problem, setProblem] = useState("");
  const add = (file: File | undefined) => {
    if (!file) return;
    setProblem("");
    onAdd(file).catch((error) => setProblem(explain(error)));
  };
  const note = (song: Song) => {
    const last = takes.findLast((t) => t.exercise === song.id && t.line === undefined);
    if (!last) return song.about;
    const { right, all } = scoreOf(last.result.notes);
    return `Last time: ${right} of ${all} notes in tune`;
  };
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href="#" aria-label="Back to the start">←</a>
        <h1>Songs</h1>
      </header>
      <section className="add" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), add(e.dataTransfer.files[0]))}>
        <label className="button main">
          Add a song
          <input id="song-file" type="file" onChange={(e) => (add(e.target.files?.[0]), (e.target.value = ""))} />
        </label>
        <p className="problem" role="alert">{problem}</p>
        <p className="hint">Use a MIDI or karaoke file, which ends in .mid or .kar. It stays on this device.</p>
      </section>
      <nav aria-label="Songs">
        <ul className="exercises">
          {songs.map((song) => (
            <li key={song.id}>
              <a href={`#${song.id}`}><ExerciseRow exercise={song} note={note(song)} /></a>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
