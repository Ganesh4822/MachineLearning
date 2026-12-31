// The real pitch model and the real scoring, on synthetic singing with mistakes we chose.
import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web";
import { beforeAll, describe, expect, it } from "vitest";
import { EXERCISES, targetsFor } from "../src/music/exercises.ts";
import { MODEL_SAMPLE_RATE, detectPitch } from "../src/pitch/swift-f0/detect.ts";
import { scoreTake } from "../src/scoring/score.ts";
import { sing, type Singer } from "./singer.ts";
import { voice } from "./voice.ts";

let session: ort.InferenceSession;
beforeAll(async () => {
  ort.env.wasm.numThreads = 1;
  session = await ort.InferenceSession.create(readFileSync(new URL("../src/pitch/swift-f0/model.onnx", import.meta.url)));
});

async function judge(id: string, start: number, singer: Singer, sound?: Parameters<typeof voice>[2]) {
  const targets = targetsFor(EXERCISES.find((e) => e.id === id)!, start);
  const sung = sing(targets, singer);
  const heard = await detectPitch(session, ort.Tensor, voice(sung, MODEL_SAMPLE_RATE, sound));
  return scoreTake(heard.map((f) => ({ ...f, time: f.time + sung[0]!.time })), targets);
}

describe("from sound to score", () => {
  const errors = [0, -35, 20, -60, 45, 10, -20, 30, -40];

  for (const [voiceType, start] of [["a deep voice", 41], ["a middle voice", 55], ["a high voice", 69]] as const)
    it(`measures each note of ${voiceType}`, async () => {
      const { notes } = await judge("five-notes", start, { cents: errors, late: 0.15 });
      notes.forEach((n, i) => expect(Math.abs(n.cents! - errors[i]!), `note ${i + 1}: heard ${n.cents}, sang ${errors[i]}`).toBeLessThanOrEqual(12));
    });

  it("works on a quiet, noisy recording", async () => {
    const { notes } = await judge("three-notes", 50, { cents: -40 }, { volume: 0.02, noise: 0.003 });
    notes.forEach((n) => expect(Math.abs(n.cents! + 40)).toBeLessThanOrEqual(12));
  });

  it("hears nothing in silence or in microphone hiss", async () => {
    const nobody = { cents: [null, null, null, null, null] };
    for (const noise of [0, 0.001, 0.02]) {
      const { notes } = await judge("three-notes", 50, nobody, { noise });
      expect(notes.map((n) => n.verdict)).toEqual(Array(5).fill("missed"));
    }
  });
});
