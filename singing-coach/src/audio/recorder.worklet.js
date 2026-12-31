// Runs on the browser's audio thread and passes the raw microphone sound to the app in small pieces.
// Plain JavaScript, because browsers load this file as it is.
const SIZE = 1024;

class Recorder extends AudioWorkletProcessor {
  buffer = new Float32Array(SIZE);
  filled = 0;

  process([input]) {
    const samples = input[0];
    if (!samples) return true;
    this.buffer.set(samples, this.filled);
    this.filled += samples.length;
    if (this.filled === SIZE) {
      // `currentFrame` is where this block starts on the audio clock.
      const start = currentFrame + samples.length - SIZE;
      this.port.postMessage({ start, samples: this.buffer }, [this.buffer.buffer]);
      this.buffer = new Float32Array(SIZE);
      this.filled = 0;
    }
    return true;
  }
}

registerProcessor("recorder", Recorder);
