import { EXERCISES, fitsRange, span, targetsFor, type Exercise, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { Keyboard } from "./Keyboard.tsx";

const LOW_VOICE: VoiceRange = { low: 43, high: 62 }; // G2 to D4
const HIGH_VOICE: VoiceRange = { low: 57, high: 76 }; // A3 to E5

function Shape({ exercise }: { exercise: Exercise }) {
  const targets = targetsFor(exercise, 0);
  const end = targets.at(-1)!.end;
  const tall = Math.max(4, span(exercise));
  const lowest = (Math.min(...exercise.steps) + Math.max(...exercise.steps) - tall) / 2;
  return (
    <svg className="shape" viewBox="0 0 64 36" aria-hidden="true">
      {targets.map((t) => (
        <rect key={t.start} x={(t.start / end) * 62 + 1} y={29 - ((t.midi - lowest) / tall) * 25} width={((t.end - t.start) / end) * 62 - 1.5} height={5} rx={2} />
      ))}
    </svg>
  );
}

export function Home({ range, onChoose }: { range: VoiceRange | null; onChoose: (range: VoiceRange) => void }) {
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

      {range ? (
        <nav aria-label="Exercises">
          <h2>Pick an exercise</h2>
          <ul className="exercises">
            {EXERCISES.map((exercise) => (
              <li key={exercise.id}>
                <a href={`#${exercise.id}`}>
                  <Shape exercise={exercise} />
                  <span>
                    <strong>{exercise.name}</strong>
                    <small>{fitsRange(exercise, range) ? exercise.about : "Wider than your range"}</small>
                  </span>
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
