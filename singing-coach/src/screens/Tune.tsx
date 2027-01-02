import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { withScreenOn } from "../audio/awake.ts";
import { audio, until } from "../audio/context.ts";
import type { Player } from "../audio/player.ts";
import { Overheard } from "../audio/singalong.ts";
import type { Take, TakeProgress } from "../audio/take.ts";
import { describeHeld } from "../coaching/shape.ts";
import type { Performance } from "../coaching/tips.ts";
import { targetsFor, usesFlats, type Chosen, type Exercise, type Setup, type VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { LivePitch } from "../pitch/live.ts";
import { explain } from "../problems.ts";
import { room, type NoteResult, type PitchFrame } from "../scoring/score.ts";
import { describeNote, summarise } from "../scoring/summary.ts";
import type { Song } from "../songs/song.ts";
import { PitchGraph, type Moment } from "./PitchGraph.tsx";
import { Tips } from "./Tips.tsx";
import { Words } from "./Words.tsx";

type Stage =
  | { name: "idle" | "listening" | "ready" | "singing" | "checking" }
  | { name: "done"; take: Take }
  | { name: "problem"; message: string; overheard: boolean };

const SAY = { listening: "Listen…", ready: "Get ready", singing: "Sing!", checking: "Checking…" };

interface Props {
  /** An exercise or a song. */
  exercise: Exercise | Song;
  setup: Chosen;
  range: VoiceRange;
  player: Player;
  /** All takes so far, oldest first. */
  takes: Performance[];
  /** What to say before the first take. */
  hint: ReactNode;
  /** Something to do before singing. It's shown in place of the start button. */
  first?: ReactNode;
  /** Words for the start button. */
  start?: string;
  /** A take to begin with, to look back at. */
  opened?: Take;
  /** Go and practise something, maybe something else. */
  onPractise(setup: Setup): void;
  /** Left out when only looking back: then the start button goes to where it can be sung. */
  onTake?(setup: Chosen, take: Take): void;
  children?: ReactNode;
}

/** The tune, the singing, and the result. */
export function Tune({ exercise, setup, range, player, takes, hint, first, start, opened, onPractise, onTake, children }: Props) {
  const song = "band" in exercise ? exercise : undefined;
  const targets = useMemo(() => targetsFor(exercise, setup.startingNote, setup.slow, setup.line), [exercise, setup.startingNote, setup.slow, setup.line]);
  const flats = usesFlats(exercise, setup.startingNote);
  const tune = useTune(player, targets.at(-1)!.end, opened, (take) => onTake?.(setup, take));
  const { stage, replaying } = tune;
  const take = stage.name === "done" ? stage.take : null;
  const heard = take?.result.notes.some((n) => n.cents !== null);
  const summary = take && summarise(take.result);
  const held = take && describeHeld(take.shapes);
  const busy = stage.name in SAY;
  const moving = !!replaying || stage.name === "listening" || stage.name === "ready" || stage.name === "singing";
  const words = song?.words?.slice(setup.line === undefined ? 0 : song.lines[setup.line]!.from);
  const wholeSong = song && setup.line === undefined && song.lines.length > 1; // too long for a list of every note: its lines say more
  const begin = start ?? "Start";

  return (
    <>
      <PitchGraph
        targets={targets}
        flats={flats}
        results={take?.result.notes}
        octaves={take?.result.octaves}
        look={tune.look}
        moving={moving}
        countIn={stage.name === "ready" ? tune.beat : undefined}
        label={wholeSong ? `${targets.length} notes` : `${targets.length === 1 ? "One note" : `${targets.length} notes`}: ${targets.map((t) => noteName(t.midi, flats)).join(", ")}`}
      />
      {song?.words && <Words song={song} line={setup.line} targets={targets} clock={tune.clock} moving={moving} />}
      <section className="panel">
        <div aria-live="polite">
          {stage.name === "problem" && <p className="problem" role="alert">{stage.message}</p>}
          {busy && <h2>{SAY[stage.name as keyof typeof SAY]}</h2>}
          {wholeSong && tune.mayGoDark && (stage.name === "ready" || stage.name === "singing") && <p>Touch the screen now and then, so that it stays on.</p>}
          {stage.name === "idle" && <p>{hint}</p>}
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
          {stage.name === "singing" && song ? (
            <button className="main" onClick={tune.finish}>Finish here</button>
          ) : busy ? (
            <button className="main" disabled={stage.name === "checking"} onClick={tune.stop}>Stop</button>
          ) : !onTake ? (
            <button className="main" onClick={() => onPractise(setup)}>Sing this one again</button>
          ) : stage.name === "problem" && stage.overheard ? (
            <div className="buttons">
              <button className="main" onClick={() => tune.sing(false)}>Try again</button>
              <button onClick={() => tune.sing(false, true)}>Sing anyway</button>
            </div>
          ) : (
            (stage.name === "idle" && first) || <button className="main" onClick={() => tune.sing(!take)}>{take && !start ? "Sing it again" : begin}</button>
          )}
        </div>
        {!busy && (
          <div className="buttons">
            <button onClick={() => (replaying === "tune" ? tune.silence() : tune.replay())}>{replaying === "tune" ? "Stop" : "Hear the tune"}</button>
            {take && take.samples.length > 0 && <button onClick={() => (replaying === "take" ? tune.silence() : tune.replay(take))}>{replaying === "take" ? "Stop" : "Hear yourself"}</button>}
          </div>
        )}
        {take && targets.length > 1 && !wholeSong && <Notes notes={take.result.notes} flats={flats} words={words} />}
        {targets.length > 1 && held && <p>{held}</p>}
        {heard && (
          <p className="hint">
            100 cents is one semitone: the step from one piano key to the next. Within 25 counts as in tune.
            {targets.some((t) => room(t) > 1) && " Quick notes, under a third of a second, get twice the room."}
          </p>
        )}
        {!busy && children}
      </section>
    </>
  );
}

function Notes({ notes, flats, words }: { notes: NoteResult[]; flats: boolean; words?: string[] }) {
  return (
    <ol className={words ? "notes worded" : "notes"}>
      {notes.map((note, i) => (
        <li key={i} className={note.verdict}>
          <strong>
            {noteName(note.target.midi, flats)}
            {words && <small>{words[i]?.trim() || "–"}</small>}
          </strong>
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
function useTune(player: Player, length: number, opened: Take | undefined, onTake: (take: Take) => void) {
  const [stage, setStage] = useState<Stage>(opened ? { name: "done", take: opened } : { name: "idle" });
  const [replaying, setReplaying] = useState<"tune" | "take" | null>(null);
  const [beat, setBeat] = useState<number>();
  const [mayGoDark, setMayGoDark] = useState(false); // the screen, on a phone that can't be told to keep it on
  const running = useRef(new AbortController());
  const live = useRef<{ ctx: AudioContext; start: number; lag: number; pitch?: LivePitch } | null>(null);
  const line = useRef<PitchFrame[]>(opened?.frames ?? []);
  const finish = useRef(() => {});

  const begin = () => {
    running.current.abort(new Error("Something else started"));
    live.current = null;
    setReplaying(null);
    return (running.current = new AbortController()).signal;
  };
  useEffect(() => () => running.current.abort(new Error("Left the screen")), []);

  /** Seconds from the start of the tune, or null if nothing is playing. */
  const clock = useCallback(() => (live.current ? live.current.ctx.currentTime - live.current.start : null), []);

  // Called on every screen refresh while something is moving.
  const look = useCallback((): Moment => {
    const time = clock();
    const { pitch, lag } = live.current ?? {};
    if (time !== null && pitch && time > -0.2) line.current.push({ time: time - pitch.delay - lag!, midi: pitch.read() });
    return { time, line: line.current };
  }, [clock]);

  async function sing(hearFirst: boolean, anyway = false) {
    const signal = begin();
    line.current = [];
    try {
      const ctx = await audio();
      const progress: TakeProgress = {
        listening(start) {
          live.current = { ctx, start, lag: 0 };
          setStage({ name: "listening" });
        },
        ready(start, mic, lag, beat) {
          live.current = { ctx, start, lag, pitch: new LivePitch(mic.analyser) };
          setBeat(beat);
          setStage({ name: "ready" });
        },
        singing: () => setStage({ name: "singing" }),
        checking() {
          live.current = null;
          setStage({ name: "checking" });
        },
      };
      const enough = new Promise<void>((resolve) => (finish.current = resolve));
      const take = await withScreenOn(
        () => player.record(ctx, { hearFirst, anyway, enough, signal }, progress),
        () => setMayGoDark(matchMedia("(pointer: coarse)").matches),
      );
      if (!take) return stop();
      line.current = take.frames; // the careful readings replace the quick ones
      setStage({ name: "done", take });
      if (take.result.notes.some((n) => n.cents !== null)) onTake(take);
    } catch (error) {
      live.current = null;
      if (!signal.aborted) setStage({ name: "problem", message: explain(error), overheard: error instanceof Overheard });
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
      const silence = player.play(ctx, start, take);
      live.current = { ctx, start: start + (player.heardAfter ?? (ctx.outputLatency || 0)), lag: 0 };
      setReplaying(take ? "take" : "tune");
      await until(ctx, start + length + 0.3, signal).finally(silence);
      live.current = null;
      setReplaying(null);
    } catch (error) {
      if (!signal.aborted) setStage({ name: "problem", message: explain(error), overheard: false });
    }
  }

  return { stage, replaying, beat, mayGoDark, look, clock, sing, stop, replay, silence: () => void begin(), finish: () => finish.current() };
}
