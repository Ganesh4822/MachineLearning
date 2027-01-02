import { useEffect, useRef, useState } from "react";
import { audio } from "../audio/context.ts";
import { CHIRPS, measureDelay } from "../audio/delay.ts";
import { explain } from "../problems.ts";

type Stage = { name: "waiting" } | { name: "listening"; count: number; microphone: string } | { name: "done" } | { name: "problem"; message: string };

interface Props {
  /** What was measured before, in seconds. */
  delay: number | null;
  /** Where to go afterwards. */
  back: string;
  onMeasured(delay: number): void;
}

/** Measures how late the headphones play what the app sends them. */
export function Headphones({ delay, back, onMeasured }: Props) {
  const [stage, setStage] = useState<Stage>({ name: "waiting" });
  const leaving = useRef(new AbortController());
  useEffect(() => {
    const control = (leaving.current = new AbortController());
    return () => control.abort(new Error("Left the screen"));
  }, []);

  async function measure() {
    const { signal } = leaving.current;
    try {
      const measured = await measureDelay(await audio(), signal, (count, microphone) => setStage({ name: "listening", count, microphone }));
      if (measured === null)
        return setStage({ name: "problem", message: "I couldn’t hear the chirps. Turn the volume up, hold one side of the headphones right against the microphone, and try again." });
      onMeasured(measured);
      setStage({ name: "done" });
    } catch (error) {
      if (!signal.aborted) setStage({ name: "problem", message: explain(error) });
    }
  }

  const { name } = stage;
  return (
    <main>
      <section className="stage">
        <h1>{name === "done" ? "Your headphones are ready" : "Set up your headphones"}</h1>
        {name === "done" ? (
          <>
            <p className="reading">{Math.round(delay! * 1000)} ms</p>
            <p>That’s how far behind they play. I’ll allow for it in every song. Measure again if you change headphones.</p>
          </>
        ) : (
          <>
            <p>Every pair plays a little late, and Bluetooth ones up to a third of a second. I measure that with a few chirps.</p>
            <ol>
              <li>Connect your headphones and turn them up to your usual volume.</li>
              <li>Take them off, and hold one side right against the microphone. On most phones it’s at the bottom, next to the charging port. On laptops it’s often beside or above the keyboard.</li>
            </ol>
          </>
        )}
        {name === "listening" && (
          <p aria-live="polite">
            Keep holding it there. Chirp {stage.count} of {CHIRPS}.
            {stage.microphone && <> The microphone is “{stage.microphone}”.</>}
          </p>
        )}
        <p className="problem" role="alert">{name === "problem" && stage.message}</p>
        <div className="buttons">
          {name === "done" ? (
            <>
              <a className="button main" href={back}>Done</a>
              <button className="quiet" onClick={measure}>Measure again</button>
            </>
          ) : (
            <>
              <button className="main" disabled={name === "listening"} onClick={measure}>{name === "problem" ? "Try again" : "Play the chirps"}</button>
              <a className="button quiet" href={back}>Cancel</a>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
