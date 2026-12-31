import { useEffect, useRef, useState } from "react";
import { audio, until } from "../audio/context.ts";
import { Microphone } from "../audio/microphone.ts";
import type { VoiceRange } from "../music/exercises.ts";
import { noteName } from "../music/notes.ts";
import { analyse } from "../pitch/analyse.ts";
import { heldNotes } from "../pitch/held.ts";
import { LivePitch } from "../pitch/live.ts";
import { explain } from "../problems.ts";
import { Keyboard } from "./Keyboard.tsx";

const LONGEST = 12; // seconds
const NARROWEST = 5; // semitones

type Stage = { name: "waiting" } | { name: "listening" } | { name: "checking" } | { name: "problem"; message: string };

export function FindRange({ onDone }: { onDone: (range: VoiceRange) => void }) {
  const [low, setLow] = useState<number | null>(null);
  const [high, setHigh] = useState<number | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "waiting" });
  const [now, setNow] = useState<number | null>(null);
  const leaving = useRef(new AbortController());
  const finish = useRef<() => void>(() => {});

  useEffect(() => {
    const control = (leaving.current = new AbortController());
    return () => control.abort(new Error("Left the screen"));
  }, []);

  const step = low === null ? "low" : "high";

  async function listen() {
    const { signal } = leaving.current;
    let refresh = 0;
    try {
      const ctx = await audio();
      const mic = await Microphone.open(ctx);
      let samples: Float32Array<ArrayBuffer>;
      try {
        signal.throwIfAborted();
        setStage({ name: "listening" });
        const pitch = new LivePitch(mic.analyser);
        const show = () => {
          setNow(pitch.read());
          refresh = requestAnimationFrame(show);
        };
        show();
        const began = ctx.currentTime;
        const pressed = new Promise<void>((resolve) => (finish.current = resolve));
        await Promise.race([pressed, until(ctx, began + LONGEST, signal)]);
        samples = mic.recording(began, ctx.currentTime);
      } finally {
        cancelAnimationFrame(refresh);
        mic.close();
      }
      setNow(null);
      setStage({ name: "checking" });
      const held = heldNotes(await analyse(samples, ctx.sampleRate));
      signal.throwIfAborted();
      if (!held) return setStage({ name: "problem", message: "I couldn’t hear a steady note. Hold it for a second or two, a little closer to the phone." });
      if (step === "low") setLow(held.low);
      else if (held.high - low! < NARROWEST)
        return setStage({ name: "problem", message: `That was ${noteName(held.high)}, too close to your lowest note (${noteName(low!)}). Slide up as high as is still comfortable, then hold it.` });
      else setHigh(held.high);
      setStage({ name: "waiting" });
    } catch (error) {
      if (!signal.aborted) setStage({ name: "problem", message: explain(error) });
    }
  }

  const restart = () => {
    setLow(null);
    setHigh(null);
    setStage({ name: "waiting" });
  };

  if (low !== null && high !== null)
    return (
      <main>
        <section className="stage">
          <h1>{noteName(low)} to {noteName(high)}</h1>
          <Keyboard low={low} high={high} label={`Your range, from ${noteName(low)} to ${noteName(high)}`} />
          <p>That’s your comfortable range. Every exercise will stay inside it.</p>
          <div className="buttons">
            <button className="main" onClick={() => onDone({ low, high })}>Use this range</button>
            <button className="quiet" onClick={restart}>Start again</button>
          </div>
        </section>
      </main>
    );

  return (
    <main>
      <section className="stage">
        <h1>{step === "low" ? "Your lowest note" : "Your highest note"}</h1>
        <Keyboard low={low ?? undefined} high={low ?? undefined} now={now} label="A piano keyboard showing the note you are singing" />
        <p className="reading">{stage.name === "listening" ? (now === null ? "…" : noteName(now)) : stage.name === "checking" ? "Checking" : low === null ? "" : `Lowest: ${noteName(low)}`}</p>
        <p>
          {step === "low"
            ? "Sing “ah” and slide down. Stop where it still feels comfortable, and hold that note for a second or two."
            : "Now slide up. Stop before it feels like a strain, and hold that note for a second or two."}
        </p>
        <p className="problem" role="alert">{stage.name === "problem" && stage.message}</p>
        <div className="buttons">
          {stage.name === "listening" ? (
            <button className="main" onClick={() => finish.current()}>Done</button>
          ) : (
            <button className="main" disabled={stage.name === "checking"} onClick={listen}>{stage.name === "problem" ? "Try again" : "Start"}</button>
          )}
          <a className="button quiet" href="#">Cancel</a>
        </div>
      </section>
    </main>
  );
}
