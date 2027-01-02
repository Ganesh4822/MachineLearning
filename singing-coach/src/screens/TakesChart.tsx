import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { distance } from "../coaching/progress.ts";
import type { SavedTake } from "../saved/store.ts";
import { average, IN_TUNE_CENTS } from "../scoring/score.ts";
import { summarise } from "../scoring/summary.ts";

const HEIGHT = 230;
const LEFT = 34;
const FIRST = LEFT + 10; // where the first dot goes
const RIGHT = 44; // room for the number at the end of the line
const TOP = 10;
const BOTTOM = 30;
const AVERAGE_OF = 5;

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
export const moment = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Every take of one exercise as a dot, closer to the notes higher up, with the average of the last few as a line. */
export function TakesChart({ takes }: { takes: SavedTake[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  useEffect(() => {
    const resized = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    resized.observe(box.current!);
    return () => resized.disconnect();
  }, []);

  const off = takes.map((t) => distance(t.result));
  const line = off.map((_, i) => average(off.slice(Math.max(0, i - AVERAGE_OF + 1), i + 1)));
  const most = Math.max(...off) > 50 ? 100 : 50;
  const gap = (width - FIRST - RIGHT) / Math.max(1, takes.length - 1);
  const x = (i: number) => (takes.length === 1 ? FIRST + gap / 2 : FIRST + i * gap);
  const y = (cents: number) => TOP + (cents / most) * (HEIGHT - TOP - BOTTOM);
  const radius = gap >= 11 || takes.length === 1 ? 4 : 2.5;
  const last = takes.length - 1;
  const averaged = takes.length >= AVERAGE_OF;
  const picked = chosen === null ? null : takes[Math.min(chosen, last)];

  const choose = (e: PointerEvent<SVGSVGElement>) => {
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setChosen(Math.max(0, Math.min(last, Math.round((at - FIRST) / gap))));
  };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    setChosen((c) => Math.max(0, Math.min(last, (c ?? (by < 0 ? last + 1 : -1)) + by)));
  };

  return (
    <figure className="chart" ref={box}>
      <figcaption aria-live="polite">
        {picked ? (
          <>
            <strong>{Math.round(distance(picked.result))} cents off</strong> on {day.format(picked.when)}
            <br />
            {summarise(picked.result).headline}
          </>
        ) : (
          `How far off each take was, in cents.${averaged ? " The line averages the last five." : ""}`
        )}
      </figcaption>
      {width > FIRST + RIGHT && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          tabIndex={0}
          aria-label={`${takes.length} takes. The latest was ${Math.round(off[last]!)} cents off on average, the first ${Math.round(off[0]!)}. Every take is in the list below.`}
          onPointerDown={choose}
          onPointerMove={choose}
          onPointerLeave={(e) => e.pointerType === "mouse" && setChosen(null)}
          onKeyDown={step}
        >
          <rect className="band" x={LEFT} y={y(0)} width={width - LEFT} height={y(IN_TUNE_CENTS) - y(0)} />
          {Array.from({ length: most / 25 + 1 }, (_, i) => i * 25).map((cents) => (
            <g key={cents}>
              <line className="grid" x1={LEFT} x2={width} y1={y(cents)} y2={y(cents)} />
              <text x={LEFT - 8} y={y(cents)} textAnchor="end" dominantBaseline="central">{cents}</text>
            </g>
          ))}
          <text className="good" x={width - 6} y={y(0) + 14} textAnchor="end">In tune</text>
          {chosen !== null && <line className="cross" x1={x(Math.min(chosen, last))} x2={x(Math.min(chosen, last))} y1={TOP} y2={HEIGHT - BOTTOM} />}
          {off.map((cents, i) => <circle key={takes[i]!.when} className={chosen === i ? "dot chosen" : "dot"} cx={x(i)} cy={y(cents)} r={chosen === i ? 5 : radius} />)}
          {averaged && (
            <>
              <polyline className="average" points={line.slice(AVERAGE_OF - 1).map((cents, i) => `${x(i + AVERAGE_OF - 1)},${y(cents)}`).join(" ")} />
              <circle className="end" cx={x(last)} cy={y(line[last]!)} r={5} />
              <text className="latest" x={x(last) + 12} y={y(line[last]!)} dominantBaseline="central">{Math.round(line[last]!)}</text>
            </>
          )}
          <text x={LEFT} y={HEIGHT - 8}>{day.format(takes[0]!.when)}</text>
          {last > 0 && <text x={width - RIGHT} y={HEIGHT - 8} textAnchor="end">{day.format(takes[last]!.when)}</text>}
        </svg>
      )}
    </figure>
  );
}
