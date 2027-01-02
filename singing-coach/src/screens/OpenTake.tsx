import { useEffect, useMemo, useState } from "react";
import { alone, withBand } from "../audio/player.ts";
import { lineOfTake } from "../audio/singalong.ts";
import type { Take } from "../audio/take.ts";
import { lineScores } from "../coaching/songs.ts";
import { beatLength, findExercise, targetsFor, type Chosen, type Setup, type VoiceRange } from "../music/exercises.ts";
import { openTake, type SavedTake } from "../saved/store.ts";
import { findSong, titleOf } from "../songs/song.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { Lines } from "./Lines.tsx";
import { moment } from "./TakesChart.tsx";
import { Tune } from "./Tune.tsx";

interface Props {
  saved: SavedTake;
  /** One line of a take of a whole song, counting from 0. */
  line?: number;
  takes: SavedTake[];
  range: VoiceRange;
  delay: number | null;
  onPractise(setup: Setup): void;
  onDelete(): void;
}

/** A saved take, as it looked when it was sung. */
export function OpenTake({ saved, line: part, delay, onDelete, ...rest }: Props) {
  const { exercise: id, startingNote, slow } = saved;
  const exercise = findExercise(id)!;
  const song = findSong(id);
  const line = saved.line ?? part;
  const setup: Chosen = useMemo(() => ({ exercise: id, startingNote, slow, ...(line !== undefined && { line }) }), [id, startingNote, slow, line]);
  const player = useMemo(() => (song ? withBand(song, setup, { delay, withTune: false }) : alone(targetsFor(exercise, startingNote, slow), beatLength(slow))), [exercise, song, setup, delay, startingNote, slow]);
  const [take, setTake] = useState<Take | null>(null);
  useEffect(() => void openTake(saved).then(setTake), [saved]);
  const shown = take && song && part !== undefined ? lineOfTake(song, take, setup) : take;
  const here = `#take-${saved.when}`;
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href={part === undefined ? "#progress" : here} aria-label={part === undefined ? "Back to your progress" : "Back to the whole take"}>←</a>
        <h1>{titleOf(setup)}</h1>
        <p>{moment.format(saved.when)}</p>
      </header>
      {shown && (
        <Tune key={line} exercise={exercise} setup={setup} player={player} opened={shown} hint="" {...rest}>
          {shown.samples.length === 0 && <p className="hint">The sound of this take is no longer kept.</p>}
          {song && line === undefined && <Lines song={song} scores={lineScores(song, [saved])} href={(i) => `${here}-line-${i + 1}`} />}
          {part === undefined && <ConfirmButton question="Delete this take?" onConfirm={onDelete}>Delete this take</ConfirmButton>}
        </Tune>
      )}
    </main>
  );
}
