import { isBlackKey } from "../music/notes.ts";

const LOWEST = 36; // C2
const HIGHEST = 84; // C6

/** A piano keyboard with the singer's range lit up, and the note being sung right now. */
export function Keyboard({ low, high, now, label }: { low?: number; high?: number; now?: number | null; label: string }) {
  const keys = Array.from({ length: HIGHEST - LOWEST + 1 }, (_, i) => LOWEST + i);
  const whites = keys.filter((k) => !isBlackKey(k));
  const position = (k: number) => whites.filter((w) => w < k).length;
  const lit = (k: number) => low !== undefined && high !== undefined && k >= low && k <= high;
  const name = (k: number) => `key ${isBlackKey(k) ? "black" : "white"}${lit(k) ? " lit" : ""}${now != null && Math.round(now) === k ? " now" : ""}`;
  return (
    <svg className="keyboard" viewBox={`0 0 ${whites.length * 10} 52`} role="img" aria-label={label}>
      {whites.map((k) => (
        <rect key={k} className={name(k)} x={position(k) * 10 + 0.4} y={0} width={9.2} height={52} rx={1.2} />
      ))}
      {keys.filter(isBlackKey).map((k) => (
        <rect key={k} className={name(k)} x={position(k) * 10 - 3} y={0} width={6} height={32} rx={0.8} />
      ))}
    </svg>
  );
}
