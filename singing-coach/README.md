# Singing coach

A web app that listens to you sing and shows which notes were in tune and which were flat or sharp. You sing back short tunes, or whole songs along with a band. Then it picks the one or two things most worth working on, and something to practise for each. Everything happens on your own device. Your takes are saved there, and never uploaded.

Steps 1 to 3 of four are built:

1. **Guided exercises.** You find your range, pick one of ten exercises, watch your voice as a line over the notes, and get a result for every note.
2. **Coaching.** You get tips after each take, a suggestion for what to practise next, and your progress over time. You can listen to your old takes again.
3. **Songs.** You sing along with a band, in a key that suits you, and see how each line went. There are six old songs to start with, and you can add your own MIDI and karaoke files.

## Run it on a computer

You need [Node.js](https://nodejs.org) 22.18 or newer. In this folder:

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:5173. Run `npm install` again after each update, because new versions can need new packages.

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

## Sing songs

**Use headphones.** You sing while the music plays, and the microphone should hear only you. At the start of every song the app checks whether the music gets into the microphone, and stops if it does. Leave one ear free, so that you can hear yourself.

**Measure their delay once.** All headphones play a little late, and Bluetooth ones up to a third of a second. The app plays six chirps while you hold one side to the microphone, and works out the delay from those. Without it you still get a result for every note, but the app can't tell whether you're with the band. Measure again if you change headphones.

**Add your own songs** as MIDI or karaoke files, which end in `.mid` or `.kar`. MP3s and videos don't work, because they don't say which notes to sing. In each file the app looks for the part that is sung. If nothing in the file says which one that is, it guesses and tells you so. You can pick another part yourself. You're marked against the notes in the file, so if those are wrong, your result is too.

**Work on the hard lines.** After a song you see how each line went. Tap one to look at it closely, and to sing it by itself, slowly if you like.

Three things to know:

- The band is a simple synthesizer, not real instruments.
- The app keeps the phone's screen on while you sing. Where it isn't allowed to, such as inside another site's page, it asks you to touch the screen now and then.
- On an iPhone, the sound can [move from the headphones to the phone's speaker](https://bugs.webkit.org/show_bug.cgi?id=282939) when the microphone is on, or [get duller](https://bugs.webkit.org/show_bug.cgi?id=311451). If that happens, songs won't work well there.

## What it tells you

It can say that you were flat or sharp all the way through, that you sank or crept up as you went along, or that only the top notes, the jumps or a single note went wrong. It also notices notes that land unevenly or go missing, slides into notes, rushing, and long notes that waver, sink or creep up. You never get more than two tips at once.

In songs it can also tell you which line needs the most work, that your voice would like another key better, and that you sang behind or ahead of the music. It says nothing about sliding there, because many styles do that on purpose.

It can't judge tone, strain, or whether a voice is pleasant to listen to, so it says nothing about them. If you slide between notes on purpose in the exercises too, ignore the tip about sliding.

Where the advice comes from, going by summaries of these studies rather than the full papers:

| Advice | Based on |
| --- | --- |
| Sing it slower | [Dalla Bella and others, 2007](https://pubmed.ncbi.nlm.nih.gov/17348539/), and [Larrouy-Maestri and Morsomme, 2014](https://orbi.uliege.be/bitstream/2268/122760/1/Larrouy-Maestri%20%26%20Morsomme%2c%20VPV1%2c%202014.pdf) |
| Pushing harder raises the pitch | [Chhetri and Park](https://pmc.ncbi.nlm.nih.gov/articles/PMC4842124), measured on an animal's voice box, and [a 1992 study at KTH](https://www.speech.kth.se/qpsr/1992/1992_33_1_049-064.pdf) |
| Sing songs without the tune playing along, unless you turn it on | [Pfordresher and Brown, 2007](https://www.acsu.buffalo.edu/~pqp/pdfs/Pfordresher&Brown_2007_MP.pdf): people who sing off pitch seemed to do worse with the tune in their ears |
| Hear the note in your head first, and keep the air coming to the end | What singing teachers often say. No study was found that tested it. |
| Everything else | Common sense, not research |

The progress screen only says you're getting closer to the notes when the change is clearly bigger than the usual ups and downs. That takes at least ten takes, and a small improvement can go unnoticed for a long time.

## Where your takes and songs are kept

In the browser's own storage, on the device you sang on. The app keeps the songs you add, the results of every take, and the sound of the 50 newest takes and of the first take of each exercise. Whole songs take up much more space, so it keeps the sound of only the newest five. You can delete one take or all of them, and remove songs.

Clearing the browser's data deletes them too. Safari, and every browser on an iPhone, can also forget them [after a week without a visit](https://groups.google.com/g/tiddlywiki/c/-SX3TiRPVaY/m/Bd39oeP7AgAJ), or [when it closes](https://webkit.org/?p=10865) if the app is shown inside another site's page. A page opened from the home screen [should be safe from the one-week rule](https://www.osnews.com/story/131566/apple-just-killed-offline-web-apps-while-purporting-to-protect-your-privacy/). The progress screen warns you when any of this applies.

## How it works

| What happens | Where |
| --- | --- |
| Fits each exercise and song to your range | `src/music` |
| Reads songs: finds the tune, its words and its lines | `src/songs` |
| Plays the tune or the band, counts you in, records you, and measures the headphones | `src/audio` |
| Draws the moving line with quick pitch readings, then takes careful ones with [SwiftF0](https://github.com/lars76/swift-f0), a small neural network that runs in the browser | `src/pitch` |
| Works out which sound belongs to which note, and how far off each one was | `src/scoring` |
| Measures slides and steadiness, picks the tips and what to practise next, and looks for progress | `src/coaching` |
| Saves takes and songs | `src/saved` |
| Shows it all | `src/screens` |

Three choices shape the rest:

- **The app always gives you the tune.** It can't tell a wrong note from a note you meant unless it knows what you were trying to sing. In a trial on two real singers, scoring free singing did no better than chance.
- **In the exercises, the tune stops before you sing.** The microphone never hears the app's own notes, so you don't need headphones.
- **In songs, pitch and timing are judged separately.** The app first works out how far behind or ahead of the music you were, on the whole and in each line. Then it looks at your notes where you really sang them.

Pitch is measured in cents: 100 cents is the step from one piano key to the next. Within 25 cents counts as in tune, and up to 50 as slightly off. In songs, notes shorter than about a third of a second get twice that, because the voice barely lands on them. Coming in late, pausing or holding notes longer doesn't cost you anything.

## How far to trust it

Checked so far, all on a computer:

- **Pitch, on real voices:** 380 notes cut from recordings of two singers and re-pitched by known amounts. Half were measured within 5 cents, and all within 15.
- **Tips, on imaginary singers:** 300 for each fault, all made up by a program. Good singers were left alone 95% of the time. The right fault was named at least 97% of the time for most faults, 84% for uneven singing, and 73 to 87% when only the top notes or the last note went wrong. In most of the misses, the tip was about a related fault or there was no tip.
- **Tips, on real voices:** only the two singers above and one more, none of whom slid or wavered much. None of them got a false tip about sliding, wavering or sinking.
- **Songs, on real voices:** the same two singers' notes, put together into the six built-in songs, 542 notes in all. Half were measured within 5 cents, and 90% within 13. How far behind or ahead of the music they were came out right to about 0.02 seconds.
- **Tips for songs, on imaginary singers:** about 350 for each fault, in the built-in songs and 17 others. In whole songs, good singers were left alone 95% of the time. The right fault was named at least 99% of the time, except for long notes that sink, at 82%. Single lines are harder to judge: good singers were left alone 90% of the time, and flat or sharp singing was named 85% of the time.
- **Finding the tune:** the app picked the right part in all 12 files where the names or the words show which one is sung. In files without either it has to guess.
- **The delay of headphones:** only simulated. It was found to within a thousandth of a second, even when the chirps were quieter than the noise around them.
- **The band:** measured for loudness and crackling, but nobody has listened to it yet.
- **Progress, on imaginary singers:** of those who never changed, 2 to 10 in 100 were told at some point during 60 takes that they'd clearly improved. Of those who went from 45 to 15 cents off within 30 takes, about 65 in 100 were told so. Going from 45 to 25 was noticed in only 34 in 100, even after 60 takes.
- **The whole app:** a phone-sized Chrome with simulated singers on its microphone. They sang well, flat, late, an octave away, at the slow speed, with slides, with a sinking note, with wrong notes, and not at all. They also sang a song, one line of it, and only its beginning. Saved takes and added songs came back after a reload, and could be deleted.

Not checked yet: real headphones, a real phone, a noisy room, an iPhone or any other Safari, and whether the tips help real people sing better.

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

## Next step

4. **Your own songs:** find the tune in any recording.

## Credits

The pitch model is [SwiftF0](https://github.com/lars76/swift-f0) by Lars Nieradzik, under the MIT licence (`src/pitch/swift-f0/LICENSE`). The live line uses [pitchy](https://github.com/ianprime0509/pitchy), the model runs on [ONNX Runtime](https://onnxruntime.ai), and takes are saved with [idb](https://github.com/jakearchibald/idb).
