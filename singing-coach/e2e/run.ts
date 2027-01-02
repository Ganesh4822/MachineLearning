// Uses the built app the way a person would, in a phone-sized Chromium, with a simulated singer on the
// browser's microphone. Run it with `npm run e2e`; it needs Playwright (see the README). Words after it pick
// checks by name (`npm run e2e -- flat`), and SHOTS=<folder> saves a picture of every screen.
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { beatLength, defaultStartingNote, findExercise, targetsFor } from "../src/music/exercises.ts";
import type { PitchFrame } from "../src/scoring/score.ts";
import { perform } from "../test/perform.ts";
import { sing, type Singer } from "../test/singer.ts";
import { voice } from "../test/voice.ts";

const { chromium, devices } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
const SAMPLE_RATE = 48000;
const RANGE = { low: 43, high: 62 };
const work = mkdtempSync(join(tmpdir(), "singing-coach-"));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

function saveWav(name: string, samples: Float32Array): string {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples.length * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((x, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2));
  const path = join(work, `${name}.wav`);
  writeFileSync(path, wav);
  return path;
}

/** The microphone opens just before the three-beat count-in, so the singer waits for that long first. */
function singer(name: string, id: string, how: Singer, slow = false): string {
  const exercise = findExercise(id)!;
  const frames = sing(targetsFor(exercise, defaultStartingNote(exercise, RANGE), slow), how);
  const wait = Math.round((3 * beatLength(slow) + 0.15 + frames[0]!.time) * SAMPLE_RATE);
  const sound = voice(frames, SAMPLE_RATE);
  const all = new Float32Array(wait + sound.length);
  all.set(sound, wait);
  return saveWav(name, all);
}

type Page = import("playwright").Page;

interface Browser {
  /** Whether the singer's range is already known. */
  range?: boolean;
  /** Whether the browser allows the microphone. */
  microphone?: boolean;
  /** Whether the browser lets the page save anything. */
  saving?: boolean;
}

async function withSinger(name: string, wav: string, use: (page: Page, shot: (moment: string) => Promise<void>) => Promise<void>, { range = true, microphone: allowed = true, saving = true }: Browser = {}) {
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
    withSinger("progress", saveWav("progress", new Float32Array(SAMPLE_RATE)), async (page, shot) => {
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

  "silence gets a helpful message, not a score": () =>
    withSinger("silence", saveWav("silence", new Float32Array(SAMPLE_RATE * 12)), async (page, shot) => {
      const seen = await practise(page, "hold", shot);
      expect("result", seen, /couldn’t hear/.test(seen.headline));
    }),

  "finding the range works from the first visit": () => {
    // Slides down to F2 and holds it, then slides up to C4 and holds that.
    const frames: PitchFrame[] = Array.from({ length: 560 }, (_, i) => {
      const t = i * 0.016;
      return { time: t, midi: t < 0.5 ? null : t < 2 ? 53 - (t - 0.5) * 8 : t < 4 ? 41 : t < 4.4 ? null : t < 6 ? 41 + (t - 4.4) * 11.875 : t < 8 ? 60 : null };
    });
    return withSinger("range", saveWav("range", voice(frames, SAMPLE_RATE)), async (page, shot) => {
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
    withSinger("blocked", saveWav("blocked", new Float32Array(SAMPLE_RATE)), async (page, shot) => {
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
await server.terminate();
rmSync(work, { recursive: true });
process.exit(failed ? 1 : 0);
