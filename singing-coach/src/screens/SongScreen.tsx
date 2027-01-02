import { useMemo, useState } from "react";
import { withBand } from "../audio/player.ts";
import { lineOfTake } from "../audio/singalong.ts";
import type { Take } from "../audio/take.ts";
import { lineScores } from "../coaching/songs.ts";
import type { Performance } from "../coaching/tips.ts";
import { defaultStartingNote, fitsRange, startingNoteLimits, type Chosen, type Setup, type VoiceRange } from "../music/exercises.ts";
import type { Song } from "../songs/song.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { Lines } from "./Lines.tsx";
import { Tune } from "./Tune.tsx";

interface Props {
  song: Song;
  /** The only line to sing, counting from 0, or all of them. */
  line?: number;
  range: VoiceRange;
  setup?: Setup;
  /** All takes so far, oldest first. */
  takes: Performance[];
  /** How far the headphones are behind, in seconds, if that has been measured. */
  delay: number | null;
  onAdjust(setup: Setup): void;
  onPractise(setup: Setup): void;
  onTake(setup: Chosen, take: Take): void;
  /** Use another part of the file as the tune. Only for songs that were added, like the next one. */
  onTune?(part: number): void;
  onRemove?(): void;
}

export function SongScreen({ song, line, range, setup, takes, delay, onAdjust, onPractise, onTake, onTune, onRemove }: Props) {
  const usual = defaultStartingNote(song, range);
  const { lowest, highest } = startingNoteLimits(song, range);
  const startingNote = setup?.startingNote ?? usual;
  const slow = setup?.slow ?? false;
  const now: Chosen = useMemo(() => ({ exercise: song.id, startingNote, slow, ...(line !== undefined && { line }) }), [song, startingNote, slow, line]);
  const [withTune, setWithTune] = useState(song.band.length === 0);
  const [notNow, setNotNow] = useState(false); // sing without measuring the headphones first
  const player = useMemo(() => withBand(song, now, { delay, withTune }), [song, now, delay, withTune]);

  // The takes sung on this screen, so that a line can be looked at closely after singing the whole song.
  const [recent, setRecent] = useState(new Map<string, Take>());
  const kind = (which?: number) => `${startingNote} ${slow} ${which ?? "all"}`;
  const whole = recent.get(kind());
  const opened = recent.get(kind(line)) ?? (line !== undefined && whole ? lineOfTake(song, whole, now) : undefined);
  const keep = (chosen: Chosen, take: Take) => {
    setRecent((all) => new Map([...(line === undefined ? [] : all), [kind(line), take]])); // a new take of it all replaces those of its lines
    onTake(chosen, take);
  };

  const key = startingNote - usual;
  const inKey = (change: number) => onAdjust({ ...now, startingNote: startingNote + change });
  const href = (to?: number) => `#${song.id}${to === undefined ? "" : `-line-${to + 1}`}`;
  return (
    <main>
      <header className="bar">
        <a className="button quiet" href={line === undefined ? "#songs" : href()} aria-label={line === undefined ? "Back to the songs" : "Back to the whole song"}>←</a>
        <h1>{song.name}</h1>
        {line !== undefined && <p>Line {line + 1} of {song.lines.length}</p>}
      </header>
      <div className="settings">
        <div className="stepper" role="group" aria-label="Key">
          <span>Key</span>
          <button aria-label="Lower" disabled={startingNote <= lowest} onClick={() => inKey(-1)}>−</button>
          <output aria-label={key === 0 ? "the best fit for your range" : `${Math.abs(key)} semitones ${key < 0 ? "lower" : "higher"}`}>{key === 0 ? "0" : `${key < 0 ? "−" : "+"}${Math.abs(key)}`}</output>
          <button aria-label="Higher" disabled={startingNote >= highest} onClick={() => inKey(1)}>+</button>
        </div>
        <label>
          <input type="checkbox" checked={slow} onChange={(e) => onAdjust({ ...now, slow: e.target.checked })} />
          Slow
        </label>
      </div>
      <Tune
        key={kind(line)}
        exercise={song}
        setup={now}
        range={range}
        player={player}
        takes={takes}
        opened={opened}
        start={line === undefined ? undefined : "Sing this line"}
        hint={
          delay === null && !notNow
            ? "Songs need headphones, so that the microphone hears only you. Set them up once, and I can also tell whether you’re with the band."
            : song.guessed
              ? "I had to guess which part of this file is the tune. Press “Hear the tune”, and pick another part below if it’s wrong."
              : `${fitsRange(song, range) ? "" : "This one is wider than your range, so leave out what feels like a strain. "}Put your headphones on, but leave one ear free to hear yourself.`
        }
        first={
          delay === null && !notNow && (
            <div className="buttons">
              <a className="button main" href="#headphones">Set up headphones</a>
              <button onClick={() => setNotNow(true)}>Not now</button>
            </div>
          )
        }
        onPractise={onPractise}
        onTake={keep}
      >
        <label className="choice">
          <input type="checkbox" checked={withTune} onChange={(e) => setWithTune(e.target.checked)} />
          Play the tune while I sing
        </label>
        {line === undefined ? (
          <>
            {onTune && song.tunes.length > 1 && (
              <label className="choice">
                Tune
                <select value={song.tune} onChange={(e) => onTune(Number(e.target.value))}>
                  {song.tunes.map(({ part, name }) => <option key={part} value={part}>{name}</option>)}
                </select>
              </label>
            )}
            {song.lines.length > 1 && <Lines song={song} scores={lineScores(song, takes)} href={href} />}
            <p className="hint">
              {delay === null ? "Your headphones haven’t been measured yet. " : `Your headphones play ${Math.round(delay * 1000)} ms behind, and I allow for that. `}
              <a href="#headphones">{delay === null ? "Measure them" : "Measure again"}</a>
            </p>
            {onRemove && <ConfirmButton question="Remove this song, and your takes of it?" action="Remove" onConfirm={onRemove}>Remove this song</ConfirmButton>}
          </>
        ) : (
          <div className="buttons">
            {line > 0 && <a className="button" href={href(line - 1)}>Line before</a>}
            {line + 1 < song.lines.length && <a className="button" href={href(line + 1)}>Next line</a>}
          </div>
        )}
      </Tune>
    </main>
  );
}
