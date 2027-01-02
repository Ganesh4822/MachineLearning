import type { Chosen, Target } from "../music/exercises.ts";
import type { Song } from "../songs/song.ts";
import { playNotes, playSamples } from "./guide.ts";
import { playSong, singAlong, untilHeard, type Along } from "./singalong.ts";
import { recordTake, type Take, type TakeProgress } from "./take.ts";

export interface Recording extends Pick<Along, "anyway" | "enough" | "signal"> {
  /** Play the tune before the singer sings it. */
  hearFirst: boolean;
}

/** How a tune is played and recorded. */
export interface Player {
  /** Null if it was stopped before there was anything to judge. */
  record(ctx: AudioContext, how: Recording, progress: TakeProgress): Promise<Take | null>;
  /** Seconds until the singer hears what is played, if that has been measured. Otherwise the browser has to say. */
  heardAfter?: number;
  /** Play the tune, or a take of it. `at` is the moment on the audio clock when it begins. Returns a function that stops it. */
  play(ctx: AudioContext, at: number, take?: Take): () => void;
}

/** For exercises: first the tune, then the singer, without accompaniment. */
export const alone = (targets: Target[], beat: number): Player => ({
  record: (ctx, { hearFirst, signal }, progress) => recordTake(ctx, targets, { beat, hearFirst, signal }, progress),
  play: (ctx, at, take) => (take ? playSamples(ctx, take.samples, take.sampleRate, at - take.before) : playNotes(ctx, targets, at)),
});

/** For songs: the band and the singer at the same time. */
export const withBand = (song: Song, setup: Chosen, options: Pick<Along, "delay" | "withTune">): Player => ({
  ...(options.delay !== null && { heardAfter: untilHeard(options.delay) }),
  record: (ctx, how, progress) => singAlong(ctx, song, setup, { ...options, ...how }, progress),
  play: (ctx, at, take) => playSong(ctx, song, setup, at, take),
});
