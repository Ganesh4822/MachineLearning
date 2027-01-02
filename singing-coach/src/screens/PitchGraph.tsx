import { useEffect, useRef } from "react";
import type { Target } from "../music/exercises.ts";
import { isBlackKey, noteName } from "../music/notes.ts";
import { IN_TUNE_CENTS, room, type NoteResult, type PitchFrame, type Verdict } from "../scoring/score.ts";

export interface Moment {
  /** Seconds from the start of the tune, or null to hide the playhead. Negative while counting in. */
  time: number | null;
  line: PitchFrame[];
}

interface Props {
  targets: Target[];
  flats: boolean;
  results?: NoteResult[];
  /** Octaves the singer was away from the tune. The line is moved by this much so it can be compared. */
  octaves?: number;
  /** What to draw now. Called for every screen refresh while `moving`. */
  look: () => Moment;
  moving: boolean;
  /** Seconds per beat, to show the beats left before singing starts. */
  countIn?: number;
  label: string;
}

const LACQUER = "#17141a";
const ROW = "#211d26";
const EDGE = "#37313e";
const IVORY = "#fff6e6";
const FELT = "#ff4d62";
const BLOCK: Record<Verdict | "waiting", [block: string, bullseye: string]> = {
  waiting: ["#4b4453", "#776e82"],
  "in-tune": ["#145c50", "#2fb79c"],
  "slightly-off": ["#6d4712", "#d98c25"],
  off: ["#6f2430", "#dd4358"],
  missed: ["#2c2732", "#2c2732"],
};
const KEYS = 46; // width of the piano keys on the left
const MARGIN = 4; // semitones shown above and below the tune
const SPARE = 0.35; // seconds shown before and after it
// Tunes longer than this move past while they play, so many seconds at a time. They stand still to look back on.
const LONGEST = 14;
const AT_A_TIME = 7;
const PLAYHEAD = 0.3; // how far along it is then, as a share of the width
const COUNTED = 3; // the last beats before the singing, shown in large numbers

export function PitchGraph({ targets, flats, results, octaves = 0, look, moving, countIn, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current!;
    const g = element.getContext("2d")!;
    let frame = 0;

    const notes = targets.map((t) => t.midi);
    // At least 14 semitones tall, so a voice in another octave always has somewhere to go.
    const extra = Math.max(0, 14 - (Math.max(...notes) - Math.min(...notes) + MARGIN * 2)) / 2;
    const bottom = Math.min(...notes) - MARGIN - Math.ceil(extra);
    const top = Math.max(...notes) + MARGIN + Math.ceil(extra);
    const length = targets.at(-1)!.end;

    const draw = () => {
      const { time, line } = look();
      const from = time !== null && length > LONGEST ? time - AT_A_TIME * PLAYHEAD : -SPARE;
      const to = time !== null && length > LONGEST ? from + AT_A_TIME : length + SPARE;
      const width = element.clientWidth;
      const height = element.clientHeight;
      const sharp = window.devicePixelRatio || 1;
      if (element.width !== Math.round(width * sharp) || element.height !== Math.round(height * sharp)) {
        element.width = Math.round(width * sharp);
        element.height = Math.round(height * sharp);
      }
      g.setTransform(sharp, 0, 0, sharp, 0, 0);
      const row = height / (top - bottom + 1);
      const x = (time: number) => KEYS + ((time - from) / (to - from)) * (width - KEYS);
      const y = (midi: number) => (top - midi + 0.5) * row; // the middle of the note's row
      const font = (size: number, weight = 600) => (g.font = `${weight} ${size}px system-ui, sans-serif`);

      g.fillStyle = LACQUER;
      g.fillRect(0, 0, width, height);
      for (let m = bottom; m <= top; m++) {
        if (!isBlackKey(m)) {
          g.fillStyle = ROW;
          g.fillRect(KEYS, y(m) - row / 2 + 0.5, width - KEYS, row - 1);
        }
      }

      const gap = Math.min(3, (x(1) - x(0)) * 0.05); // between notes; less when a whole song is squeezed in
      targets.forEach((target, i) => {
        if (target.end < from || target.start > to) return;
        const result = results?.[i];
        const [block, bullseye] = BLOCK[result?.verdict ?? "waiting"];
        const left = x(target.start) + gap / 2;
        const wide = x(target.end) - x(target.start) - gap;
        const inner = (row * IN_TUNE_CENTS * 2 * room(target)) / 100;
        g.fillStyle = block;
        g.beginPath();
        g.roundRect(left, y(target.midi) - row / 2, wide, row, Math.min(5, row / 2));
        g.fill();
        g.fillStyle = bullseye;
        g.beginPath();
        g.roundRect(left, y(target.midi) - inner / 2, wide, inner, Math.min(3, inner / 2));
        g.fill();
      });

      // Piano keys, drawn over the rows so they always look solid.
      g.fillStyle = LACQUER;
      g.fillRect(0, 0, KEYS, height);
      g.fillStyle = IVORY;
      g.fillRect(0, 0, KEYS - 4, height);
      for (let m = bottom; m <= top; m++) {
        if (isBlackKey(m)) {
          g.fillStyle = LACQUER;
          g.beginPath();
          g.roundRect(-4, y(m) - row / 2 + 1, KEYS * 0.62, row - 2, 2.5);
          g.fill();
        } else if (!isBlackKey(m - 1)) {
          g.fillStyle = "#cfc6b6";
          g.fillRect(0, y(m) + row / 2 - 0.5, KEYS - 4, 1);
        }
      }
      g.textBaseline = "middle";
      g.textAlign = "right";
      font(Math.min(12, row * 0.95), 700);
      for (const m of new Set(notes)) {
        g.fillStyle = isBlackKey(m) ? IVORY : LACQUER;
        g.textAlign = isBlackKey(m) ? "left" : "right";
        g.fillText(noteName(m, flats), isBlackKey(m) ? 3 : KEYS - 7, y(m) + 0.5);
      }

      // A voice far outside the picture is folded into it by whole octaves; just outside, it rides the edge.
      const place = (midi: number) => {
        let m = midi - octaves * 12;
        while (m < bottom - 3) m += 12;
        while (m > top + 3) m -= 12;
        return y(Math.max(bottom, Math.min(top, m)));
      };
      g.lineWidth = to - from > LONGEST * 1.5 ? 1.5 : 3.5;
      g.lineCap = g.lineJoin = "round";
      g.strokeStyle = IVORY;
      g.save();
      g.beginPath();
      g.rect(KEYS, 0, width, height); // not over the keys when it moves past
      g.clip();
      g.beginPath();
      let last: PitchFrame | null = null;
      for (const point of line) {
        if (point.midi === null || point.time < from || point.time > to) {
          last = null;
          continue;
        }
        const joined = last !== null && Math.abs(point.midi - last.midi!) < 3 && point.time - last.time < 0.12;
        if (joined) g.lineTo(x(point.time), place(point.midi));
        else g.moveTo(x(point.time), place(point.midi));
        last = point;
      }
      g.stroke();
      g.restore();

      if (results && length <= LONGEST) {
        g.textAlign = "center";
        font(13, 700);
        let taken = 0; // how far to the right there is a number already
        results.forEach(({ target, cents }) => {
          const above = y(target.midi) - row / 2 - 11;
          const text = cents === null ? "?" : cents === 0 ? "0" : `${cents > 0 ? "+" : "−"}${Math.abs(cents)}`;
          const middle = (x(target.start) + x(target.end)) / 2;
          const half = g.measureText(text).width / 2 + 4;
          // Quick notes have no room for their numbers. They are in the list below.
          if (x(target.end) - x(target.start) < 16 || middle - half < taken || middle + half < KEYS || middle - half > width) return;
          taken = middle + half;
          g.fillStyle = LACQUER;
          g.globalAlpha = 0.8;
          g.beginPath();
          g.roundRect(middle - half, above - 9, half * 2, 18, 5);
          g.fill();
          g.globalAlpha = 1;
          g.fillStyle = IVORY;
          g.fillText(text, middle, above);
        });
      }

      if (time !== null && time >= from && time <= to) {
        g.fillStyle = FELT;
        g.fillRect(x(time) - 1, 0, 2, height);
        const now = line.at(-1);
        if (now?.midi != null && time - now.time < 0.15) {
          g.beginPath();
          g.arc(x(now.time), place(now.midi), 6.5, 0, Math.PI * 2);
          g.fill();
        }
      } else {
        g.fillStyle = EDGE;
        g.fillRect(x(0) - 0.5, 0, 1, height);
      }

      if (countIn && time !== null && time < 0) {
        const beats = Math.ceil(-time / countIn);
        g.textAlign = "center";
        g.fillStyle = IVORY;
        font(Math.min(120, height * 0.4), 700);
        if (beats <= COUNTED) g.fillText(String(beats), (KEYS + width) / 2, height / 2);
      }
    };

    const loop = () => {
      draw();
      if (moving) frame = requestAnimationFrame(loop);
    };
    loop();
    const resized = new ResizeObserver(draw);
    resized.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
    };
  }, [targets, flats, results, octaves, look, moving, countIn]);

  return <canvas ref={canvas} className="graph" role="img" aria-label={label} />;
}
