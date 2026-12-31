# Singing coach

A web app that plays a short tune, listens to you sing it back, and shows which notes were in tune and which were flat or sharp. Everything happens on your own device. Nothing you sing is uploaded or saved.

This is step 1, guided exercises. You find your range, pick one of seven exercises, watch your voice as a line over the notes, and get a result for every note.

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

## How it works

| What happens | Where |
| --- | --- |
| Fits each exercise to your range | `src/music` |
| Plays the tune, counts you in, then records you | `src/audio` |
| Draws the moving line with quick pitch readings, then takes careful ones with [SwiftF0](https://github.com/lars76/swift-f0), a small neural network that runs in the browser | `src/pitch` |
| Works out which sound belongs to which note, and how far off each one was | `src/scoring` |
| Shows it all | `src/screens` |

Two choices shape the rest:

- **The app always gives you the tune.** It can't tell a wrong note from a note you meant unless it knows what you were trying to sing. In a trial on two real singers, scoring free singing did no better than chance.
- **The tune stops before you sing.** The microphone never hears the app's own notes, so you don't need headphones.

Pitch is measured in cents: 100 cents is the step from one piano key to the next. Within 25 cents counts as in tune, and up to 50 as slightly off. Coming in late or holding notes longer doesn't cost you anything.

## How far to trust it

Checked so far, all on a computer:

- **Real voices:** 380 notes cut from recordings of two singers and re-pitched by known amounts. Half were measured within 5 cents, and all within 15.
- **The whole app:** a phone-sized Chrome with simulated singers on its microphone: in tune, flat on purpose, late, an octave away, silent, and singing wrong notes.

Not checked yet: a real phone, a noisy room, or an iPhone.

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

2. **Coaching:** tips, exercises chosen from your results, saved recordings, and progress over time.
3. **Songs:** sing along to MIDI or karaoke files, with headphones.
4. **Your own songs:** find the tune in any recording.

## Credits

The pitch model is [SwiftF0](https://github.com/lars76/swift-f0) by Lars Nieradzik, under the MIT licence (`src/pitch/swift-f0/LICENSE`). The live line uses [pitchy](https://github.com/ianprime0509/pitchy), and the model runs on [ONNX Runtime](https://onnxruntime.ai).
