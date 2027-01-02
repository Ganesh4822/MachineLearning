import type { LineScore } from "../coaching/songs.ts";
import { GOOD } from "../coaching/tips.ts";
import { nameOfLine, type Song } from "../songs/song.ts";

/** The lines of a song, each with how it went. */
export function Lines({ song, scores, href }: { song: Song; scores: (LineScore | null)[]; href(line: number): string }) {
  const tone = ({ right, all }: LineScore) => (right >= all * GOOD ? "in-tune" : right >= all / 2 ? "slightly-off" : "off");
  return (
    <section className="lines">
      <h2>Line by line</h2>
      <ol>
        {song.lines.map((_, i) => {
          const score = scores[i];
          return (
            <li key={i}>
              <a href={href(i)}>
                <span>{nameOfLine(song, i)}</span>
                {score && <span className={tone(score)}>{score.right} of {score.all}<span className="unseen"> notes in tune</span></span>}
              </a>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
