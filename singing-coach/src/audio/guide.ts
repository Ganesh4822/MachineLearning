import { midiToHz } from "../music/notes.ts";
import { inTurn } from "./context.ts";

// Strength of each harmonic. Phone speakers can't play the low end of a deep note, but the ear works out
// the pitch from the harmonics above it, so the tone has plenty of them.
const HARMONICS = [0, 1, 0.65, 0.45, 0.32, 0.22, 0.16, 0.11, 0.08, 0.05];

export interface GuideNote {
  midi: number;
  start: number;
  end: number;
}

/** Play notes with their times counted from `at` on the audio clock. Returns a function that stops them. */
export function playNotes(ctx: AudioContext, notes: GuideNote[], at: number, volume = 0.5): () => void {
  const out = new GainNode(ctx, { gain: volume });
  out.connect(ctx.destination);
  const wave = ctx.createPeriodicWave(new Float32Array(HARMONICS.length), Float32Array.from(HARMONICS));
  const tones = new Set<OscillatorNode>();
  const silence = inTurn(ctx, notes, (note) => at + note.start, ({ midi, start, end }) => {
    const tone = new OscillatorNode(ctx, { type: "custom", periodicWave: wave, frequency: midiToHz(midi) });
    const envelope = new GainNode(ctx, { gain: 0 });
    const on = at + start;
    const off = at + end - 0.08; // a small gap, so each new note is heard as new
    envelope.gain.setValueAtTime(0, on);
    envelope.gain.linearRampToValueAtTime(1, on + 0.02);
    envelope.gain.setTargetAtTime(0.6, on + 0.02, 0.2);
    envelope.gain.setTargetAtTime(0, off, 0.02);
    tone.connect(envelope).connect(out);
    tone.start(on);
    tone.stop(off + 0.15);
    tone.onended = () => tones.delete(tone);
    tones.add(tone);
  });
  return () => {
    silence();
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    for (const tone of tones) tone.stop(ctx.currentTime + 0.1);
  };
}

/** Play a recording back, louder if it is quiet, as phone recordings often are. Returns a function that stops it. */
export function playSamples(ctx: AudioContext, samples: Float32Array<ArrayBuffer>, sampleRate: number, at: number): () => void {
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  buffer.copyToChannel(samples, 0);
  const source = new AudioBufferSourceNode(ctx, { buffer });
  const loudest = samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
  const gain = Math.min(20, 0.8 / Math.max(loudest, 0.001));
  source.connect(new GainNode(ctx, { gain })).connect(ctx.destination);
  source.start(at);
  return () => source.stop();
}
