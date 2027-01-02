import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { withScreenOn } from "../audio/awake.ts";
import { audio, until } from "../audio/context.ts";
import { playNotes, playSamples } from "../audio/guide.ts";
import { recordTake, type Take, type TakeProgress } from "../audio/take.ts";
import { describeHeld } from "../coaching/shape.ts";
import type { Performance } from "../coaching/tips.ts";
import { beatLength, defaultStartingNote, fitsRange, startingNoteLimits, targetsFor, usesFlats, type Exercise, type Setup, type Target, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { LivePitch } from "../pitch/live.ts";
import { explain } from "../problems.ts";
import type { NoteResult, PitchFrame } from "../scoring/score.ts";
import { describeNote, summarise } from "../scoring/summary.ts";
import { PitchGraph, type Moment } from "./PitchGraph.tsx";
import { Tips } from "./Tips.tsx";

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
  onTake(setup: Required<Setup>, take: Take): void;
}

export function Practice({ exercise, range, setup, onAdjust, ...rest }: Props) {
  const { lowest, highest } = startingNoteLimits(exercise, range);
  const now: Required<Setup> = { exercise: exercise.id, startingNote: setup?.startingNote ?? defaultStartingNote(exercise, range), slow: setup?.slow ?? false };
  const startOn = (startingNote: number) => onAdjust({ ...now, startingNote });
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href="#" aria-label="Back to the exercises">←</a>
        <h1>{exercise.name}</h1>
      </header>
      <div className="settings">
        <div className="stepper" role="group" aria-label="Starting note">
          <span>Start on</span>
          <button aria-label="Start lower" disabled={now.startingNote <= lowest} onClick={() => startOn(now.startingNote - 1)}>−</button>
          <output>{noteName(now.startingNote, usesFlats(exercise, now.startingNote))}</output>
          <button aria-label="Start higher" disabled={now.startingNote >= highest} onClick={() => startOn(now.startingNote + 1)}>+</button>
        </div>
        <label>
          <input type="checkbox" checked={now.slow} onChange={(e) => onAdjust({ ...now, slow: e.target.checked })} />
          Slow
        </label>
      </div>
      {/* A new starting note or speed is a new tune, so start fresh. */}
      <Tune key={`${now.startingNote} ${now.slow}`} exercise={exercise} setup={now} range={range} {...rest} />
    </main>
  );
}

type Stage =
  | { name: "idle" | "listening" | "ready" | "singing" | "checking" }
  | { name: "done"; take: Take }
  | { name: "problem"; message: string };

const SAY = { listening: "Listen…", ready: "Get ready", singing: "Sing!", checking: "Checking…" };

interface TuneProps extends Pick<Props, "exercise" | "range" | "takes" | "onPractise"> {
  setup: Required<Setup>;
  onTake?: Props["onTake"];
  /** A saved take to look back at. Without one, this is for singing a new take. */
  opened?: Take;
  children?: ReactNode;
}

/** The tune, the singing, and the result. */
export function Tune({ exercise, setup, range, takes, onPractise, onTake, opened, children }: TuneProps) {
  const targets = useMemo(() => targetsFor(exercise, setup.startingNote, setup.slow), [exercise, setup.startingNote, setup.slow]);
  const beat = beatLength(setup.slow);
  const flats = usesFlats(exercise, setup.startingNote);
  const tune = useTune(targets, beat, opened, (take) => onTake?.(setup, take));
  const { stage, replaying } = tune;
  const take = stage.name === "done" ? stage.take : null;
  const heard = take?.result.notes.some((n) => n.cents !== null);
  const summary = take && summarise(take.result);
  const held = take && describeHeld(take.shapes);
  const busy = stage.name in SAY;

  return (
    <>
      <PitchGraph
        targets={targets}
        flats={flats}
        results={take?.result.notes}
        octaves={take?.result.octaves}
        look={tune.look}
        moving={replaying || stage.name === "listening" || stage.name === "ready" || stage.name === "singing"}
        countIn={stage.name === "ready" ? beat : undefined}
        label={`${targets.length === 1 ? "One note" : `${targets.length} notes`}: ${targets.map((t) => noteName(t.midi, flats)).join(", ")}`}
      />
      <section className="panel">
        <div aria-live="polite">
          {stage.name === "problem" && <p className="problem" role="alert">{stage.message}</p>}
          {busy && <h2>{SAY[stage.name as keyof typeof SAY]}</h2>}
          {stage.name === "idle" && (
            <p>{fitsRange(exercise, range) ? "Listen to the tune, then sing it back on “ah” or “la”." : "This one is wider than your range. Leave out any note that feels like a strain."}</p>
          )}
          {summary && (
            <>
              <h2>{summary.headline}</h2>
              {summary.detail && <p>{summary.detail}</p>}
              {targets.length === 1 && held && <p>{held}</p>}
            </>
          )}
        </div>
        {take && heard && <Tips take={{ ...setup, result: take.result, shapes: take.shapes }} takes={takes} range={range} onPractise={onPractise} />}
        {/* Stays in view while the tips above it are read. */}
        <div className="action">
          {busy ? (
            <button className="main" disabled={stage.name === "checking"} onClick={tune.stop}>Stop</button>
          ) : opened ? (
            <button className="main" onClick={() => onPractise(setup)}>Sing this one again</button>
          ) : (
            <button className="main" onClick={() => tune.sing(!take)}>{take ? "Sing it again" : "Start"}</button>
          )}
        </div>
        {!busy && (
          <div className="buttons">
            <button onClick={() => tune.replay()}>Hear the tune</button>
            {take && take.samples.length > 0 && <button onClick={() => tune.replay(take)}>Hear yourself</button>}
          </div>
        )}
        {take && targets.length > 1 && <Notes notes={take.result.notes} flats={flats} />}
        {targets.length > 1 && held && <p>{held}</p>}
        {heard && <p className="hint">100 cents is one semitone: the step from one piano key to the next. Within 25 counts as in tune.</p>}
        {children}
      </section>
    </>
  );
}

function Notes({ notes, flats }: { notes: NoteResult[]; flats: boolean }) {
  return (
    <ol className="notes">
      {notes.map((note, i) => (
        <li key={i} className={note.verdict}>
          <strong>{noteName(note.target.midi, flats)}</strong>
          <span className="meter" aria-hidden="true">
            {note.cents !== null && <i style={{ left: `${50 + Math.max(-100, Math.min(100, note.cents)) / 2}%` }} />}
          </span>
          <span>{describeNote(note, flats)}</span>
        </li>
      ))}
    </ol>
  );
}

/** Runs one tune: singing it, and playing it back. */
function useTune(targets: Target[], beat: number, opened: Take | undefined, onTake: (take: Take) => void) {
  const [stage, setStage] = useState<Stage>(opened ? { name: "done", take: opened } : { name: "idle" });
  const [replaying, setReplaying] = useState(false);
  const running = useRef(new AbortController());
  const live = useRef<{ ctx: AudioContext; start: number; pitch?: LivePitch } | null>(null);
  const line = useRef<PitchFrame[]>(opened?.frames ?? []);

  const begin = () => {
    running.current.abort(new Error("Something else started"));
    live.current = null;
    setReplaying(false);
    return (running.current = new AbortController()).signal;
  };
  useEffect(() => () => running.current.abort(new Error("Left the screen")), []);

  // Called on every screen refresh while something is moving.
  const look = useCallback((): Moment => {
    if (!live.current) return { time: null, line: line.current };
    const { ctx, start, pitch } = live.current;
    const time = ctx.currentTime - start;
    if (pitch && time > -0.2) line.current.push({ time: time - pitch.delay, midi: pitch.read() });
    return { time, line: line.current };
  }, []);

  async function sing(hearFirst: boolean) {
    const signal = begin();
    line.current = [];
    try {
      const ctx = await audio();
      const progress: TakeProgress = {
        listening(start) {
          live.current = { ctx, start };
          setStage({ name: "listening" });
        },
        ready(start, mic) {
          live.current = { ctx, start, pitch: new LivePitch(mic.analyser) };
          setStage({ name: "ready" });
        },
        singing: () => setStage({ name: "singing" }),
        checking() {
          live.current = null;
          setStage({ name: "checking" });
        },
      };
      const take = await withScreenOn(() => recordTake(ctx, targets, { beat, hearFirst, signal }, progress));
      line.current = take.frames; // the careful readings replace the quick ones
      setStage({ name: "done", take });
      if (take.result.notes.some((n) => n.cents !== null)) onTake(take);
    } catch (error) {
      if (!signal.aborted) setStage({ name: "problem", message: explain(error) });
    }
  }

  function stop() {
    begin();
    line.current = [];
    setStage({ name: "idle" });
  }

  /** Play the tune, or a take, with the playhead moving along. */
  async function replay(take?: Take) {
    const signal = begin();
    try {
      const ctx = await audio();
      const start = ctx.currentTime + 0.15 + (take?.before ?? 0);
      const silence = take ? playSamples(ctx, take.samples, take.sampleRate, start - take.before) : playNotes(ctx, targets, start);
      live.current = { ctx, start: start + (ctx.outputLatency || 0) };
      setReplaying(true);
      await until(ctx, start + targets.at(-1)!.end + 0.3, signal).finally(silence);
      live.current = null;
      setReplaying(false);
    } catch (error) {
      if (!signal.aborted) setStage({ name: "problem", message: explain(error) });
    }
  }

  return { stage, replaying, look, sing, stop, replay };
}
