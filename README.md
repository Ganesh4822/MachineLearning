# Local Gallery

An offline Android gallery app with a Rust core. See [PLAN.md](PLAN.md) for the full plan.

## What works now (step P0/P1)

- **Photo grid** of everything on the phone, newest first, with day headers. Tap "N cols" to change the number of columns.
- **Viewer**: swipe between photos, pinch or double-tap to zoom, play videos, share, move to trash.
- **Rust core** running on the phone: every photo and video is mirrored into its own SQLite library. The line under the title shows the Rust version and item count.
- **Duplicates**: the Rust core hashes every file (BLAKE3) and lists byte-identical copies. You can move the extra copies to Android's trash, after a system confirmation; trashed items can be restored for 30 days.
- **Offline**: the app has no `INTERNET` permission, so Android blocks all network access for it. The build strips that permission if any library tries to add it.

Not built yet: face recognition, Defuse, albums view, search. See the roadmap in PLAN.md.

## Layout

```
rust/                 Rust workspace
  crates/core/        library DB, hashing, EXIF, duplicates (no Android code)
  crates/ffi/         UniFFI bridge exposed to Kotlin
  cli/                gallery-cli: run the core on a folder on your PC
  uniffi-bindgen/     generates the Kotlin bindings
android/              Android app (Kotlin + Jetpack Compose)
```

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

The first build compiles the Rust core for phones and generates the Kotlin bindings. That takes a few minutes; later builds are faster.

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

## Tests

```bash
cd rust && cargo test --workspace
```

```bash
cd android && ./gradlew testDebugUnitTest
```

The Android unit tests call the real Rust library through the generated Kotlin bindings on your computer, so the Kotlin↔Rust boundary is checked without a phone.
