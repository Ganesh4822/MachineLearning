import workletUrl from "./recorder.worklet.js?url&no-inline";

export type MicProblem = "blocked" | "missing" | "insecure" | "failed";

export class MicError extends Error {
  readonly problem: MicProblem;
  constructor(problem: MicProblem, cause?: unknown) {
    super(`Microphone: ${problem}`, { cause });
    this.problem = problem;
  }
}

async function openStream(): Promise<MediaStream> {
  // Browsers hide the microphone completely on pages that aren't https or localhost.
  if (!navigator.mediaDevices?.getUserMedia) throw new MicError("insecure");
  try {
    // These three are made for phone calls. They bend and cut held notes, so they must be off for singing.
    return await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "NotAllowedError" || name === "SecurityError") throw new MicError("blocked", error);
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new MicError("missing", error);
    throw new MicError("failed", error);
  }
}

let allowed = false;

/** Get permission straight from a tap, so the question doesn't interrupt the exercise later. */
export async function askForMicrophone(): Promise<void> {
  if (allowed) return;
  const stream = await openStream();
  for (const track of stream.getTracks()) track.stop();
  allowed = true;
}

/**
 * Tell an iPhone that the page plays and records at the same time. People report that without this, opening the
 * microphone moves the sound from the headphones to the phone's speaker. Other browsers don't have this setting.
 */
function playWhileRecording(on: boolean) {
  const { audioSession } = navigator as { audioSession?: { type: string } };
  if (audioSession) audioSession.type = on ? "play-and-record" : "auto";
}

const recorders = new WeakMap<AudioContext, Promise<void>>();

/** Fetch the part that records. Done ahead of time, the count-in can start as soon as the microphone is on. */
export function loadRecorder(ctx: AudioContext): Promise<void> {
  let loading = recorders.get(ctx);
  if (!loading) {
    loading = ctx.audioWorklet.addModule(workletUrl);
    recorders.set(ctx, loading);
    loading.catch(() => recorders.delete(ctx)); // so the next try starts afresh
  }
  return loading;
}

export class Microphone {
  readonly analyser: AnalyserNode;
  private readonly pieces: { start: number; samples: Float32Array }[] = [];
  private readonly ctx: AudioContext;
  private readonly stream: MediaStream;
  private readonly nodes: AudioNode[];

  private constructor(ctx: AudioContext, stream: MediaStream) {
    this.ctx = ctx;
    this.stream = stream;
    const source = ctx.createMediaStreamSource(stream);
    this.analyser = new AnalyserNode(ctx, { fftSize: 2048 });
    const recorder = new AudioWorkletNode(ctx, "recorder", { channelCount: 1, channelCountMode: "explicit" });
    recorder.port.onmessage = ({ data }) => this.pieces.push(data);
    source.connect(this.analyser);
    // The recorder outputs silence. Some browsers only run it when it leads to the speakers.
    source.connect(recorder).connect(ctx.destination);
    this.nodes = [source, this.analyser, recorder];
  }

  static async open(ctx: AudioContext, { withMusic = false } = {}): Promise<Microphone> {
    const ready = loadRecorder(ctx);
    playWhileRecording(withMusic);
    const stream = await openStream();
    try {
      await ready;
      return new Microphone(ctx, stream);
    } catch (error) {
      for (const track of stream.getTracks()) track.stop();
      throw error;
    }
  }

  /** The raw sound between two moments on the audio clock. Anything not recorded is silence. */
  recording(from: number, to: number): Float32Array<ArrayBuffer> {
    const first = Math.round(from * this.ctx.sampleRate);
    const out = new Float32Array(Math.max(0, Math.round((to - from) * this.ctx.sampleRate)));
    for (const { start, samples } of this.pieces) {
      const at = start - first;
      const skip = Math.max(0, -at);
      const keep = samples.subarray(skip, Math.max(skip, out.length - at));
      if (keep.length > 0) out.set(keep, at + skip);
    }
    return out;
  }

  /** What the device calls it, such as "MacBook Pro Microphone". */
  get name() {
    return this.stream.getAudioTracks()[0]?.label ?? "";
  }

  close() {
    for (const node of this.nodes) node.disconnect();
    for (const track of this.stream.getTracks()) track.stop();
    playWhileRecording(false);
  }
}
