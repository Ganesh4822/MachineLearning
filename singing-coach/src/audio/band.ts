import { midiToHz } from "../music/notes.ts";
import type { MidiNote, MidiPart } from "../songs/midi.ts";
import { inTurn } from "./context.ts";

// The band is a small synthesizer. Real instruments would sound better, but their recordings are many times the size of this app.

interface Sound {
  /** The strength of each harmonic. The first is the note itself. */
  body: number[];
  /** Brighter harmonics that are only there at the start, as when a string is struck. */
  edge?: number[];
  /** Seconds to reach full strength. */
  attack: number;
  /** Seconds to die away to a third by itself. Without it, the sound stays until the note ends. */
  decay?: number;
  /** Seconds to fall silent once the note has ended. */
  release: number;
  volume: number;
}

/** Harmonics that get weaker by some power, with the even ones weaker still for a hollow sound. */
const harmonics = (count: number, falling: number, even = 1) => Array.from({ length: count }, (_, i) => (i + 1) ** -falling * (i % 2 ? even : 1));

const PLUCKED: Sound = { body: harmonics(10, 1.3), edge: harmonics(18, 0.7), attack: 0.003, decay: 0.8, release: 0.12, volume: 1 };
const SOFT: Sound = { body: harmonics(8, 1.6), attack: 0.15, release: 0.5, volume: 0.6 };

/** One for each of the 16 families of instruments in General MIDI. */
const SOUNDS: (Sound | null)[] = [
  { body: harmonics(10, 1.4), edge: harmonics(16, 0.8), attack: 0.004, decay: 1.1, release: 0.15, volume: 1.1 }, // pianos
  { body: [1, 0, 0, 0.35, 0, 0, 0.1], edge: [0, 0, 0, 0, 0, 0.3, 0, 0, 0.25], attack: 0.002, decay: 0.7, release: 0.5, volume: 0.9 }, // bells
  { body: [1, 0.6, 0.45, 0.3, 0, 0.18, 0, 0.12], attack: 0.015, release: 0.08, volume: 0.6 }, // organs
  PLUCKED, // guitars
  { body: [1, 0.6, 0.3, 0.15, 0.08], edge: harmonics(10, 1), attack: 0.006, decay: 1.2, release: 0.1, volume: 1.6 }, // basses
  { body: harmonics(14, 1.2), attack: 0.05, release: 0.15, volume: 0.7 }, // solo strings
  { body: harmonics(10, 1.4), attack: 0.08, release: 0.35, volume: 0.6 }, // string sections and choirs
  { body: harmonics(12, 1), attack: 0.035, release: 0.12, volume: 0.6 }, // brass
  { body: harmonics(11, 0.9, 0.3), attack: 0.03, release: 0.1, volume: 0.65 }, // saxophones, oboes, clarinets
  { body: [1, 0.25, 0.12, 0.04], attack: 0.045, release: 0.12, volume: 0.8 }, // flutes
  { body: harmonics(14, 1.1), attack: 0.01, release: 0.1, volume: 0.55 }, // synthesizers
  SOFT,
  SOFT,
  PLUCKED, // folk instruments
  { ...PLUCKED, decay: 0.15 }, // percussion with a pitch
  null, // gunshots, helicopters, applause
];
/** Plucked or struck strings that are listed among the bowed ones. */
const PIZZICATO_AND_HARP = [45, 46];
const soundOf = (instrument: number) => (PIZZICATO_AND_HARP.includes(instrument) ? PLUCKED : SOUNDS[instrument >> 3]!);

interface Drum {
  /** A falling note: from and to these frequencies, dying away in some seconds. */
  tone?: [from: number, to: number, seconds: number];
  /** Hiss above some frequency, dying away in some seconds. */
  hiss?: [above: number, seconds: number];
  volume: number;
}

const KICK: Drum = { tone: [140, 48, 0.11], volume: 1.3 };
const SNARE: Drum = { tone: [230, 170, 0.05], hiss: [1500, 0.09], volume: 0.7 };
const TAP: Drum = { hiss: [2500, 0.025], volume: 0.4 };
const HAT: Drum = { hiss: [7000, 0.03], volume: 0.3 };
const OPEN_HAT: Drum = { hiss: [6500, 0.16], volume: 0.3 };
const RIDE: Drum = { hiss: [6000, 0.2], volume: 0.22 };
const CRASH: Drum = { hiss: [4000, 0.5], volume: 0.35 };
const tom = (hz: number): Drum => ({ tone: [hz, hz * 0.6, 0.16], volume: 0.8 });
/** By key, as General MIDI has them. Whatever isn't here is a light tap. */
const DRUMS: Record<number, Drum> = {
  35: KICK, 36: KICK, 38: SNARE, 39: SNARE, 40: SNARE, 42: HAT, 44: HAT, 46: OPEN_HAT,
  41: tom(90), 43: tom(105), 45: tom(125), 47: tom(150), 48: tom(175), 50: tom(205), 60: tom(330), 61: tom(250), 62: tom(360), 63: tom(330), 64: tom(230),
  49: CRASH, 52: CRASH, 55: CRASH, 57: CRASH, 51: RIDE, 53: RIDE, 59: RIDE, 54: HAT, 69: HAT, 70: HAT, 82: HAT,
};

// How strong the band is on average in its louder moments, out of 1: as ears hear it, and in all, which for deep notes is more.
const HEARD = 0.07;
const IN_ALL = 0.22;

export interface Stretch {
  /** The moment on the audio clock when it starts. */
  at: number;
  /** Which part of the song, in seconds. */
  from: number;
  to: number;
  /** Semitones to move it up or down. Drums stay as they are. */
  shift: number;
  /** How many times longer it takes than written. */
  slower: number;
  volume?: number;
}

/** How much of a tone's strength reaches the ear. Low notes sound much quieter than they are. */
const ear = (hz: number) => 1 / (1 + (300 / hz) ** 2);
const levels = new WeakMap<MidiPart[], number>();

/** Files differ a lot in loudness. This is the volume that brings the louder moments of this one to the usual strength. */
function level(parts: MidiPart[]): number {
  let volume = levels.get(parts);
  if (volume === undefined) {
    const slot = 0.5; // seconds
    const heard = new Map<number, number>(); // average power in every slot
    const all = new Map<number, number>();
    for (const { drums, notes } of parts)
      for (const note of notes) {
        const drum = drums && (DRUMS[note.midi] ?? TAP);
        const sound = drum ? { volume: drum.volume, decay: drum.tone?.[2] ?? drum.hiss![1], body: [] } : soundOf(note.instrument);
        if (!sound) continue;
        const strength = Math.hypot(...sound.body);
        const share = drum ? (drum.tone ? 0.1 : 1) : sound.body.reduce((sum, x, i) => sum + ((x / strength) * ear(midiToHz(note.midi) * (i + 1))) ** 2, 0);
        const length = drum ? sound.decay! * 3 : note.fades - note.start;
        for (let i = Math.floor(note.start / slot); i * slot < note.start + length; i++) {
          const from = Math.max(0, i * slot - note.start);
          const to = Math.min(length, (i + 1) * slot - note.start);
          const { decay } = sound;
          const time = decay ? (decay / 2) * (Math.exp((-2 * from) / decay) - Math.exp((-2 * to) / decay)) : to - from;
          const power = ((note.loud * sound.volume) ** 2 / 2) * (time / slot); // half, because a wave goes up and down
          all.set(i, (all.get(i) ?? 0) + power);
          heard.set(i, (heard.get(i) ?? 0) + power * share);
        }
      }
    const louder = (power: Map<number, number>) => Math.sqrt([...power.values()].sort((a, b) => a - b)[Math.floor(power.size * 0.85)] ?? 1);
    volume = Math.min(HEARD / louder(heard), IN_ALL / louder(all));
    levels.set(parts, volume);
  }
  return volume;
}

/** A wave with these harmonics that is as strong as a pure tone of height 1, however many there are. */
function wave(ctx: BaseAudioContext, strengths: number[]): PeriodicWave {
  const strength = Math.hypot(...strengths);
  return ctx.createPeriodicWave(new Float32Array(strengths.length + 1), Float32Array.from([0, ...strengths.map((s) => s / strength)]), { disableNormalization: true });
}

/** Play a stretch of a song. Returns a function that stops it. */
export function playBand(ctx: BaseAudioContext, parts: MidiPart[], { at, from, to, shift, slower, volume = 1 }: Stretch): () => void {
  const clock = (time: number) => at + (time - from) * slower;
  const end = clock(to);
  // The compressor only steps in when many loud notes come together, which would otherwise crackle.
  const out = new DynamicsCompressorNode(ctx, { threshold: -12, knee: 6, ratio: 8, attack: 0.003, release: 0.2 });
  const master = new GainNode(ctx, { gain: volume * level(parts) });
  master.connect(out).connect(ctx.destination);
  master.gain.setTargetAtTime(0, end, 0.15);

  const waves = new Map<number[], PeriodicWave>();
  const shape = (strengths: number[]) => waves.get(strengths) ?? waves.set(strengths, wave(ctx, strengths)).get(strengths)!;
  let noise: AudioBuffer | undefined;
  const filters = new Map<Drum, BiquadFilterNode>();

  function playNote(note: MidiNote, sound: Sound, into: AudioNode) {
    const on = Math.max(clock(note.start), at);
    const off = Math.max(clock(note.fades), on + 0.05);
    const { attack, decay, release } = sound;
    const dying = decay && decay * 2 ** ((60 - note.midi) / 24); // low strings ring longer
    const last = Math.min(off + release, dying ? on + dying * 5 : Infinity);
    const voice = (strengths: number[], loud: number, away: number | undefined) => {
      const tone = new OscillatorNode(ctx, { type: "custom", periodicWave: shape(strengths), frequency: midiToHz(note.midi + shift) });
      const gain = new GainNode(ctx, { gain: 0 });
      gain.gain.setValueAtTime(0, on);
      gain.gain.linearRampToValueAtTime(loud, on + attack);
      if (away) gain.gain.setTargetAtTime(0, on + attack, away);
      gain.gain.setTargetAtTime(0, Math.max(off, on + attack), release / 3);
      tone.connect(gain).connect(into);
      tone.start(on);
      tone.stop(last);
    };
    voice(sound.body, note.loud * sound.volume, dying || undefined);
    if (sound.edge) voice(sound.edge, note.loud * sound.volume * 0.4, 0.06);
  }

  function playDrum(note: MidiNote, into: AudioNode) {
    const drum = DRUMS[note.midi] ?? TAP;
    const on = clock(note.start);
    const fade = (seconds: number, loud: number) => {
      const gain = new GainNode(ctx, { gain: 0 });
      gain.gain.setValueAtTime(loud, on);
      gain.gain.setTargetAtTime(0, on + 0.002, seconds);
      return gain;
    };
    if (drum.tone) {
      const [high, low, seconds] = drum.tone;
      const tone = new OscillatorNode(ctx, { frequency: high });
      tone.frequency.setValueAtTime(high, on);
      tone.frequency.exponentialRampToValueAtTime(low, on + seconds);
      tone.connect(fade(seconds, note.loud * drum.volume * 1.4)).connect(into);
      tone.start(on);
      tone.stop(on + seconds * 5);
    }
    if (drum.hiss) {
      const [above, seconds] = drum.hiss;
      noise ??= hiss(ctx);
      let filter = filters.get(drum);
      if (!filter) filters.set(drum, (filter = new BiquadFilterNode(ctx, { type: "highpass", frequency: above })));
      filter.connect(into);
      const source = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
      source.connect(fade(seconds, note.loud * drum.volume)).connect(filter);
      source.start(on, (note.start * 7.3) % 1); // a different bit of noise each time
      source.stop(on + seconds * 5);
    }
  }

  // Long notes that are already sounding at the start are picked up there.
  const notes = parts.flatMap(({ drums, side, notes }) => {
    const pan = new StereoPannerNode(ctx, { pan: side * 0.6 });
    pan.connect(master);
    return notes.filter((n) => n.start < to && (n.start >= from || (!drums && n.fades > from + 0.3))).map((note) => ({ note, drums, pan }));
  });
  const silence = inTurn(ctx, notes, ({ note }) => clock(note.start), ({ note, drums, pan }) => {
    const sound = drums ? null : soundOf(note.instrument);
    if (drums) playDrum(note, pan);
    else if (sound) playNote(note, sound, pan);
  });
  return () => {
    silence();
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    setTimeout(() => out.disconnect(), 200);
  };
}

function hiss(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return buffer;
}
