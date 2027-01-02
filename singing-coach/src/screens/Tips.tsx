import { nextStep } from "../coaching/next.ts";
import { coach, inTune, type Performance } from "../coaching/tips.ts";
import { findExercise, usesFlats, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { ExerciseRow } from "./ExerciseRow.tsx";

interface Props {
  take: Performance;
  /** All takes so far, oldest first. */
  takes: Performance[];
  range: VoiceRange;
  onPractise(setup: Setup): void;
}

/** What to work on after a take, and what to practise for it. */
export function Tips({ take, takes, range, onPractise }: Props) {
  const tips = coach(take, range);
  if (tips.length === 0) {
    const { next, why } = nextStep([...takes, take], range);
    return (
      <section className="tips">
        <h3>{inTune(take.result) === take.result.notes.length ? "Nothing to fix. What next?" : "Good enough to move on. What next?"}</h3>
        <Go take={take} next={next} note={next.exercise === take.exercise ? why : undefined} onPractise={onPractise} />
      </section>
    );
  }
  return (
    <section className="tips">
      {tips.map(({ problem, title, seen, advice, next }) => (
        <article key={problem}>
          <h3>{title}</h3>
          <p>{seen} {advice}</p>
          {next && <Go take={take} next={next} onPractise={onPractise} />}
        </article>
      ))}
    </section>
  );
}

function Go({ take, next, note, onPractise }: Pick<Props, "take" | "onPractise"> & { next: Setup; note?: string }) {
  const exercise = findExercise(next.exercise)!;
  const same = next.exercise === take.exercise;
  const from = next.startingNote === undefined || next.startingNote === take.startingNote ? "" : ` from ${noteName(next.startingNote, usesFlats(exercise, next.startingNote))}`;
  const speed = next.slow === take.slow ? "" : next.slow ? ", slower" : " at full speed";
  const name = same ? `The same tune${from}${speed}` : exercise.name;
  return (
    <button className="go" onClick={() => onPractise(next)}>
      <ExerciseRow exercise={exercise} name={name} note={note ?? (same ? exercise.name : exercise.about)} />
    </button>
  );
}
