import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { withScreenOn } from "../audio/awake.ts";
import { audio, until } from "../audio/context.ts";
import { playNotes, playSamples } from "../audio/guide.ts";
import { recordTake, type Take, type TakeProgress } from "../audio/take.ts";
import { defaultStartingNote, fitsRange, startingNoteLimits, targetsFor, usesFlats, type Exercise, type Target, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { LivePitch } from "../pitch/live.ts";
import { explain } from "../problems.ts";
import type { NoteResult, PitchFrame } from "../scoring/score.ts";
import { describeNote, summarise } from "../scoring/summary.ts";
import { PitchGraph, type Moment } from "./PitchGraph.tsx";

export function Practice({ exercise, range }: { exercise: Exercise; range: VoiceRange }) {
  const [startingNote, setStartingNote] = useState(() => defaultStartingNote(exercise, range));
  const { lowest, highest } = startingNoteLimits(exercise, range);
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href="#" aria-label="Back to the exercises">←</a>
        <h1>{exercise.name}</h1>
        <div className="stepper" role="group" aria-label="Starting note">
          <button aria-label="Start lower" disabled={startingNote <= lowest} onClick={() => setStartingNote(startingNote - 1)}>−</button>
          <output>{noteName(startingNote, usesFlats(exercise, startingNote))}</output>
          <button aria-label="Start higher" disabled={startingNote >= highest} onClick={() => setStartingNote(startingNote + 1)}>+</button>
        </div>
      </header>
      {/* A new starting note is a new tune, so start fresh. */}
      <Tune key={startingNote} exercise={exercise} startingNote={startingNote} reachable={fitsRange(exercise, range)} />
    </main>
  );
}

type Stage =
  | { name: "idle" | "listening" | "ready" | "singing" | "checking" }
  | { name: "done"; take: Take }
  | { name: "problem"; message: string };

const SAY = { listening: "Listen…", ready: "Get ready", singing: "Sing!", checking: "Checking…" };

function Tune({ exercise, startingNote, reachable }: { exercise: Exercise; startingNote: number; reachable: boolean }) {
  const targets = useMemo(() => targetsFor(exercise, startingNote), [exercise, startingNote]);
  const flats = usesFlats(exercise, startingNote);
  const tune = useTune(targets);
  const { stage, replaying } = tune;
  const take = stage.name === "done" ? stage.take : null;
  const summary = take && summarise(take.result);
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
        countIn={stage.name === "ready"}
        label={`${targets.length === 1 ? "One note" : `${targets.length} notes`}: ${targets.map((t) => noteName(t.midi, flats)).join(", ")}`}
      />
      <section className="panel">
        <div aria-live="polite">
          {stage.name === "problem" && <p className="problem" role="alert">{stage.message}</p>}
          {busy && <h2>{SAY[stage.name as keyof typeof SAY]}</h2>}
          {stage.name === "idle" && (
            <p>{reachable ? "Listen to the tune, then sing it back on “ah” or “la”." : "This one is wider than your range. Leave out any note that feels like a strain."}</p>
          )}
          {summary && (
            <>
              <h2>{summary.headline}</h2>
              {summary.detail && <p>{summary.detail}</p>}
            </>
          )}
        </div>
        <div className="buttons">
          {busy ? (
            <button className="main" disabled={stage.name === "checking"} onClick={tune.stop}>Stop</button>
          ) : (
            <button className="main" onClick={() => tune.sing(!take)}>{take ? "Sing it again" : "Start"}</button>
          )}
          {!busy && <button onClick={() => tune.replay()}>Hear the tune</button>}
          {take && <button onClick={() => tune.replay(take)}>Hear yourself</button>}
        </div>
        {take && targets.length > 1 && <Notes notes={take.result.notes} flats={flats} />}
        {take?.result.notes.some((n) => n.cents !== null) && <p className="hint">100 cents is one semitone: the step from one piano key to the next. Within 25 counts as in tune.</p>}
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
function useTune(targets: Target[]) {
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  const [replaying, setReplaying] = useState(false);
  const running = useRef(new AbortController());
  const live = useRef<{ ctx: AudioContext; start: number; pitch?: LivePitch } | null>(null);
  const line = useRef<PitchFrame[]>([]);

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
      const take = await withScreenOn(() => recordTake(ctx, targets, { hearFirst, signal }, progress));
      line.current = take.frames; // the careful readings replace the quick ones
      setStage({ name: "done", take });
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
