import { MicError, type MicProblem } from "./audio/microphone.ts";

const MICROPHONE: Record<MicProblem, string> = {
  blocked:
    "The microphone is blocked. Allow it for this page in your browser’s settings and try again. If you opened this page inside another app, open it in your browser instead.",
  missing: "I can’t find a microphone on this device.",
  insecure: "Browsers only allow the microphone on secure pages. Open this page with https:// at the start of its address.",
  failed: "The microphone didn’t start. Another app may be using it. Close that app and try again.",
};

export function explain(error: unknown): string {
  console.error(error); // the browser’s own reason, for debugging
  if (error instanceof MicError) return MICROPHONE[error.problem];
  return "Something went wrong while checking your singing. Reload the page and try again.";
}
