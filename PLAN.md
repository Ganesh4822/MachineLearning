# Local Gallery: mobile-first plan (Android first)

A phone gallery app with a **Rust core**. It works like a normal gallery (photo grid, albums, viewer, videos, people) with three requirements:

1. **Fully offline.** It never touches the internet.
2. **On-device face recognition** using small local models.
3. **"Defuse"**: shrink the storage used by photos and videos, then bring back full quality when needed.

This is a hobby project, so the plan favours early visible results on your own phone over polish and store releases.

> The earlier desktop-first version of this plan is in git history (first commit). Desktop and iOS become later phases that reuse the same Rust core.

---

## 0. Why Android first

| | Android | iPhone |
|---|---|---|
| Computer you need | Any: Linux, Windows or Mac | **A Mac with Xcode** |
| Installing on your own phone | Free, via USB debugging; the app stays installed | Free Apple ID builds **expire after 7 days**; a paid developer account ($99/year) is needed for longer |
| Access to your photos | Full access possible (see §3.1) | Only through Apple Photos (PhotoKit) |
| Can Defuse really free space? | **Yes** | **Mostly no**: Apple Photos keeps the original after an edit so it can "Revert", and deletions need confirmation and sit in "Recently Deleted" for 30 days. Defuse works only for photos you move into the app's own library. |
| Blocking the internet | Leave out the `INTERNET` permission and the OS blocks all network access for the app | No per-app switch; you rely on the code not making calls |
| Rust tooling | `cargo-ndk` + UniFFI, well trodden | UniFFI + Xcode, also works |

If your phone is an iPhone, see §9.

---

## 1. Honest note on Defuse (still the most important section)

Once a photo or video has been shrunk by throwing away detail, **no software can rebuild the exact original**. AI models, including diffusion models, *invent* detail that looks right. The result is not the photo you took: faces, skin texture and small text can come back slightly different. Only lossless compression or a stored copy gives back the real original.

Defuse levels on Android:

| Level | How (Android) | Rough saving* | Can other apps still open it? | What "restore" gives |
|---|---|---|---|---|
| **Dedupe** | Exact duplicates by hash; near-duplicates and bursts by perceptual hash | Varies; often the biggest win | n/a | Nothing is lost |
| **T0: Lossless** | JPEG → JPEG XL (libjxl, called from Rust) | JPEG ≈ 20%; **HEIC and video ≈ 0%** | No: the file moves into the app's vault (most Android versions can't read JXL) | **The exact original file**, byte-checked |
| **T1: Looks the same** | Images → HEIC/AVIF; video → HEVC with the phone's **hardware encoder** | Images ~40–50%; H.264 video ~30–50%; already-HEVC video: little | **Yes**, if kept as HEIC/AVIF in the normal gallery | A very close copy, not the original |
| **T2: AI restore** | Downscale + strong compression, **faces kept at T1 quality**; a compact super-resolution model rebuilds the photo when you export or share it | ~85–95% | No (vault) | An **AI-made copy**, labelled "AI-restored" |
| **Archive** | Copy originals to an SD card, a USB-C drive or a PC over a cable, and keep a T1/T2 copy on the phone | ~100% of the phone space | n/a | The real original, from that drive |

\* Rough figures from how the codecs usually behave. Phase 0 measures them on *your* photos, and the app shows the measured saving before it changes anything.

Phone-specific facts:
- New phones mostly shoot **HEIC photos and HEVC video**, which are already compact, so T0 does little for them. Many Android phones still save JPEG by default, and T0 helps there.
- **Ultra HDR JPEGs** (recent Pixel/Samsung) and **Motion Photos** keep extra data after the main JPEG. It's unknown whether libjxl keeps that data. The byte-exact check settles it per file: if the round trip isn't identical, that file is skipped for T0. Phase 0 tests this on real files.
- **Video encoding stays on the hardware HEVC encoder.** Software AV1 on a phone is very slow and heats it up. Video T2 (AI upscaling every frame) is out of scope on mobile.
- T2 restore on a phone CPU takes seconds or more per photo, so it runs only when you export or share, in tiles, with a small model. Phase 0 measures the real speed.

---

## 2. Architecture

```
┌──────────────── Android app (Kotlin + Jetpack Compose) ────────────────┐
│ UI: grid, viewer, albums, people, storage screen                       │
│ Platform: permissions, MediaStore queries, system thumbnails,          │
│           Media3 ExoPlayer (playback), Media3 Transformer (HEVC        │
│           transcode), WorkManager (background jobs on charger)         │
└───────────────────────────────┬────────────────────────────────────────┘
                                │ UniFFI-generated Kotlin bindings
                                │ (file descriptors passed in, not paths)
┌───────────────────────────────▼────────────────────────────────────────┐
│ Rust core: libgallery.so  (also builds on your PC for tests + a CLI)   │
│  core     SQLite DB (rusqlite, bundled), MediaStore sync state, jobs   │
│  index    hashing (BLAKE3), EXIF, dedupe (perceptual hash)             │
│  faces    YuNet detect → align → SFace embed → cluster → people        │
│  defuse   T0 libjxl, T2 downscale + face patches, verify, restore, vault│
│  ml       tract (pure Rust) first; ONNX Runtime via `ort` if too slow  │
└────────────────────────────────────────────────────────────────────────┘
```

**Who does what:**
- **Android (Kotlin)** does what the phone already does well and fast: thumbnails (`ContentResolver.loadThumbnail`), HEIC decoding, video playback, hardware video encoding, background scheduling, permissions.
- **Rust** does the core logic you'd reuse on iOS or desktop later: the database, indexing, face detection and recognition, clustering, Defuse codecs and verification, and the safety logic.
- Trying to do *everything* in Rust on a phone is the wrong goal. Hardware video encoders and the gallery database are only practical through Android's APIs.

**UI choice.** Recommended: **Kotlin + Jetpack Compose**, giving a smooth native grid, pinch-zoom and easy Android APIs. Alternatives:
- **Tauri 2 (mobile):** more of the app in Rust/Svelte, and one UI for desktop later. But a webview grid is less smooth on phones, and you still write Kotlin plugins for MediaStore, background work and video.
- **All-Rust UI (Slint / Dioxus / egui):** the most Rust, but the most work to make it feel like a normal gallery (gestures, fast scrolling), and less mature on Android.

---

## 3. Features

### 3.1 Getting at your photos
- **Simplest for a personal app: "All files access"** (`MANAGE_EXTERNAL_STORAGE`). Rust can open files directly, the Defuse vault can live in a normal folder, and nothing asks for confirmation per file. The Play Store only allows this permission for certain app types, which doesn't matter for an app you install yourself.
- **The "proper" route:** `READ_MEDIA_IMAGES` / `READ_MEDIA_VIDEO` plus MediaStore write, trash and delete requests, which show a system dialog per batch. Android 12+ also has a "Media management apps" special access (`MANAGE_MEDIA`) that removes those dialogs. **Do this in a later phase.**
- Request **full** photo access. Android 14+ lets users grant access to only selected photos, which a gallery can't work with.
- **Sync:** read MediaStore into the Rust DB, and use MediaStore generation numbers (Android 11+) for fast incremental updates. After the app adds or removes files, ask the media scanner to rescan so other apps see the change.

### 3.2 Gallery basics
- Photo grid with date headers, pinch to change the number of columns, and a fast-scroll bar. Thumbnails come from the system thumbnail API and are loaded with Coil.
- Viewer: swipe between items, pinch and double-tap zoom (for example the Telephoto library), info panel (date, camera, size, Defuse level), share, delete.
- Video playback with Media3 ExoPlayer.
- Albums = the phone's folders, plus app-only albums. Favourites and trash use Android's own (`IS_FAVORITE`, `IS_TRASHED`, Android 11+), so other apps stay consistent.
- Search: by date, person, album and photo/video.

### 3.3 Face recognition (on the phone)
- **Models:** **YuNet** (2026may, MIT) finds faces (≈0.2 MB) and **SFace** (Apache-2.0) recognises them, both from OpenCV Zoo; licences confirmed from the model folders. SFace's int8 version uses an operator `tract` doesn't support, so the app ships the full-precision model (38.7 MB, read in place from the APK). See `models/README.md`.
- **Steps:** find faces → drop tiny or blurry ones → align each face using 5 landmark points → turn it into a vector of numbers → group similar faces into people → you name, merge and split. Your corrections are never undone by later regrouping.
- **Runtime:** **`tract`** (pure Rust, builds for Android with no extra native libraries) runs both models: about 90 ms per photo for detection (two passes) and 30 ms per face on a desktop core. If it proves too slow on phones, switch to **ONNX Runtime** via `ort` with the `.so` from the official Android package (`load-dynamic`). Don't depend on NNAPI, which Android 15 deprecated.
- **Battery and heat:** the first scan of a big library runs as a WorkManager job **only while charging and idle**, in batches with checkpoints. Expect it to be an overnight job for large libraries; Phase 0 measures the actual speed. New photos are processed in small batches as they arrive.
- Vectors from different models can't be compared. The model name is stored with each vector, and changing models means re-scanning.

### 3.4 Defuse on the phone
- **Vault location matters.** App-private storage is **deleted when the app is uninstalled**, so defused photos stored there would be lost. The vault therefore lives in a normal shared folder (for example `/storage/emulated/0/GalleryVault/` with a `.nomedia` file so other galleries don't list it), which survives an uninstall.
- **Safety steps per photo:**
  1. Hash the original.
  2. Write the defused file.
  3. **Decode it and check it** (T0: byte-identical rebuild; T1/T2: a quality score plus checks that date, GPS and orientation survived).
  4. Write a small sidecar note (`.defuse.json`) next to it.
  5. Update the DB.
  6. Move the original to the trash (Android keeps trashed items for 30 days).
  7. Only then does it disappear for good.
- **Storage screen:** how much each level would save (measured on a sample), what's in the vault and the trash, a "Defuse selected" button, and a rule like "defuse photos older than 1 year that aren't favourites".
- **Restore** writes the original (T0) or the rebuilt copy (T1/T2) back to the normal gallery. Rebuilt copies are tagged "AI-restored" where that applies.
- **Back up the vault** to a PC or drive now and then. Phones get lost and break, and with no internet there is no cloud copy.
- If a backup app (such as Google Photos) syncs this phone, deleting originals on the phone may also affect the backup. Check that before enabling Defuse.

---

## 4. Offline guarantee
- The app's manifest has **no `INTERNET` permission**. Android then blocks every network connection for the app, whatever the code does.
- Libraries can sneak that permission back in through manifest merging. Check the merged manifest in every build and add `tools:node="remove"` for `INTERNET` as a lock.
- Models ship inside the APK; nothing is downloaded.
- Building the app may download dependencies (Gradle, cargo). That happens on your computer at build time, never in the app.

---

## 5. Tooling
- **Android Studio** + the Android NDK.
- **Rust** with the `aarch64-linux-android` target (most phones), plus `x86_64-linux-android` for the emulator.
- **`cargo-ndk`** builds the Rust `.so` from a Gradle task. **UniFFI** generates the Kotlin bindings.
- **libjxl** cross-compiled for Android (C++ with CMake, through `jpegxl-rs`). This is the fiddliest build step, so Phase 0 tries it first.
- **PC CLI:** the Rust core also builds as `gallery-cli` on your computer. Testing faces and Defuse on a folder of photos there is much faster than deploying to the phone every time.

---

## 6. Repository layout
```
rust/
  Cargo.toml          # workspace
  crates/
    core/             # DB, sync state, jobs
    index/            # hashing, EXIF, dedupe
    faces/            # detect, align, embed, cluster
    defuse/           # tiers, verify, restore, vault
    ml/               # tract / ort wrapper, model loading + checksums
    ffi/              # UniFFI interface exposed to Kotlin (later Swift)
  cli/                # gallery-cli for testing on a PC
android/
  app/                # Kotlin + Compose UI, MediaStore, WorkManager, Media3
models/               # yunet.onnx, sface_int8.onnx, sr_compact.onnx + manifest (sha256, licence)
testdata/             # small set of sample photos (various formats, broken files)
```

---

## 7. Roadmap (hobby pace, each step ends with something you can use on your phone)

| Step | What you build | Done when… |
|---|---|---|
| **P0 Setup + experiments** | Android Studio + Rust + cargo-ndk + UniFFI "hello from Rust" on your phone. YuNet + SFace with `tract` on the phone. libjxl round-trip on ~200 of your own photos (include Ultra HDR and Motion Photos). | Rust code runs on your phone; you know faces per second on your phone; you know which of your photos T0 can shrink, and by how much |
| **P1 Basic gallery** | Permissions, MediaStore → Rust DB sync, grid with date headers, viewer with zoom and swipe, video playback, folders, favourites, trash | You can use it instead of your normal gallery for browsing |
| **P2 People** | Background face scan (on charger), People screen, name/merge/split, filter by person | It finds the right people in your own photos well enough that fixing it by hand is quick |
| **P3 Defuse T0 + vault + dedupe** | Storage screen, duplicates, T0 with byte checks, vault folder, restore, undo via trash | Restoring gives byte-identical files; killing the app mid-way never loses a photo |
| **P4 Defuse T1** | HEIC/AVIF for images; HEVC for videos via Media3 Transformer | Real space saved, with photos still visible in other apps |
| **P5 Defuse T2 (experimental)** | Downscale with saved face patches; compact super-resolution on export | Exported photos are clearly labelled "AI-restored", and faces are the real ones |
| **Later** | iPhone app (SwiftUI + same Rust core), desktop app (Tauri + same Rust core), Android `MANAGE_MEDIA` route, offline place names | — |

---

## 8. Risks
| Risk | Mitigation |
|---|---|
| Losing real photos (the worst possible bug) | Check before deleting, trash for 30 days, sidecar notes, vault outside app storage, tests that kill the app mid-way |
| Uninstalling wipes defused photos | Vault in a shared folder, never in app-private storage |
| T2 output mistaken for the real photo | Clear wording before running T2, "AI-restored" badge and metadata tag, real face patches |
| Phone gets hot or battery drains | Heavy work only while charging and idle; batches; small models |
| libjxl or ONNX Runtime build pain for Android | Tried first in P0; `tract` (pure Rust) avoids the ONNX Runtime build entirely |
| Face data is personal biometric data | Stays on the phone (and there's no internet anyway); "delete all face data" button |
| Face models' licences | YuNet/SFace (check the LICENSE files); avoid InsightFace models unless the use is non-commercial |

---

## 9. If your phone is an iPhone
- You need a Mac with Xcode. The UI would be **SwiftUI**, and the same Rust core is called through UniFFI's Swift bindings.
- Faces work fine (`tract`, or Core ML through ONNX Runtime).
- **Defuse is limited.** Apps can't shrink photos inside Apple Photos (edits keep the original for "Revert"). It only works for photos you import into the app's own library and then delete from Photos (with confirmation, plus 30 days in "Recently Deleted"). iCloud Photos' "Optimize iPhone Storage" already does a cloud version of this, but that needs the internet.
- Free Apple ID builds expire after 7 days; a paid developer account ($99/year) removes that.

---

## 10. Decisions for you
1. **Android or iPhone?** *Default: Android.*
2. **UI:** Kotlin + Compose (recommended), Tauri 2, or all-Rust (Slint/Dioxus)?
3. **Photo access:** "All files access" for simplicity (fine for an app you install yourself), or the stricter MediaStore route from day one?
4. **T2 (AI restore):** build it as a fun experiment, or stop at Dedupe + T0 + T1 + Archive?
