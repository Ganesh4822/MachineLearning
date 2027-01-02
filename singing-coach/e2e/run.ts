// Uses the built app the way a person would, in a phone-sized Chromium, with a simulated singer on the
// browser's microphone. Run it with `npm run e2e`; it needs Playwright (see the README). Words after it pick
// checks by name (`npm run e2e -- flat`), and SHOTS=<folder> saves a picture of every screen.
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { addExercise, beatLength, defaultStartingNote, findExercise, SLOW_SONG, targetsFor } from "../src/music/exercises.ts";
import type { PitchFrame } from "../src/scoring/score.ts";
import { BUILT_IN } from "../src/songs/builtin.ts";
import { countingBeat, findSong, LEAD } from "../src/songs/song.ts";
import { midiFile } from "../test/midi.ts";
import { perform } from "../test/perform.ts";
import { sing, type Singer } from "../test/singer.ts";
import type { Job } from "./voices.ts";

const { chromium, devices } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const RANGE = { low: 43, high: 62 };
const DELAY = 0.1; // of the simulated headphones, in seconds
for (const song of BUILT_IN) addExercise(song);
const work = mkdtempSync(join(tmpdir(), "singing-coach-"));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const voices = new Worker(new URL("voices.ts", import.meta.url));
voices.setMaxListeners(0);

/** A sound file with a singer: first some seconds of silence, then the singing. It's ready once this settles. */
function soundFile(name: string, silence: number, frames: PitchFrame[] = [], chirps: Job["chirps"] = []): Promise<string> {
  const path = join(work, `${name}.wav`);
  return new Promise((resolve) => {
    const made = (done: string) => done === path && (voices.off("message", made), resolve(path));
    voices.on("message", made);
    voices.postMessage({ path, silence, frames, chirps } satisfies Job);
  });
}

/** The microphone opens just before the three-beat count-in, so the singer waits for that long first. */
function singer(name: string, id: string, how: Singer, slow = false): Promise<string> {
  const exercise = findExercise(id)!;
  const frames = sing(targetsFor(exercise, defaultStartingNote(exercise, RANGE), slow), how);
  return soundFile(name, 3 * beatLength(slow) + 0.15 + frames[0]!.time, frames);
}

interface Along {
  line?: number;
  slow?: boolean;
  /** How much of the music gets into the microphone, from 0 to 1. */
  leak?: number;
}

/** The band begins as soon as the microphone is open. The singer hears it a little late, and sings along. */
function singerAlong(name: string, id: string, how: Singer, { line, slow = false, leak = 0 }: Along = {}): Promise<string> {
  const song = findSong(id)!;
  const slower = slow ? SLOW_SONG : 1;
  const beat = countingBeat(song, line === undefined ? 0 : song.times[song.lines[line]!.from]!.start, slower);
  const frames = sing(targetsFor(song, defaultStartingNote(song, RANGE), slow, line), how);
  const first = 0.2 + LEAD * beat + DELAY;
  return soundFile(name, first + frames[0]!.time, frames, leak ? [3, 2, 1].map((beats) => ({ at: first - beats * beat, loud: 0.2 * leak })) : []);
}

type Page = import("playwright").Page;

interface Browser {
  /** Whether the singer's range is already known. */
  range?: boolean;
  /** Whether the browser allows the microphone. */
  microphone?: boolean;
  /** Whether the browser lets the page save anything. */
  saving?: boolean;
  /** What is known about the delay of the headphones. */
  delay?: number | null;
}

async function withSinger(name: string, sound: Promise<string>, use: (page: Page, shot: (moment: string) => Promise<void>) => Promise<void>, { range = true, microphone: allowed = true, saving = true, delay = DELAY }: Browser = {}) {
  const wav = await sound;
  const browser = await chromium.launch({
    args: [
      `--use-fake-ui-for-media-stream${allowed ? "" : "=deny"}`, // answers the permission question for us
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav}%noloop`,
      "--autoplay-policy=user-gesture-required",
    ],
  });
  try {
    const context = await browser.newContext({ ...devices["Pixel 7"], permissions: allowed ? ["microphone"] : [], colorScheme: name.length % 2 ? "dark" : "light" });
    if (range) await context.addInitScript((r) => localStorage.setItem("singing-coach.range", r), JSON.stringify(RANGE));
    if (delay !== null) await context.addInitScript((d) => localStorage.setItem("singing-coach.delay", d), String(delay));
    if (!saving)
      await context.addInitScript(() => {
        const refuse = () => {
          throw new DOMException("Blocked", "SecurityError");
        };
        Object.defineProperty(window, "indexedDB", { get: refuse });
      });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.setDefaultTimeout(12000);
    await page.goto(url);
    const run = use(page, async (moment) => void (shots && (await page.screenshot({ path: join(shots, `${name}-${moment}.png`), fullPage: true }))));
    const problem = await run.then(() => "", (e: Error) => e.message);
    if (problem || (errors.length && allowed)) throw new Error([problem, ...errors.map((e) => `error in the page: ${e}`)].filter(Boolean).join("\n"));
  } finally {
    await browser.close();
  }
}

const expect = (what: string, actual: unknown, wanted: boolean) => {
  if (!wanted) throw new Error(`${what}: got ${JSON.stringify(actual)}`);
};

async function practise(page: Page, id: string, shot: (moment: string) => Promise<void>, { slow = false } = {}) {
  await page.click(`a[href="#${id}"]`);
  if (slow) await page.check("text=Slow");
  await shot("start");
  await page.click("button:text-is('Start')");
  await page.waitForSelector("text=Get ready");
  await page.waitForTimeout(400);
  await shot("count-in");
  await page.waitForSelector("text=Sing!");
  await page.waitForTimeout(2300);
  await shot("singing");
  await page.waitForSelector("text=Sing it again");
  await shot("result");
  return {
    headline: await page.locator(".panel h2").innerText(),
    detail: await page.locator(".panel h2 + p").allInnerTexts().then((t) => t[0] ?? ""),
    tips: await page.locator(".tips h3").allInnerTexts(),
    notes: await page.locator(".notes li > span:last-child").allInnerTexts(),
  };
}

const title = (page: Page) => page.locator("h1").innerText();

/** The lines of a song with their results, such as "how I wonder what you are! 7 of 7". */
const lineResults = async (page: Page) => (await page.locator(".lines li").allInnerTexts()).map((text) => text.replace("notes in tune", "").replace(/\s+/g, " ").trim());

/** Sing along with the song, or the line of one, that's on the screen. */
async function singAlong(page: Page, shot: (moment: string) => Promise<void>, { start = "Start" } = {}) {
  await page.click(`button:text-is('${start}')`);
  await page.waitForSelector("text=Get ready");
  await page.waitForTimeout(1500);
  await shot("count-in");
  await page.waitForSelector("text=Sing!");
  await page.waitForTimeout(2500);
  await shot("singing");
  await page.waitForSelector("text=Hear yourself", { timeout: 40000 });
  await shot("result");
  return {
    headline: await page.locator(".panel h2").first().innerText(),
    tips: await page.locator(".tips h3").allInnerTexts(),
    lines: await lineResults(page),
  };
}

const openSong = async (page: Page, id: string) => {
  await page.click("text=Sing along with a band");
  await page.click(`a[href="#${id}"]`);
};

/** The recordings in the browser's database. They are saved just after the result appears, so this waits for the first one. */
async function recordings(page: Page): Promise<{ seconds: number; loudest: number }[]> {
  const read = () =>
    page.evaluate(
      () =>
        new Promise<{ seconds: number; loudest: number }[]>((done) => {
          const opening = indexedDB.open("singing-coach");
          opening.onsuccess = () => {
            const reading = opening.result.transaction("recordings").objectStore("recordings").getAll();
            reading.onsuccess = () => {
              const all = reading.result as { samples: Int16Array; sampleRate: number }[];
              done(all.map(({ samples, sampleRate }) => ({ seconds: samples.length / sampleRate, loudest: Math.max(...samples.filter((_, i) => i % 50 === 0)) })));
              opening.result.close();
            };
          };
        }),
    );
  for (let tries = 0; tries < 20; tries++) {
    const found = await read();
    if (found.length > 0) return found;
    await page.waitForTimeout(100);
  }
  return [];
}

const checks: Record<string, () => Promise<void>> = {
  "good singing is called in tune": () =>
    withSinger("in-tune", singer("in-tune", "five-notes", { late: 0.1 }), async (page, shot) => {
      const seen = await practise(page, "five-notes", shot);
      expect("result", seen, seen.headline === "All 9 notes in tune" && seen.tips.join() === "Nothing to fix. What next?");
      await page.click("text=Hear yourself");
      await page.waitForTimeout(1500);
      await shot("replay");
      await page.click("text=Hear the tune");
      await page.waitForTimeout(300);
      await page.click("text=Sing it again"); // straight to the count-in, without the tune
      await page.waitForSelector("text=Get ready", { timeout: 2000 });
      await page.click("text=Stop");
      await page.waitForSelector("button:text-is('Start')");
    }),

  "singing flat on purpose shows up as flat, with an exercise for it": () =>
    withSinger("flat", singer("flat", "three-notes", { cents: -40, late: 0.1 }), async (page, shot) => {
      const seen = await practise(page, "three-notes", shot);
      expect("result", seen, seen.headline === "0 of 5 notes in tune" && seen.tips.join() === "A little flat all the way through");
      const cents = seen.notes.map((n) => Number(/^(\d+) cents flat$/.exec(n)?.[1]));
      expect("notes", seen.notes, cents.length === 5 && cents.every((c) => Math.abs(c - 40) <= 10));
      await page.click(".tips .go");
      await page.waitForSelector("button:text-is('Start')");
      expect("the tip's exercise", await title(page), (await title(page)) === "Hold one note");
    }),

  "sliding into notes is noticed": () =>
    withSinger("slides", singer("slides", "five-notes", { slide: 0.35, late: 0.1 }), async (page, shot) => {
      const seen = await practise(page, "five-notes", shot);
      expect("result", seen, seen.tips.join() === "You slid into your notes");
    }),

  "a long note that sags gets a tip about breath": () =>
    withSinger("sags", singer("sags", "hold", { drift: -90, late: 0.1 }), async (page, shot) => {
      const seen = await practise(page, "hold", shot);
      expect("result", seen, seen.tips.join() === "Your long note sank");
      const tip = await page.locator(".tips p").innerText();
      expect("tip", tip, /^It dropped about (75|80|85|90) cents .* breath/.test(tip)); // less would mean part of the note is missing
    }),

  "the slow speed works from start to finish": () =>
    withSinger("slow", singer("slow", "three-notes", { cents: [0, 0, 40, 0, 0], late: 0.1 }, true), async (page, shot) => {
      const seen = await practise(page, "three-notes", shot, { slow: true });
      expect("result", seen, seen.headline === "4 of 5 notes in tune" && /sharp$/.test(seen.notes[2]!));
    }),

  "a take is still there after a reload, and can be played and deleted": () =>
    withSinger("saved", singer("saved", "three-notes", { cents: [0, 0, -45, 0, 0], late: 0.1 }), async (page, shot) => {
      const seen = await practise(page, "three-notes", shot);
      const sound = await recordings(page);
      expect("the saved sound", sound, sound.length === 1 && sound[0]!.seconds > 4 && sound[0]!.loudest > 1000);
      await page.goto(`${url}#progress`);
      await page.reload();
      await page.waitForSelector("text=Too early to tell");
      await page.click(`.takes li:has-text("${seen.headline}")`);
      await page.waitForSelector("text=Sing this one again");
      const again = { headline: await page.locator(".panel h2").innerText(), notes: await page.locator(".notes li > span:last-child").allInnerTexts() };
      expect("the same result", again, again.headline === seen.headline && again.notes.join() === seen.notes.join());
      await page.click("text=Hear yourself");
      await page.waitForTimeout(1500);
      await shot("opened");
      await page.click("text=Delete this take");
      await page.click("button:text-is('Delete')");
      await page.waitForSelector("text=Nothing here yet");
      await page.reload();
      await page.waitForSelector("text=Nothing here yet");
    }),

  "progress shows up once there is some": () =>
    withSinger("progress", soundFile("progress", 1), async (page, shot) => {
      const ups = [4, -6, 7, -2, -8, 5, 1, -5, 8, -7, 2, 3];
      const takes = ups.map((up, i) => ({ ...perform("three-notes", { cents: 62 - 4 * i + up }, { startingNote: 48 }), when: Date.UTC(2026, 11, 1 + i, 18, 30) }));
      await page.evaluate(
        (all) =>
          new Promise<void>((done) => {
            const opening = indexedDB.open("singing-coach");
            opening.onsuccess = () => {
              const writing = opening.result.transaction("takes", "readwrite");
              for (const take of all) writing.objectStore("takes").put(take);
              writing.oncomplete = () => done();
            };
          }),
        takes,
      );
      await page.goto(`${url}#progress`);
      await page.reload();
      await page.waitForSelector("text=You’re getting closer to the notes");
      await shot("better");
      const dots = await page.locator(".chart .dot").count();
      expect("dots", dots, dots === 12);
      await page.focus(".chart svg");
      await page.keyboard.press("ArrowRight");
      const first = await page.locator(".chart figcaption").innerText();
      expect("the first dot", first, /^6\d cents off on.*\s0 of 5 notes in tune$/.test(first));
      await page.tap(".chart svg", { position: { x: 330, y: 100 } });
      const last = await page.locator(".chart figcaption").innerText();
      expect("the last dot", last, /^2\d cents off on/.test(last));
      const lead = page.locator(".next .go");
      expect("what keeps coming up", await lead.allInnerTexts(), /flat|sharp/.test(await lead.first().innerText()));
      await page.click("text=Delete all takes");
      await page.click("button:text-is('Keep')");
      expect("takes kept", await page.locator(".takes li").count(), (await page.locator(".takes li").count()) === 12);
      await page.click("text=Delete all takes");
      await page.click("button:text-is('Delete')");
      await page.waitForSelector("text=Nothing here yet");
      await page.reload();
      await page.waitForSelector("text=Nothing here yet");
    }),

  "it all works, and says so, when the browser won't save anything": () =>
    withSinger("unsaved", singer("unsaved", "hold", { late: 0.1 }), async (page, shot) => {
      const seen = await practise(page, "hold", shot);
      expect("result", seen, seen.headline === "In tune");
      await page.goBack();
      await page.click("text=See your progress");
      await page.waitForSelector("text=your takes will be gone when you close this page");
      await page.click(".takes li a");
      await page.waitForSelector("text=Hear yourself");
    }, { saving: false }),

  "each mistake lands on the right note": () =>
    withSinger("mixed", singer("mixed", "five-notes", { cents: [0, -35, 0, 45, 0, -200, 0, 30, 0], late: 0.25 }), async (page, shot) => {
      const seen = await practise(page, "five-notes", shot);
      const right = [/^In tune/, /flat$/, /^In tune/, /sharp$/, /^In tune/, /^Sang .*, not /, /^In tune/, /sharp$/, /^In tune/];
      expect("notes", seen, seen.notes.length === 9 && seen.notes.every((n, i) => right[i]!.test(n)));
    }),

  "a late singer an octave lower is still in tune": () =>
    withSinger("octave", singer("octave", "chord", { semitones: 12, late: 0.5 }), async (page, shot) => {
      const seen = await practise(page, "chord", shot);
      expect("result", seen, seen.headline === "All 5 notes in tune" && /an octave higher/.test(seen.detail));
    }),

  "singing a song finds the hardest line, and everything is still there later": () => {
    const { from, to } = findSong("happy-birthday")!.lines[2]!;
    const cents = findSong("happy-birthday")!.times.map((_, i) => (i >= from && i < to ? (i % 2 ? 110 : -110) : 0));
    return withSinger("song", singerAlong("song", "happy-birthday", { cents }), async (page, shot) => {
      await openSong(page, "happy-birthday");
      const seen = await singAlong(page, shot);
      const right = ["^happy birthday to you 6 of 6$", "^happy birthday to you 6 of 6$", "^happy birthday, dear singer [0-2] of 7$", "^happy birthday to you! 6 of 6$"];
      expect("result", seen, seen.tips.join() === "One line to work on" && seen.lines.every((line, i) => new RegExp(right[i]!, "i").test(line)));

      await page.click(".lines li:nth-child(3) a"); // a close look at that line, without singing it again
      await page.waitForSelector("text=Line 3 of 4");
      const notes = await page.locator(".notes li > span:last-child").allInnerTexts();
      expect("its notes", notes, notes.length === 7 && notes.filter((n) => n.startsWith("Sang")).length >= 5);
      await shot("line");
      await page.goBack();
      await page.click(".tips .go");
      await page.waitForSelector("button:text-is('Sing this line')");
      expect("the slow speed", await page.isChecked("text=Slow"), await page.isChecked("text=Slow"));

      await page.goto(`${url}#happy-birthday`);
      await page.reload();
      await page.waitForSelector(".lines li a > span + span"); // they show up once the takes have been read
      const later = await lineResults(page);
      expect("the lines after a reload", later, later.join() === seen.lines.join());
      await page.goto(`${url}#progress`);
      await page.click(`.takes li:has-text("${seen.headline}")`);
      await page.waitForSelector("text=Hear yourself");
      expect("the saved take", await title(page), (await title(page)) === "Happy Birthday" && (await page.locator(".panel h2").first().innerText()) === seen.headline);
      await page.click("text=Hear yourself");
      await page.waitForTimeout(1500);
      await shot("opened");
      await page.click(".lines li:nth-child(3) a");
      await page.waitForSelector(".notes li");
    });
  },

  "one line of a song can be sung by itself": () =>
    withSinger("line", singerAlong("line", "twinkle", { late: 0.05 }, { line: 1 }), async (page, shot) => {
      await openSong(page, "twinkle");
      await page.click(".lines li:nth-child(2) a");
      const seen = await singAlong(page, shot, { start: "Sing this line" });
      expect("result", seen, seen.headline === "All 7 notes in tune" && seen.tips.join() === "Nothing to fix. What next?");
      await page.click(".tips .go");
      await page.waitForSelector("text=Line by line"); // back to the whole song
      const lines = await lineResults(page);
      expect("only that line has a score", lines, lines.filter((text) => /\d of \d/.test(text)).join() === "how I wonder what you are! 7 of 7");
    }),

  "someone who stops early is judged on what they sang": () =>
    withSinger("early", singerAlong("early", "amazing-grace", {}), async (page) => {
      await page.evaluate(() => Object.defineProperty(navigator, "wakeLock", { value: undefined })); // as inside some other sites
      await openSong(page, "amazing-grace");
      await page.click("button:text-is('Start')");
      await page.waitForSelector("text=Sing!");
      await page.waitForSelector("text=Touch the screen now and then");
      await page.waitForTimeout(10500);
      await page.click("text=Finish here");
      await page.waitForSelector("text=Hear yourself");
      const seen = { headline: await page.locator(".panel h2").first().innerText(), lines: await lineResults(page) };
      expect("result", seen, /^All 1[01] notes in tune$/.test(seen.headline) && seen.lines[0]!.endsWith("9 of 9") && !/\d of \d/.test(seen.lines.slice(1).join()));
    }),

  "music from a loudspeaker is noticed before it spoils the result": () =>
    withSinger("leak", singerAlong("leak", "twinkle", {}, { leak: 0.02 }), async (page, shot) => {
      await openSong(page, "twinkle");
      await page.click("button:text-is('Start')");
      await page.waitForSelector("text=I can hear the music through the microphone");
      await shot("message");
      await page.click("text=Sing anyway");
      await page.waitForSelector("text=Get ready");
    }, { microphone: true }),

  "the delay of the headphones is measured once and remembered": () =>
    withSinger("delay", soundFile("delay", 9, [], Array.from({ length: 6 }, (_, i) => ({ at: 0.5 + i + 0.18, loud: 0.05 }))), async (page, shot) => {
      await openSong(page, "twinkle");
      await shot("before");
      await page.click("text=Set up headphones");
      await page.click("text=Play the chirps");
      await page.waitForSelector("text=Chirp 3 of 6");
      await shot("chirps");
      await page.waitForSelector("text=Your headphones are ready");
      await shot("after");
      const found = parseInt(await page.locator(".reading").innerText());
      expect("the delay", found, found >= 175 && found <= 240); // the browser takes some time as well
      await page.click("text=Done");
      await page.waitForSelector("button:text-is('Start')");
      await page.reload();
      await page.waitForSelector(`text=Your headphones play ${found} ms behind`);
    }, { delay: null }),

  "headphones that the microphone can't hear get a hint": () =>
    withSinger("unheard", soundFile("unheard", 9), async (page) => {
      await page.goto(`${url}#headphones`);
      await page.click("text=Play the chirps");
      await page.waitForSelector("text=I couldn’t hear the chirps");
    }, { delay: null }),

  "a song can be added from a file, given another tune, and removed": () =>
    withSinger("added", soundFile("added", 1), async (page, shot) => {
      const pitches = [60, 62, 64, 65, 67, 65, 64, 62, 60, 64, 62, 60];
      const notes = pitches.map((midi, i): [number, number, number] => [midi, i + 4, 1]);
      const words = ["\\One ", "two ", "three ", "four ", "five ", "six ", "/se", "ven ", "eight ", "nine ", "ten ", "more "].map((text, i): [number, string] => [i + 4, text]);
      const file = midiFile([{ name: "Words", words: [[0, "@TMy counting song"], [0, "@TNobody"], ...words] }, { name: "Melody", channel: 1, notes }, { name: "Flute", channel: 2, instrument: 73, notes: notes.map(([m, s, l]) => [m + 7, s + 0.5, l]) }]);
      await page.click("text=Sing along with a band");
      await page.setInputFiles("#song-file", { name: "holiday.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a song") });
      await page.waitForSelector("text=I can’t read that file");
      await shot("wrong-file");
      await page.setInputFiles("#song-file", { name: "counting.kar", mimeType: "", buffer: Buffer.from(file) });
      await page.waitForSelector("h1:text-is('My counting song')");
      const lines = await page.locator(".lines li").allInnerTexts();
      expect("lines", lines, lines.join("|") === "One two three four five six|seven eight nine ten more");
      await shot("added");
      await page.selectOption(".choice select", { label: "Flute" });
      await page.waitForFunction(() => location.hash.endsWith("-1")); // another tune is another song
      await page.reload();
      await page.waitForSelector("h1:text-is('My counting song')");
      const tune = await page.locator(".choice select option:checked").innerText();
      expect("the tune after a reload", tune, tune === "Flute");
      await page.click("a[href='#songs']");
      expect("the list", await page.locator(".exercises li").first().innerText(), (await page.locator(".exercises li").first().innerText()).includes("Nobody"));
      await shot("songs");
      await page.click("text=My counting song");
      await page.click("text=Remove this song");
      await page.click("button:text-is('Remove')");
      await page.waitForSelector("text=Add a song");
      await page.reload();
      await page.waitForSelector("text=Silent Night");
      expect("the list after removing it", await page.locator(".exercises li").count(), (await page.locator(".exercises li").count()) === BUILT_IN.length);
    }),

  "takes from before there were songs are still there": () =>
    withSinger("upgrade", soundFile("upgrade", 1), async (page) => {
      // Make the database as the version without songs did, on an empty page, so that the app isn't in the way.
      await page.route("**/empty", (route) => route.fulfill({ contentType: "text/html", body: "<title>Empty</title>" }));
      await page.goto(`${url}empty`);
      const take = { ...perform("three-notes", { cents: -40 }, { startingNote: 48 }), when: Date.UTC(2026, 11, 31, 18, 30) };
      await page.evaluate(async (old) => {
        await new Promise((done) => (indexedDB.deleteDatabase("singing-coach").onsuccess = done));
        await new Promise<void>((done) => {
          const opening = indexedDB.open("singing-coach", 1);
          opening.onupgradeneeded = () => {
            opening.result.createObjectStore("takes", { keyPath: "when" });
            opening.result.createObjectStore("recordings");
          };
          opening.onsuccess = () => {
            const writing = opening.result.transaction(["takes", "recordings"], "readwrite");
            writing.objectStore("takes").put(old);
            writing.objectStore("recordings").put({ samples: new Int16Array(48000).fill(1000), sampleRate: 48000, before: 0.15, frames: [{ time: 0, midi: 48 }] }, old.when);
            writing.oncomplete = () => (opening.result.close(), done());
          };
        });
      }, take);
      await page.goto(`${url}#progress`);
      await page.click(".takes li a");
      await page.waitForSelector("text=Hear yourself"); // the sound is there too
      const headline = await page.locator(".panel h2").innerText();
      expect("the old take", headline, headline === "0 of 5 notes in tune");
    }),

  "silence gets a helpful message, not a score": () =>
    withSinger("silence", soundFile("silence", 12), async (page, shot) => {
      const seen = await practise(page, "hold", shot);
      expect("result", seen, /couldn’t hear/.test(seen.headline));
    }),

  "finding the range works from the first visit": () => {
    // Slides down to F2 and holds it, then slides up to C4 and holds that.
    const frames: PitchFrame[] = Array.from({ length: 560 }, (_, i) => {
      const t = i * 0.016;
      return { time: t, midi: t < 0.5 ? null : t < 2 ? 53 - (t - 0.5) * 8 : t < 4 ? 41 : t < 4.4 ? null : t < 6 ? 41 + (t - 4.4) * 11.875 : t < 8 ? 60 : null };
    });
    return withSinger("range", soundFile("range", 0, frames), async (page, shot) => {
      await shot("first-visit");
      await page.click("text=Find my range");
      await page.click("button:text-is('Start')");
      await page.waitForTimeout(3300);
      await shot("lowest");
      await page.click("text=Done");
      await page.waitForSelector("text=Your highest note");
      await page.click("button:text-is('Start')");
      await page.waitForTimeout(8300);
      await page.click("text=Done");
      await page.click("text=Use this range");
      const shown = await page.locator(".range p").innerText();
      await shot("home");
      expect("range", shown, shown === "Your range: F2 to C4");
      await page.reload();
      expect("range after a reload", shown, (await page.locator(".range p").innerText()) === "Your range: F2 to C4");
    }, { range: false });
  },

  "a blocked microphone is explained": () =>
    withSinger("blocked", soundFile("blocked", 1), async (page, shot) => {
      await page.click('a[href="#hold"]');
      await page.click("button:text-is('Start')");
      await page.waitForSelector("text=The microphone is blocked");
      await shot("message");
      await page.goBack();
      await page.waitForSelector("text=All exercises");
    }, { microphone: false }),
};

const server = new Worker(new URL("server.ts", import.meta.url));
const [url] = (await once(server, "message")) as [string];
const wanted = Object.entries(checks).filter(([name]) => process.argv.slice(2).every((word) => name.includes(word)));
let failed = 0;
// A few at a time: each one plays in real time, and too many at once would make the sound stutter.
const next = async () => {
  for (let job = wanted.shift(); job; job = wanted.shift()) {
    const [name, run] = job;
    try {
      await run();
      console.log(`ok    ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n      ${(error as Error).message.split("\n").slice(0, 6).join("\n      ")}`);
    }
  }
};
await Promise.all([next(), next(), next()]);
await Promise.all([server.terminate(), voices.terminate()]);
rmSync(work, { recursive: true });
process.exit(failed ? 1 : 0);
