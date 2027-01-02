import { practiseNext } from "../coaching/next.ts";
import { EXERCISES, findExercise, fitsRange, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import type { SavedTake } from "../saved/store.ts";
import { BUILT_IN } from "../songs/builtin.ts";
import { findSong, nameOfLine } from "../songs/song.ts";
import { ExerciseRow } from "./ExerciseRow.tsx";
import { Keyboard } from "./Keyboard.tsx";

const LOW_VOICE: VoiceRange = { low: 43, high: 62 }; // G2 to D4
const HIGH_VOICE: VoiceRange = { low: 57, high: 76 }; // A3 to E5

interface Props {
  range: VoiceRange | null;
  /** Null until they have been read. */
  takes: SavedTake[] | null;
  onChoose(range: VoiceRange): void;
  onPractise(setup: Setup): void;
}

export function Home({ range, takes, onChoose, onPractise }: Props) {
  const suggestion = range && takes && practiseNext(takes, range);
  const song = suggestion && findSong(suggestion.next.exercise);
  const line = suggestion?.next.line;
  return (
    <main>
      <section className="stage">
        <h1>Singing coach</h1>
        <Keyboard {...range} label={range ? `Your range, from ${noteName(range.low)} to ${noteName(range.high)}` : "A piano keyboard"} />
        {range ? (
          <div className="range">
            <p>
              Your range: <strong>{noteName(range.low)} to {noteName(range.high)}</strong>
            </p>
            <a className="button quiet" href="#range">Change</a>
          </div>
        ) : (
          <>
            <p>First, find your range: the lowest and highest notes you can sing comfortably. Every exercise will then stay where you can reach it.</p>
            <a className="button main" href="#range">Find my range</a>
          </>
        )}
      </section>

      {suggestion && (
        <section className="next">
          <h2>Practise next</h2>
          <button className="go" onClick={() => onPractise(suggestion.next)}>
            <ExerciseRow exercise={findExercise(suggestion.next.exercise)!} line={line} name={song && line !== undefined ? `“${nameOfLine(song, line)}”` : undefined} note={suggestion.why} />
          </button>
          {takes.length > 0 && <a className="button" href="#progress">See your progress</a>}
        </section>
      )}

      {range && (
        <section className="next">
          <h2>Songs</h2>
          <a className="button go" href="#songs">
            <ExerciseRow exercise={BUILT_IN[0]!} name="Sing along with a band" note="Old favourites, or your own MIDI and karaoke files" />
          </a>
        </section>
      )}

      {range ? (
        <nav aria-label="Exercises">
          <h2>All exercises</h2>
          <ul className="exercises">
            {EXERCISES.map((exercise) => (
              <li key={exercise.id}>
                <a href={`#${exercise.id}`}>
                  <ExerciseRow exercise={exercise} note={fitsRange(exercise, range) ? exercise.about : "Wider than your range"} />
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : (
        <section className="shortcut">
          <h2>Or start with a typical range</h2>
          <div className="buttons">
            <button onClick={() => onChoose(LOW_VOICE)}>Lower voice</button>
            <button onClick={() => onChoose(HIGH_VOICE)}>Higher voice</button>
          </div>
        </section>
      )}
    </main>
  );
}
