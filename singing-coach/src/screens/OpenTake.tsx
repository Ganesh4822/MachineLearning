import { useEffect, useState } from "react";
import type { Take } from "../audio/take.ts";
import { findExercise, type Setup, type VoiceRange } from "../music/exercises.ts";
import { openTake, type SavedTake } from "../saved/store.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { Tune } from "./Practice.tsx";
import { moment } from "./TakesChart.tsx";

interface Props {
  saved: SavedTake;
  takes: SavedTake[];
  range: VoiceRange;
  onPractise(setup: Setup): void;
  onDelete(): void;
}

/** A saved take, as it looked when it was sung. */
export function OpenTake({ saved, onDelete, ...rest }: Props) {
  const exercise = findExercise(saved.exercise)!;
  const [take, setTake] = useState<Take | null>(null);
  useEffect(() => void openTake(saved).then(setTake), [saved]);
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href="#progress" aria-label="Back to your progress">←</a>
        <h1>{exercise.name}{saved.slow ? ", slow" : ""}</h1>
        <p>{moment.format(saved.when)}</p>
      </header>
      {take && (
        <Tune exercise={exercise} setup={{ exercise: exercise.id, startingNote: saved.startingNote, slow: saved.slow }} opened={take} {...rest}>
          {take.samples.length === 0 && <p className="hint">The sound of this take is no longer kept.</p>}
          <ConfirmButton question="Delete this take?" onConfirm={onDelete}>Delete this take</ConfirmButton>
        </Tune>
      )}
    </main>
  );
}
