import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { detectPitch } from "./swift-f0/detect.ts";
import modelUrl from "./swift-f0/model.onnx?url";

ort.env.wasm.numThreads = 1; // more would need special server headers, and one is fast enough
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };
const session = ort.InferenceSession.create(new URL(modelUrl, self.location.href).href);
session.catch(() => {}); // reported when the first recording arrives

self.onmessage = async ({ data }: MessageEvent<{ id: number; samples: Float32Array }>) => {
  try {
    self.postMessage({ id: data.id, frames: await detectPitch(await session, ort.Tensor, data.samples) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
