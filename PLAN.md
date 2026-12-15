# Local Gallery: project plan

A desktop photo and video gallery written in Rust. It works like a normal gallery app (timeline, albums, viewer, people) with three requirements:

1. **Fully offline.** It makes no network calls at runtime, ever.
2. **On-device face recognition** using bundled local models.
3. **"Defuse"**: shrink the storage used by photos and videos, then bring back full quality when the user needs it.

---

## 0. Read this first: what "Defuse" can and cannot do

This section comes first because it drives the design.

**Once a file has been compressed lossily, no software can rebuild the exact original.** The discarded information is gone. Whatever produces the "original quality" version afterwards, whether a super-resolution model or a diffusion model, *invents* plausible detail. The result can look sharp, but it is **not the photo you took**. Skin texture, small text, a child's face, or the pattern on a shirt can come back subtly different. In a personal photo library that is a real problem, not just a theoretical one.

So "reduce storage" and "get the actual original back" pull against each other. The plan handles this with **tiers**, and the UI always tells the user which tier a file is in:

| Tier | What it does | Typical saving* | What "restore" gives back |
|---|---|---|---|
| **Dedupe** | Removes exact duplicates and suggests deleting near-duplicates such as burst shots | Varies; often the biggest real win | n/a (nothing is lost) |
| **T0: Lossless** | JPEG → JPEG XL lossless transcode; PNG/TIFF/BMP → lossless JXL | JPEG ≈ 20%; PNG often 20–50%; HEIC/video ≈ 0% | **The bit-identical original file**, checked by hash |
| **T1: Visually lossless** | Re-encode at high quality: images → JXL/AVIF, video → AV1 (or HEVC) | Images ~40–60%; H.264 video ~30–50%; HEIC/HEVC sources ~10–25% | Not the original. The T1 file *is* the photo from now on (one more generation of loss) |
| **T2: AI-restore** | Downscale + strong compression; **face regions kept at T1 quality**; restored on demand with a super-resolution model | ~85–95% | An **AI-generated approximation**, labelled "AI-restored" everywhere |
| **Archive** | Move the original to an external drive or NAS and keep a T1/T2 copy locally | ~100% of the local space | The real original, whenever that drive is connected |

\* These are ballpark figures from the codecs' published behaviour. Phase 0 measures them on real libraries, and the UI shows the *measured* saving before the user commits.

Implications:
- Only **T0** and **Archive** honour "give me the actual photo back".
- Phones that shoot **HEIC/HEVC** (iPhones by default) get almost nothing from T0, so their users have to pick T1, T2 or Archive.
- Diffusion-based "generative compression" exists in research papers. It is slow (GPU, seconds to minutes per image), it is non-deterministic, and it is still an approximation. The restore step goes behind a `Restorer` trait so a diffusion backend can be added later, but the plan does not depend on one.
- Video T2 (frame-by-frame super-resolution) is very slow: a 1-minute 1080p30 clip is 1,800 frames, which means minutes on a good GPU and hours on a CPU. It also tends to flicker. Video therefore stops at T1 by default, and T2 is opt-in.

---

## 1. Goals and non-goals

**Goals (v1)**
- Import or index local folders: JPEG, PNG, HEIC/HEIF, WebP, AVIF, JXL, common RAW (preview first), MP4/MOV/MKV.
- Timeline grid that scrolls smoothly at 100k+ items, a full-screen viewer with zoom and swipe, and video playback.
- Albums, favourites, hidden items, trash with a retention period, and multi-select actions.
- People: automatic face detection, clustering, naming, merge and split, and filtering by person.
- Defuse tiers (above), a storage dashboard, a restore/export flow and safety guarantees.
- Windows, macOS and Linux.

**Non-goals (v1)**
- Cloud sync, accounts or sharing links (any of these would break "no internet").
- Online maps (an optional offline place name from a bundled dataset comes later).
- Mobile apps. Tauri 2 can target Android/iOS later, but bundling ML runtimes and codecs on mobile is a separate project.
- A photo editor beyond rotate and crop.

---

## 2. Architecture

```
┌───────────────────────────── Tauri 2 shell (Rust) ─────────────────────────────┐
│  UI (webview, bundled locally)  ⇄  commands / events  ⇄  App service layer     │
│  gallery://thumb/…  gallery://preview/…  (custom protocol, no HTTP server)     │
└───────────────────────────────────────┬────────────────────────────────────────┘
                                        │
     ┌──────────────┬───────────────────┼───────────────────┬───────────────────┐
     ▼              ▼                   ▼                   ▼                   ▼
  index          media               faces               defuse             core
  scan/watch     decode/encode       detect → align      dedupe, T0/T1/T2   SQLite (WAL)
  hash (BLAKE3)  EXIF/XMP/ICC        → embed → cluster   verify, restore    migrations
  job queue      thumbnails          person assignment   archive, trash     settings
                 ffmpeg (video)            │                   │
                                           ▼                   ▼
                                    ml-runtime (ONNX Runtime via `ort`)
                                    CPU by default; CUDA / DirectML / CoreML optional
                                    models/ bundled + SHA-256 checked at load
```

Design principles:
- **Engine first, UI second.** All logic lives in library crates with a `gallery-cli` front end, so indexing, faces and defuse can be tested and benchmarked headless before any UI exists.
- **Everything heavy runs as resumable jobs** (`jobs` table + worker pool). The app stays responsive and survives crashes and restarts mid-job.
- **The UI never decodes originals.** The backend serves thumbnails and display-size previews through a custom protocol, so the webview's codec support doesn't matter (Chromium-based webviews can't display JXL/HEIC natively, for example).

---

## 3. Tech stack

| Concern | Choice | Notes |
|---|---|---|
| App shell | **Tauri 2** | Rust backend, system webview, small binaries, bundles all assets locally |
| Frontend | **Svelte + TypeScript** (recommended) | Fastest route to a polished "normal gallery" look with a virtualized grid. All-Rust alternatives: **Leptos** inside Tauri, or **Slint**/**iced** (no webview). See decisions. |
| DB | SQLite via `rusqlite` (WAL mode) | Optional SQLCipher encryption, since face embeddings are biometric data |
| Hashing | `blake3` | Content identity, dedupe, restore verification |
| Scan / watch | `walkdir`, `notify` | |
| Image decode | `image`, `zune-jpeg`, `libheif-rs` (HEIC), `jpegxl-rs` (libjxl), `rawler`/`rawloader` (RAW previews) | |
| Resize | `fast_image_resize` | SIMD thumbnails |
| Metadata | `nom-exif` / `kamadak-exif` (read), `img-parts` (copy EXIF/XMP/ICC blobs) | Defuse must preserve dates, GPS, orientation and colour profile |
| Perceptual hash | `image_hasher` | Near-duplicate and burst detection |
| Video | **FFmpeg** (bundled binary called as a sidecar, or `ffmpeg-next`) with SVT-AV1 | Probing, poster frames, keyframes for faces, T1 transcode |
| ML runtime | **`ort`** (ONNX Runtime bindings) | Still on 2.0 release candidates (rc.13 at time of writing); pin the exact version. `tract` (pure Rust) is a fallback for small models. |
| Linear algebra | `ndarray`, `nalgebra` | Face alignment (similarity transform), embedding maths |
| Clustering | `hdbscan` crate, or custom DBSCAN / graph clustering | |
| Vector search | Brute-force SIMD cosine at first (100k × 512 floats takes milliseconds); `usearch` / `hnsw_rs` if needed | |
| Quality metrics | SSIMULACRA2 (`ssimulacra2` crate) | Gates T1/T2 output quality |
| Super-resolution (T2) | Real-ESRGAN (BSD-3) or SwinIR (Apache-2.0) exported to ONNX | Check each weight file's licence |

---

## 4. Feature design

### 4.1 Gallery core
- **Library modes**
  - *Managed library*: the app owns a folder and imports copies or moves into it. Required for defuse.
  - *Watched folders*: the app indexes existing folders read-only. Defuse is allowed there only per folder, with explicit consent.
- **Import pipeline (job chain):** discover → hash → metadata → thumbnail (256 px) and preview (≈1600 px) → video poster → face job → (optional) defuse suggestions.
- **Timeline:** grouped by day and month from `taken_at` (EXIF, falling back to file time), with a scrubber for fast jumps. The grid is virtualized and its tiles come from the `gallery://thumb/<id>` protocol with HTTP-style caching headers.
- **Viewer:** zoom and pan, keyboard and swipe navigation, an info panel (EXIF, camera, place), rotate, favourite, add to album, delete to trash.
- **Video:** plays in the webview where the OS codec supports it. Otherwise the backend makes a cached H.264/VP9 proxy with FFmpeg. Phase 0 must check the per-OS codec matrix (AV1 and HEVC support differs across WebView2, WKWebView and WebKitGTK).
- **Search (v1):** by date range, person, album, media type and camera. Offline place names from a bundled GeoNames cities file (CC-BY) come later.

### 4.2 Face recognition (all on device)

**Pipeline**
1. Decode the preview with EXIF orientation applied, then resize to the detector input.
2. **Detect** faces, giving a box, 5 landmarks and a score. Drop tiny faces (< ~40 px) and low scores.
3. Score quality (blur, pose, size) so the clustering and person-cover choice prefer good faces.
4. **Align** each face to 112×112 with a 5-point similarity transform onto the standard template.
5. **Embed** to a 512-d vector (or 128-d, depending on the model) and L2-normalize.
6. **Cluster**:
   - First run: HDBSCAN/DBSCAN on cosine distance across all faces.
   - Ongoing: nearest-neighbour assignment of new faces to existing people above a threshold. The rest go to an "unassigned" pool that is re-clustered periodically.
   - User feedback becomes constraints: *merge* (must-link), *"not this person"* (cannot-link), rename, hide. Re-clustering never overrides a user's decision.
7. **Videos:** sample about 1 frame/s plus scene changes, track faces across neighbouring frames, and keep the best face per track.

**Model choice (pluggable via `FaceDetector` / `FaceEmbedder` traits and a `models/manifest.toml`)**

| Option | Detector + embedder | Accuracy | Licence |
|---|---|---|---|
| **A (default)** | **YuNet + SFace** (OpenCV Zoo) | Good | Reported as Apache-2.0. **Confirm the LICENSE file in each model folder** before shipping. |
| B | InsightFace **SCRFD + ArcFace** (`buffalo_l`) | Better; widely used by self-hosted galleries | **Non-commercial research only** unless you get a licence from InsightFace |

- Ship A so the app can be distributed freely. B can be a "bring your own model" option for personal use.
- Embeddings from different models are **not comparable**. Store `model_id` with every embedding and re-index when the model changes.
- **Tuning:** thresholds depend on the model. Build a small labelled evaluation set from your own photos (a few hundred faces, a few dozen people) and measure pairwise precision and recall of clustering before choosing defaults. Accuracy drops on children (faces change with age), profile views, low light and heavy occlusion. Expect to merge some clusters by hand; that is normal for every gallery app.
- Execution providers: CPU by default; CUDA / DirectML / CoreML when available. Measure throughput in Phase 0 rather than assuming it.

### 4.3 Defuse

**Policies (user-configurable):** "Defuse items older than N months that aren't favourites and are larger than X MB", a manual "Defuse selected", or "Free up N GB" (the app proposes a set and shows the measured saving per tier before running).

**Pipeline per asset (crash-safe)**
1. Hash the original (BLAKE3) and record size, MIME type and metadata blobs.
2. Encode to the target tier into a temporary file.
3. **Verify before touching the original:**
   - T0: decode/reconstruct and compare **byte-for-byte** (hash) with the original.
   - T1/T2: decode and check SSIMULACRA2 against a threshold, and check that metadata (date, GPS, orientation, ICC) survived.
4. `fsync`, atomic rename, and write a sidecar manifest (`<file>.defuse.json`: tier, original hash and size, codec and parameters) so **the library can be rebuilt even if the DB is lost**.
5. Commit the DB transaction.
6. Move the original to the **app trash with a retention period** (default 30 days), and delete it only after that. The user can "undo defuse" during that window.

**T2 specifics (images)**
- Use the face boxes already found in §4.2: store the **face regions as separate T1-quality patches**, and the rest of the frame downscaled and strongly compressed.
- On restore: upscale with super-resolution, paste the real face patches back, blend the seams. **Faces are never hallucinated.**
- Restored files get an XMP tag (`AIRestored=true`) and a visible badge in the UI.

**Viewing defused items:** browsing uses the defused file directly (the backend decodes it). Restore runs only on export, share or edit, and writes to an export folder. The library copy is not inflated again unless the user asks for that.

**Storage dashboard:** library size by type and tier, possible savings per tier (measured on a sample), and what's in the trash and when it expires.

---

## 5. Offline guarantee (enforced, not just promised)

- **No HTTP client in the dependency tree.** `cargo deny` bans `reqwest`, `hyper` client, `ureq`, `curl`, etc. Any transitive hit needs an explicit, reviewed exception.
- **Tauri:** no updater plugin, no http plugin. The CSP allows only `'self'` and the custom `gallery:` protocol; no remote origins, no remote fonts or CDNs.
- **Models are bundled** in the installer (`models/` + manifest with SHA-256 and licence). Nothing is downloaded at runtime; a user can also import a model file from disk.
- **Build vs runtime:** `ort`'s default build downloads ONNX Runtime binaries *at build time*. For fully offline or reproducible builds, vendor the library (`ORT_LIB_LOCATION` / `load-dynamic`). Bundle FFmpeg the same way.
- **CI test:** run the end-to-end suite inside a network-less sandbox (`unshare -n` on Linux) and fail on any socket attempt.

---

## 6. Data model (SQLite)

```
assets        id, content_hash, path, kind(photo|video|live), mime, width, height,
              duration_ms, taken_at, tz_offset, lat, lon, camera, file_size,
              favorite, hidden, trashed_at, imported_at
renditions    asset_id, kind(thumb|preview|poster|video_proxy), path, w, h
defuse        asset_id, tier, original_hash, original_size, original_mime,
              stored_path, stored_size, codec, params_json, quality_score,
              verified_at, archive_location NULL
faces         id, asset_id, frame_ts_ms NULL, bbox, landmarks, det_score, quality,
              model_id, embedding BLOB, person_id NULL, assigned_by(auto|user)
persons       id, name, cover_face_id, hidden, created_at
face_constraints  face_id, person_id, kind(must|cannot)
albums        id, name, cover_asset_id, created_at
album_assets  album_id, asset_id, position
jobs          id, kind, asset_id, state(queued|running|done|failed), attempts,
              error, updated_at
```

---

## 7. Repository layout

```
Cargo.toml                 # workspace
crates/
  core/                    # types, DB, migrations, settings
  media/                   # decode/encode, metadata, thumbnails, ffmpeg wrapper
  index/                   # scan, watch, hash, dedupe, job queue
  ml-runtime/              # ort sessions, EP selection, model manifest + checksums
  faces/                   # detect, align, embed, cluster, assignment
  defuse/                  # tiers, verify, restore, archive, trash
  cli/                     # gallery-cli: index | faces | defuse | restore | bench
app/                       # Tauri 2 shell: commands, events, gallery:// protocol
ui/                        # Svelte + TS: grid, viewer, people, albums, storage
models/                    # ONNX files + manifest.toml (sha256, licence, source)
testdata/                  # small public-domain corpus (formats, orientations, broken files)
```

---

## 8. Roadmap

Rough full-time estimates for one experienced developer. Treat them as order-of-magnitude.

| Phase | Scope | Exit criteria |
|---|---|---|
| **P0 Spikes** (1–2 wk) | (a) `ort` + YuNet/SFace in Rust on ~500 photos; (b) JPEG→JXL lossless round-trip on 1,000 real photos; (c) Tauri virtualized grid with 50k thumbnails; (d) per-OS video codec matrix in the webview; (e) packaging FFmpeg + ONNX Runtime + libheif + libjxl | (a) faces/s measured; (b) 100% byte-identical round-trips and measured saving; (c) smooth scrolling; (d) table of what plays where; (e) a working installer on all 3 OSes |
| **P1 Engine + CLI** (3–4 wk) | core, media, index, job queue, thumbnails, metadata, dedupe | `gallery-cli index ~/Pictures` on 50k files is resumable after `kill -9` |
| **P2 Gallery UI** (3–4 wk) | timeline, viewer, video, albums, favourites, trash, multi-select, basic search | Daily-driver usable for browsing |
| **P3 Faces** (3–4 wk) | detection → embedding → clustering, People page, name/merge/split/"not this person", video faces | Clustering precision/recall on the evaluation set meets the agreed target |
| **P4 Defuse T0 + Archive + T1** (3–4 wk) | policies, dashboard, verify, restore/export, trash retention, sidecars | Crash-injection tests show **zero data loss**; T0 restores are byte-identical |
| **P5 Defuse T2** (3–5 wk) | face-preserving T2 for images, SR restore, quality gates, AI-restored labelling; opt-in video T2 | Restored faces come from the real patches; labels present in the UI and XMP |
| **P6 Hardening** (2–3 wk) | offline CI sandbox, 100k-item performance, SQLCipher option, installers with bundled models | Signed installers; the offline test suite passes |

**Total: roughly 4.5–7 months full-time.** P0 matters most: it turns the assumptions in this document into measurements.

---

## 9. Testing strategy

- **Golden corpus:** every supported format, every EXIF orientation, HEIC with depth maps, Live Photos, RAW, corrupted and truncated files, huge panoramas, 4K/HDR video.
- **Round-trip property tests:** for every T0-eligible file, `restore(defuse(x)) == x` byte-for-byte.
- **Crash injection:** kill the process at every step of the defuse pipeline; after restart, every asset must be either untouched or fully defused with its original in the trash.
- **Fuzzing** (`cargo fuzz`) on metadata parsers and decoders fed untrusted files.
- **Face evaluation:** a fixed labelled set; track clustering metrics in CI so model or threshold changes can't silently regress.

---

## 10. Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Losing a user's original photos | Critical: the one unforgivable bug | Verify before delete, trash retention, sidecars, crash-injection tests, never modify originals in place |
| Users treat T2 output as their real photo | High | Explicit tier choice with plain-language warning, "AI-restored" badge and XMP tag, faces kept real |
| Face model licensing | High if distributed | Ship permissively licensed models (verify the LICENSE files); BYO model for non-commercial ones |
| Face data is biometric | Medium–High (privacy law in some jurisdictions) | Local only, optional DB encryption, one-click "delete all face data", face features opt-in at first run |
| Webview video codec gaps | Medium | P0 codec matrix; FFmpeg proxy fallback |
| Native dependency packaging (FFmpeg, ONNX Runtime, libheif, libjxl) on 3 OSes | Medium | Done in P0, not left for the end |
| HEVC/HEIC patent and licence questions when distributing | Medium | Use OS decoders where possible; get legal review before commercial distribution |
| `ort` 2.0 still in release candidates | Low–Medium | Pin the exact version; small adapter layer |

---

## 11. Decisions needed from you

1. **Platforms:** desktop only (Windows/macOS/Linux) for v1? *Default: yes.* Mobile would be a later project.
2. **Personal use or distribution/commercial?** This decides the face model (A vs B) and the codec and licence work.
3. **Library mode:** managed library, watched folders, or both? Defuse needs write access.
4. **Frontend:** Svelte + TypeScript (faster, more polished) or all-Rust (Leptos / Slint)?
5. **T2 at all?** Are you comfortable with AI-approximated restoration, as long as it is clearly labelled? Or should v1 ship only Dedupe + T0 + T1 + Archive?
6. **Hardware:** will target machines usually have a GPU? This changes T2 and video speed a lot.
