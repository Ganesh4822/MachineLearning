# Singing coach

A web app that plays a short tune, listens to you sing it back, and shows which notes were in tune and which were flat or sharp. Then it picks the one or two things most worth working on, and an exercise for each. Everything happens on your own device. Your takes are saved there, and never uploaded.

Steps 1 and 2 of four are built:

1. **Guided exercises.** You find your range, pick one of ten exercises, watch your voice as a line over the notes, and get a result for every note.
2. **Coaching.** You get tips after each take, a suggestion for what to practise next, and your progress over time. You can listen to your old takes again.

## Run it on a computer

You need [Node.js](https://nodejs.org) 22.18 or newer. In this folder:

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173.

## Run it on a phone

Phones only let secure pages use the microphone, so your computer's plain `http://` address won't work. There are two ways around that.

**Android, with a USB cable.** Turn on USB debugging on the phone and plug it in. With `npm run dev` running, use a second terminal:

```bash
adb reverse tcp:5173 tcp:5173
```

Then open http://localhost:5173 in Chrome on the phone.

**Any phone on the same Wi-Fi.**

```bash
npm run phone
```

Open the `Network` address it prints, which starts with `https://`. The browser will warn you about the certificate, because your computer made it itself. Choose Advanced, then continue to the page.

On an iPhone, turn silent mode off first, or you won't hear the tune.

## What it tells you

It can say that you were flat or sharp all the way through, that you sank or crept up as you went along, or that only the top notes, the jumps or a single note went wrong. It also notices notes that land unevenly or go missing, slides into notes, rushing, and long notes that waver, sink or creep up. You never get more than two tips at once.

It can't judge tone, strain, or whether a voice is pleasant to listen to, so it says nothing about them. If you slide between notes on purpose, as many styles do, ignore the tip about sliding.

Where the advice comes from, going by summaries of these studies rather than the full papers:

| Advice | Based on |
| --- | --- |
| Sing it slower | [Dalla Bella and others, 2007](https://pubmed.ncbi.nlm.nih.gov/17348539/), and [Larrouy-Maestri and Morsomme, 2014](https://orbi.uliege.be/bitstream/2268/122760/1/Larrouy-Maestri%20%26%20Morsomme%2c%20VPV1%2c%202014.pdf) |
| Pushing harder raises the pitch | [Chhetri and Park](https://pmc.ncbi.nlm.nih.gov/articles/PMC4842124), measured on an animal's voice box, and [a 1992 study at KTH](https://www.speech.kth.se/qpsr/1992/1992_33_1_049-064.pdf) |
| Hear the note in your head first, and keep the air coming to the end | What singing teachers often say. No study was found that tested it. |
| Everything else | Common sense, not research |

The progress screen only says you're getting closer to the notes when the change is clearly bigger than the usual ups and downs. That takes at least ten takes, and a small improvement can go unnoticed for a long time.

## Where your takes are kept

In the browser's own storage, on the device you sang on. The app keeps the results of every take, and the sound of the 50 newest and of the first take of each exercise. You can delete one take or all of them.

Clearing the browser's data deletes them too. Safari, and every browser on an iPhone, can also forget them [after a week without a visit](https://groups.google.com/g/tiddlywiki/c/-SX3TiRPVaY/m/Bd39oeP7AgAJ), or [when it closes](https://webkit.org/?p=10865) if the app is shown inside another site's page. A page opened from the home screen [should be safe from the one-week rule](https://www.osnews.com/story/131566/apple-just-killed-offline-web-apps-while-purporting-to-protect-your-privacy/). The progress screen warns you when any of this applies.

## How it works

| What happens | Where |
| --- | --- |
| Fits each exercise to your range | `src/music` |
| Plays the tune, counts you in, then records you | `src/audio` |
| Draws the moving line with quick pitch readings, then takes careful ones with [SwiftF0](https://github.com/lars76/swift-f0), a small neural network that runs in the browser | `src/pitch` |
| Works out which sound belongs to which note, and how far off each one was | `src/scoring` |
| Measures slides and steadiness, picks the tips and what to practise next, and looks for progress | `src/coaching` |
| Saves takes | `src/saved` |
| Shows it all | `src/screens` |

Two choices shape the rest:

- **The app always gives you the tune.** It can't tell a wrong note from a note you meant unless it knows what you were trying to sing. In a trial on two real singers, scoring free singing did no better than chance.
- **The tune stops before you sing.** The microphone never hears the app's own notes, so you don't need headphones.

Pitch is measured in cents: 100 cents is the step from one piano key to the next. Within 25 cents counts as in tune, and up to 50 as slightly off. Coming in late, pausing or holding notes longer doesn't cost you anything.

## How far to trust it

Checked so far, all on a computer:

- **Pitch, on real voices:** 380 notes cut from recordings of two singers and re-pitched by known amounts. Half were measured within 5 cents, and all within 15.
- **Tips, on imaginary singers:** 300 for each fault, all made up by a program. Good singers were left alone 95% of the time. The right fault was named at least 97% of the time for most faults, 84% for uneven singing, and 73 to 87% when only the top notes or the last note went wrong. In most of the misses, the tip was about a related fault or there was no tip.
- **Tips, on real voices:** only the two singers above and one more, none of whom slid or wavered much. None of them got a false tip about sliding, wavering or sinking.
- **Progress, on imaginary singers:** of those who never changed, 2 to 10 in 100 were told at some point during 60 takes that they'd clearly improved. Of those who went from 45 to 15 cents off within 30 takes, about 65 in 100 were told so. Going from 45 to 25 was noticed in only 34 in 100, even after 60 takes.
- **The whole app:** a phone-sized Chrome with simulated singers on its microphone. They sang well, flat, late, an octave away, at the slow speed, with slides, with a sinking note, with wrong notes, and not at all. Saved takes came back after a reload, and could be played and deleted.

Not checked yet: a real phone, a noisy room, an iPhone or any other Safari, and whether the tips help real people sing better.

## Tests

```bash
npm test
```

The browser tests need Playwright, which isn't installed by default because of its size:

```bash
npm install --no-save playwright && npx playwright install chromium
```

```bash
npm run e2e
```

## Next steps

3. **Songs:** sing along to MIDI or karaoke files, with headphones.
4. **Your own songs:** find the tune in any recording.

## Credits

The pitch model is [SwiftF0](https://github.com/lars76/swift-f0) by Lars Nieradzik, under the MIT licence (`src/pitch/swift-f0/LICENSE`). The live line uses [pitchy](https://github.com/ianprime0509/pitchy), the model runs on [ONNX Runtime](https://onnxruntime.ai), and takes are saved with [idb](https://github.com/jakearchibald/idb).
