# Local Gallery

An offline Android gallery app with a Rust core. See [PLAN.md](PLAN.md) for the full plan.

All paths and commands below are relative to this folder, `local-gallery/`.

## What works now (steps P0–P2)

- **Photo grid** of everything on the phone, newest first, with day headers. Tap "N cols" to change the number of columns.
- **Viewer**: swipe between photos, pinch or double-tap to zoom, play videos, share, move to trash.
- **Rust core** running on the phone: every photo and video is mirrored into its own SQLite library. The line under the title shows the Rust version and item count.
- **Duplicates**: the Rust core hashes every file (BLAKE3) and lists byte-identical copies. You can move the extra copies to Android's trash, after a system confirmation; trashed items can be restored for 30 days.
- **People** (on-device face recognition): the Rust core finds faces with YuNet, describes each with SFace (128 numbers), and groups faces into people. Someone becomes a person once their face is in at least 3 photos. You can name people, combine two people who are the same person, take wrong faces out ("Not Asha"; they won't be put back automatically), and hide people. Scanning runs from the People tab, and also by itself while the phone is charging.
  - The **viewer shows who is in each photo**; tap a face to open that person.
  - Tap an unknown face for **"Who is this?"**: the most likely people are listed first, or start a new person, or mark a wrong detection as "Not a face". This is also how people with fewer than 3 photos get a name.
  - The People tab asks **"Same person?"** when two people's faces look alike (usually one person split in two by the strict grouping). One tap combines them; a "No" is remembered, and two people you named differently are never suggested.
- **Offline**: the app has no `INTERNET` permission, so Android blocks all network access for it. The build strips that permission if any library tries to add it. The face models ship inside the app.

Not built yet: faces in videos, Defuse, albums view, search. See the roadmap in PLAN.md.

### How well does face recognition work?

On a small set of public test photos (21 photos of 5 people), every face in the group photos was matched to the right person, same-person similarity was 0.62–0.98 and different people scored at most 0.26, so the grouping thresholds (0.45 to start a person, 0.40 to join one) have a wide margin. That set is tiny. Real family photos (relatives who look alike, children growing up, dark or blurry shots) will be harder, so the thresholds are deliberately strict: a person split in two is fixed with one "Same person as…", while a wrong merge needs face-by-face review. Try it on your own photos with the PC tool below before trusting it.

Speed on a desktop CPU (one core): about 140 ms per photo, of which 90 ms is finding faces and about 30 ms per face is recognising it. Phones will be slower; the first scan of a big library is a job for the charger overnight.

## Screens

![The app's screens](docs/screens.png)

These are the app's real screens, drawn on a computer with sample data and made-up pictures, with no phone or emulator. They come from `android/app/src/screenshotTest` (Google's Compose screenshot testing, the same renderer as Android Studio's previews). After changing the UI, redraw them with:

```bash
cd android && ./gradlew updateDebugScreenshotTest
```

`./gradlew validateDebugScreenshotTest` checks that the screens still match the saved images in `android/app/src/screenshotTestDebug/reference/`. `tools/screens_overview.py` builds the overview above from them. These images show layout only; they don't test photo access, the phone's real gallery or speed.

## Layout

```
rust/                 Rust workspace
  crates/core/        library DB, hashing, EXIF, duplicates, people (no Android code)
  crates/faces/       face detection, alignment and recognition (tract + ONNX)
  crates/ffi/         UniFFI bridge exposed to Kotlin
  cli/                gallery-cli: run the core on a folder on your PC
  uniffi-bindgen/     generates the Kotlin bindings
android/              Android app (Kotlin + Jetpack Compose)
models/               face model licences and checksums (the models are downloaded by the build)
docs/                 architecture notes and the screen overview image
tools/                small helper scripts
```

What each part does and where every feature lives: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## One-time setup on your computer

Works on Windows, macOS or Linux.

1. Install **Android Studio**. Then in *Settings → Languages & Frameworks → Android SDK → SDK Tools*, tick **NDK (Side by side)**. The build asks for NDK `29.0.14206865`, and Gradle normally downloads it by itself.
2. Install **Rust** from https://rustup.rs, then add the Android targets and cargo-ndk:

```bash
rustup target add aarch64-linux-android x86_64-linux-android
```

```bash
cargo install cargo-ndk
```

## Put the app on your phone

1. On the phone: *Settings → About phone*, tap **Build number** 7 times, then turn on *Developer options → USB debugging*.
2. Connect the phone by USB and accept the "Allow USB debugging" prompt.
3. Build and install, either by opening the `android/` folder in Android Studio and pressing **Run**, or from a terminal in `android/`:

```bash
./gradlew installRelease
```

On Windows use `gradlew.bat installRelease`. The release build is smoother than a debug build; for an app you install yourself it is signed with the debug key.

The first build downloads the face models (about 39 MB, checked by SHA-256), compiles the Rust core for phones and generates the Kotlin bindings. That can take 10–20 minutes; later builds are much faster.

## Try the Rust core on your PC

```bash
cd rust
```

```bash
cargo run --release -p gallery-cli -- --db test.db scan /path/to/a/photo/folder
```

```bash
cargo run --release -p gallery-cli -- --db test.db dupes
```

Faces (needs the models: `cd android && ./gradlew downloadFaceModels`). With `--crops`, it writes one image per person with all their faces, so you can see at a glance whether the grouping is right:

```bash
cargo run --release -p gallery-cli -- --db test.db faces /path/to/a/photo/folder --crops /tmp/faces
```

## Tests

```bash
cd rust && cargo test --workspace
```

```bash
cd android && ./gradlew testDebugUnitTest
```

The Android unit tests call the real Rust library through the generated Kotlin bindings on your computer, so the Kotlin↔Rust boundary is checked without a phone.
