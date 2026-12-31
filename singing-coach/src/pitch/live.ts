import { PitchDetector } from "pitchy";
import { hzToMidi } from "../music/notes.ts";

const LOWEST_HZ = 60;
const HIGHEST_HZ = 1200;
const CLEAR_ENOUGH = 0.75; // stricter hears less of a low voice, and is wrong just as rarely

/**
 * Quick pitch readings for the moving line. They are cheap enough for every screen refresh but drop out on
 * low or noisy voices, so they are only for watching. Scores come from `analyse`.
 */
export class LivePitch {
  private readonly analyser: AnalyserNode;
  private readonly detector: PitchDetector<Float32Array>;
  private readonly sound: Float32Array<ArrayBuffer>;
  private recent: (number | null)[] = [];

  constructor(analyser: AnalyserNode) {
    this.analyser = analyser;
    this.sound = new Float32Array(analyser.fftSize);
    this.detector = PitchDetector.forFloat32Array(analyser.fftSize);
    this.detector.minVolumeDecibels = -55;
  }

  /** The note being sung right now, or null if there isn't a clear one. */
  read(): number | null {
    this.analyser.getFloatTimeDomainData(this.sound);
    const [hz, clarity] = this.detector.findPitch(this.sound, this.analyser.context.sampleRate);
    const midi = clarity >= CLEAR_ENOUGH && hz >= LOWEST_HZ && hz <= HIGHEST_HZ ? hzToMidi(hz) : null;
    // The middle of the last three readings drops single wild ones.
    this.recent = [...this.recent.slice(-2), midi];
    const heard = this.recent.filter((m) => m !== null).sort((a, b) => a - b);
    return midi === null || heard.length < 2 ? null : heard[heard.length >> 1]!;
  }

  /** How long before "now" a reading describes, in seconds: the middle of the sound it looked at. */
  get delay() {
    return this.analyser.fftSize / 2 / this.analyser.context.sampleRate;
  }
}
