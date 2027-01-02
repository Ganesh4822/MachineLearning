import { nextStep } from "../coaching/next.ts";
import { nextInSong } from "../coaching/songs.ts";
import { coach, count, inTune, type Performance } from "../coaching/tips.ts";
import { findExercise, usesFlats, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { findSong, nameOfLine } from "../songs/song.ts";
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
    const song = findSong(take.exercise);
    const suggestion = song ? nextInSong(song, take, takes) : nextStep([...takes, take], range);
    const perfect = inTune(take.result) === take.result.notes.length;
    return (
      <section className="tips">
        <h3>{perfect ? "Nothing to fix." : suggestion ? "Good enough to move on." : "Nothing stands out. Well sung!"}{suggestion && " What next?"}</h3>
        {suggestion && <Go take={take} next={suggestion.next} note={suggestion.next.exercise === take.exercise ? suggestion.why : undefined} onPractise={onPractise} />}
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
  const song = findSong(next.exercise);
  const same = next.exercise === take.exercise && next.line === take.line;
  const higher = (next.startingNote ?? take.startingNote) - take.startingNote;
  const moved = !higher ? "" : song ? `, ${count(Math.abs(higher), "semitone")} ${higher < 0 ? "lower" : "higher"}` : ` from ${noteName(next.startingNote!, usesFlats(exercise, next.startingNote!))}`;
  const speed = next.slow === take.slow ? "" : next.slow ? ", slower" : " at full speed";
  const thing = !song ? "tune" : next.line === undefined ? "song" : "line";
  const name = same ? `The same ${thing}${moved}${speed}` : !song ? exercise.name : next.line === undefined ? `The whole song${speed}` : `“${nameOfLine(song, next.line)}”`;
  return (
    <button className="go" onClick={() => onPractise(next)}>
      <ExerciseRow exercise={exercise} line={next.line} name={name} note={note ?? (song ? `${song.name}${same ? "" : speed}` : same ? exercise.name : exercise.about)} />
    </button>
  );
}
