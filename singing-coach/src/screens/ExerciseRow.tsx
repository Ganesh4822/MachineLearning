import { span, targetsFor, type Exercise } from "../music/exercises.ts";

/** An exercise in a list or on a button: the shape of its tune, its name, and a word about it. */
export function ExerciseRow({ exercise, name = exercise.name, note }: { exercise: Exercise; name?: string; note: string }) {
  const targets = targetsFor(exercise, 0);
  const end = targets.at(-1)!.end;
  const tall = Math.max(4, span(exercise));
  const lowest = (Math.min(...exercise.steps) + Math.max(...exercise.steps) - tall) / 2;
  return (
    <>
      <svg className="shape" viewBox="0 0 64 36" aria-hidden="true">
        {targets.map((t) => (
          <rect key={t.start} x={(t.start / end) * 62 + 1} y={29 - ((t.midi - lowest) / tall) * 25} width={((t.end - t.start) / end) * 62 - 1.5} height={5} rx={2} />
        ))}
      </svg>
      <span>
        <strong>{name}</strong>
        <small>{note}</small>
      </span>
    </>
  );
}
