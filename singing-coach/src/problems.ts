import { MicError, type MicProblem } from "./audio/microphone.ts";
import { Overheard } from "./audio/singalong.ts";
import { NotMidi } from "./songs/midi.ts";
import { NoTune } from "./songs/song.ts";

const MICROPHONE: Record<MicProblem, string> = {
  blocked:
    "The microphone is blocked. Allow it for this page in your browser’s settings and try again. If you opened this page inside another app, open it in your browser instead.",
  missing: "I can’t find a microphone on this device.",
  insecure: "Browsers only allow the microphone on secure pages. Open this page with https:// at the start of its address.",
  failed: "The microphone didn’t start. Another app may be using it. Close that app and try again.",
};

export function explain(error: unknown): string {
  if (error instanceof Overheard)
    return "I can hear the music through the microphone, so I can’t tell it apart from your voice. Use headphones and try again. If you’re wearing them already, the sound may be coming out of the phone’s own speaker too.";
  if (error instanceof NotMidi) return "I can’t read that file. Songs have to be MIDI or karaoke files. An MP3 or a video doesn’t say which notes to sing.";
  if (error instanceof NoTune) return "I couldn’t find anything to sing in that file. Try another version of the song.";
  console.error(error); // the browser’s own reason, for debugging
  if (error instanceof MicError) return MICROPHONE[error.problem];
  return "Something went wrong. Reload the page and try again.";
}
