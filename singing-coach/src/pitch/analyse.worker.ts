import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { detectPitch } from "./swift-f0/detect.ts";
import modelData from "./swift-f0/model.onnx?url&inline";

ort.env.wasm.numThreads = 1; // more would need special server headers, and one is fast enough
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };

// The model is small, and some hosts refuse to serve .onnx files, so it is built into this script as base64.
const model = Uint8Array.from(atob(modelData.slice(modelData.indexOf(",") + 1)), (c) => c.charCodeAt(0));
const session = ort.InferenceSession.create(model);
session.catch(() => {}); // reported when the first recording arrives

self.onmessage = async ({ data }: MessageEvent<{ id: number; samples: Float32Array }>) => {
  try {
    self.postMessage({ id: data.id, frames: await detectPitch(await session, ort.Tensor, data.samples) });
  } catch (error) {
    self.postMessage({ id: data.id, error: String(error) });
  }
};
