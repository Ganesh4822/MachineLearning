import { useEffect, useState } from "react";
import type { Target } from "../music/exercises.ts";
import { nameOfLine, type Song } from "../songs/song.ts";

interface Props {
  song: Song;
  /** The only line to show, or all of them in turn. */
  line?: number;
  targets: Target[];
  /** Seconds from the start, or null while nothing plays. */
  clock(): number | null;
  moving: boolean;
}

/** The words of a song as they are sung: the line that's on now, with the next one below it. */
export function Words({ song, line, targets, clock, moving }: Props) {
  const lines = line === undefined ? song.lines : [song.lines[line]!];
  const begin = lines[0]!.from;
  const [now, setNow] = useState(-1); // the note being sung, counting from the first one here
  const [shown, setShown] = useState(0);

  useEffect(() => {
    setNow(-1);
    setShown(0);
    if (!moving) return;
    let frame = 0;
    const follow = () => {
      const time = clock() ?? -1;
      const note = targets.findLastIndex((t) => t.start <= time);
      const on = lines.findIndex((l) => note < l.to - begin);
      // Move on as soon as a line is over, to leave time for reading the next one.
      const over = note >= 0 && note === lines[on]!.to - begin - 1 && time > targets[note]!.end;
      setNow(note);
      setShown(over && on + 1 < lines.length ? on + 1 : on);
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [song, line, targets, clock, moving]);

  const { from, to } = lines[shown]!;
  return (
    <div className="words">
      <p>{song.words!.slice(from, to).map((word, i) => <span key={from + i} className={from + i - begin <= now ? "sung" : undefined}>{word}</span>)}</p>
      {line === undefined && <p>{shown + 1 < lines.length ? nameOfLine(song, shown + 1) : ""}</p>}
    </div>
  );
}
