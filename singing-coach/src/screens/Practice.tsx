import { useMemo } from "react";
import { alone } from "../audio/player.ts";
import type { Take } from "../audio/take.ts";
import type { Performance } from "../coaching/tips.ts";
import { beatLength, defaultStartingNote, fitsRange, startingNoteLimits, targetsFor, usesFlats, type Chosen, type Exercise, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { Tune } from "./Tune.tsx";

interface Props {
  exercise: Exercise;
  range: VoiceRange;
  setup?: Setup;
  /** All takes so far, oldest first. */
  takes: Performance[];
  /** Change the starting note or the speed. */
  onAdjust(setup: Setup): void;
  /** Go and practise something, maybe something else. */
  onPractise(setup: Setup): void;
  onTake(setup: Chosen, take: Take): void;
}

export function Practice({ exercise, range, setup, onAdjust, ...rest }: Props) {
  const { lowest, highest } = startingNoteLimits(exercise, range);
  const now: Chosen = { exercise: exercise.id, startingNote: setup?.startingNote ?? defaultStartingNote(exercise, range), slow: setup?.slow ?? false };
  const startOn = (startingNote: number) => onAdjust({ ...now, startingNote });
  const { startingNote, slow } = now;
  const player = useMemo(() => alone(targetsFor(exercise, startingNote, slow), beatLength(slow)), [exercise, startingNote, slow]);
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href="#" aria-label="Back to the exercises">←</a>
        <h1>{exercise.name}</h1>
      </header>
      <div className="settings">
        <div className="stepper" role="group" aria-label="Starting note">
          <span>Start on</span>
          <button aria-label="Start lower" disabled={startingNote <= lowest} onClick={() => startOn(startingNote - 1)}>−</button>
          <output>{noteName(startingNote, usesFlats(exercise, startingNote))}</output>
          <button aria-label="Start higher" disabled={startingNote >= highest} onClick={() => startOn(startingNote + 1)}>+</button>
        </div>
        <label>
          <input type="checkbox" checked={slow} onChange={(e) => onAdjust({ ...now, slow: e.target.checked })} />
          Slow
        </label>
      </div>
      {/* A new starting note or speed is a new tune, so start fresh. */}
      <Tune
        key={`${startingNote} ${slow}`}
        exercise={exercise}
        setup={now}
        range={range}
        player={player}
        hint={fitsRange(exercise, range) ? "Listen to the tune, then sing it back on “ah” or “la”." : "This one is wider than your range. Leave out any note that feels like a strain."}
        {...rest}
      />
    </main>
  );
}
