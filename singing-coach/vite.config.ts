import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  // Relative paths, so the built app works from any folder on any host.
  base: "./",
  // Phones only allow the microphone on https pages, so `npm run phone` serves over https.
  plugins: [react(), mode === "phone" && basicSsl()],
  // onnxruntime-web finds its .wasm file next to itself, which Vite's pre-bundling would break.
  optimizeDeps: { exclude: ["onnxruntime-web"] },
  worker: { format: "es" },
}));
