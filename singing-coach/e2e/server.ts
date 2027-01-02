// Serves the built app from a thread of its own. Making the singers' voices keeps the main one busy for a second or
// two at a time, and a file that arrives late would put the singer out of time with the count-in.
import { parentPort } from "node:worker_threads";
import { preview } from "vite";

const server = await preview({ root: new URL("..", import.meta.url).pathname, preview: { port: 4179 }, logLevel: "error" });
parentPort!.postMessage(server.resolvedUrls!.local[0]);
