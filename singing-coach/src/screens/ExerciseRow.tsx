import { targetsFor, type Exercise } from "../music/exercises.ts";

interface Props {
  exercise: Exercise;
  /** One line of a song, counting from 0. */
  line?: number;
  name?: string;
  note: string;
}

/** An exercise or a song in a list or on a button: the shape of its tune, its name, and a word about it. */
export function ExerciseRow({ exercise, line, name = exercise.name, note }: Props) {
  const targets = targetsFor(exercise, 0, false, exercise.lines && (line ?? 0)); // the start says enough about a song
  const end = targets.at(-1)!.end;
  const notes = targets.map((t) => t.midi);
  const tall = Math.max(4, Math.max(...notes) - Math.min(...notes));
  const lowest = (Math.min(...notes) + Math.max(...notes) - tall) / 2;
  return (
    <>
      <svg className="shape" viewBox="0 0 64 36" aria-hidden="true">
        {targets.map((t) => (
          <rect key={t.start} x={(t.start / end) * 62 + 1} y={29 - ((t.midi - lowest) / tall) * 25} width={Math.max(1.5, ((t.end - t.start) / end) * 62 - 1.5)} height={5} rx={2} />
        ))}
      </svg>
      <span>
        <strong>{name}</strong>
        <small>{note}</small>
      </span>
    </>
  );
}
