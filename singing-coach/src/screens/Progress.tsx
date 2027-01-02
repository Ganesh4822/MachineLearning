import { useState } from "react";
import { HABITS, habitsIn } from "../coaching/next.ts";
import { distance, ENOUGH_TAKES, sameThing, trendOf } from "../coaching/progress.ts";
import { findExercise, usesFlats, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { lasting, type SavedTake } from "../saved/store.ts";
import { summarise } from "../scoring/summary.ts";
import { findSong, titleOf } from "../songs/song.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { ExerciseRow } from "./ExerciseRow.tsx";
import { TakesChart, moment } from "./TakesChart.tsx";

const PAGE = 20;

const LASTING = {
  kept: "Clearing your browser’s data deletes them.",
  "a-week": "This browser may delete them if you stay away for more than a week.",
  "a-visit": "This browser may delete them when you close it, because this page is shown inside another site.",
  "until-closed": "This browser isn’t letting the app keep anything, so your takes will be gone when you close this page.",
};

interface Props {
  /** Oldest first. */
  takes: SavedTake[];
  range: VoiceRange;
  /** Which exercise and speed to show, or the latest if nothing was picked. */
  picked?: string;
  onPick(kind: string): void;
  onPractise(setup: Setup): void;
  onDeleteAll(): void;
}

export function Progress({ takes, range, picked = "", onPick, onPractise, onDeleteAll }: Props) {
  const [shown, setShown] = useState(PAGE);
  const latest = takes.at(-1);
  const kinds = new Map(takes.toReversed().map((t) => [sameThing(t), t])); // the one sung last comes first
  const chosen = kinds.has(picked) ? picked : latest && sameThing(latest);
  const same = takes.filter((t) => sameThing(t) === chosen);
  const recent = takes.slice(-10);
  const habits = habitsIn(recent, range).slice(0, 3);

  return (
    <main>
      <header className="bar">
        <a className="button quiet" href="#" aria-label="Back to the exercises">←</a>
        <h1>Your progress</h1>
      </header>
      <section className="stage">{takes.length === 0 ? <p>Nothing here yet. Sing an exercise or a song, and your takes will show up here.</p> : <Verdict takes={takes} />}</section>

      {habits.length > 0 && (
        <section className="next">
          <h2>What keeps coming up</h2>
          {habits.map(({ problem, times, next }) => (
            <button key={problem} className="go" onClick={() => onPractise(next)}>
              <ExerciseRow exercise={findExercise(next.exercise)!} line={next.line} name={HABITS[problem]} note={`${times} of your last ${recent.length} takes. Practise ${titleOf({ ...next, slow: false })}.`} />
            </button>
          ))}
        </section>
      )}

      {latest && (
        <section className="takes">
          <h2>Your takes</h2>
          <select aria-label="Exercise" value={chosen} onChange={(e) => (onPick(e.target.value), setShown(PAGE))}>
            {[...kinds].map(([key, t]) => (
              <option key={key} value={key}>{titleOf(t)}</option>
            ))}
          </select>
          <TakesChart key={chosen} takes={same} />
          <ul>
            {same.toReversed().slice(0, shown).map((t) => (
              <li key={t.when}>
                <a href={`#take-${t.when}`}>
                  <span>
                    <strong>{summarise(t.result).headline}</strong>
                    <small>{moment.format(t.when)}{!findSong(t.exercise) && `, from ${noteName(t.startingNote, usesFlats(findExercise(t.exercise)!, t.startingNote))}`}</small>
                  </span>
                  <span>{Math.round(distance(t.result))} cents off</span>
                </a>
              </li>
            ))}
          </ul>
          {same.length > shown && <button onClick={() => setShown(shown + PAGE)}>Show older takes</button>}
          <p className="hint">
            Your takes stay on this device and are never uploaded. {LASTING[lasting()]}
            {lasting() !== "until-closed" && " Results are kept for every take. The sound is kept for the newest 50 and the first of each exercise, but for only the newest five whole songs."}
          </p>
          <ConfirmButton question="Delete all your takes and recordings? This can’t be undone." onConfirm={onDeleteAll}>Delete all takes</ConfirmButton>
        </section>
      )}
    </main>
  );
}

/** Is it getting better? Says so only when the numbers really show it. */
function Verdict({ takes }: { takes: SavedTake[] }) {
  const trend = trendOf(takes);
  if (!trend)
    return (
      <>
        <h2>Too early to tell</h2>
        <p>{takes.length < ENOUGH_TAKES ? `After ${ENOUGH_TAKES} takes I can start to tell whether you’re getting closer to the notes. You have ${takes.length} so far.` : "Sing some of the same exercises again. I only compare each one with itself."}</p>
      </>
    );
  const before = Math.round(Math.max(0, trend.before));
  const now = Math.round(Math.max(0, trend.now));
  const change = `Across everything you’ve sung, your notes were about ${before} cents off when you started. Now it’s about ${now}.`;
  const better = now < before;
  if (trend.sure === "clear" && now !== before)
    return (
      <>
        <h2>{better ? "You’re getting closer to the notes" : "You’ve been further from the notes lately"}</h2>
        <p>{change} {better ? "That’s more than the usual ups and downs." : "A tired voice or a higher starting note can do that."}</p>
      </>
    );
  return (
    <>
      <h2>{trend.sure === "maybe" && better ? "Looks promising, but it’s early" : "No clear change yet"}</h2>
      <p>{change} Takes go up and down by themselves, and this could still be that.</p>
    </>
  );
}
