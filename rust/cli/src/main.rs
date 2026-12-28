//! `gallery-cli`: run the gallery's Rust core on a folder of photos on a PC.
//! Much faster for experiments than deploying to the phone every time.

use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use gallery_core::{ClusterParams, Library, MediaItem, MediaKind, NewFace, hash_file, read_exif};
use gallery_faces::{FaceEngine, RgbaImage};
use image::{DynamicImage, ImageDecoder, ImageReader, imageops};
use walkdir::WalkDir;

#[derive(Parser)]
#[command(name = "gallery-cli", version, about = "Local gallery core, from the command line")]
struct Cli {
    /// Library database file.
    #[arg(long, global = true, default_value = "gallery-library.db")]
    db: PathBuf,
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Index a folder: read metadata, hash every file, report duplicates.
    Scan { folder: PathBuf },
    /// Show library totals.
    Stats,
    /// List groups of byte-identical files.
    Dupes {
        /// Show at most this many groups.
        #[arg(long, default_value_t = 20)]
        limit: usize,
    },
    /// Find faces in a folder's photos and group them into people.
    Faces {
        folder: PathBuf,
        /// Folder with the ONNX models (see models/README.md).
        #[arg(long, default_value = "../models")]
        models: PathBuf,
        /// Write aligned face crops and one contact sheet per person here.
        #[arg(long)]
        crops: Option<PathBuf>,
    },
    /// List the people found so far.
    People,
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let mut lib = Library::open(&cli.db)
        .with_context(|| format!("opening library {}", cli.db.display()))?;
    match cli.cmd {
        Cmd::Scan { folder } => scan(&mut lib, &folder)?,
        Cmd::Stats => print_stats(&lib)?,
        Cmd::Dupes { limit } => print_dupes(&lib, limit)?,
        Cmd::Faces { folder, models, crops } => faces(&mut lib, &folder, &models, crops.as_deref())?,
        Cmd::People => print_people(&lib)?,
    }
    Ok(())
}

fn classify(path: &Path) -> Option<(MediaKind, &'static str)> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "jpg" | "jpeg" => (MediaKind::Image, "image/jpeg"),
        "png" => (MediaKind::Image, "image/png"),
        "heic" | "heif" => (MediaKind::Image, "image/heif"),
        "webp" => (MediaKind::Image, "image/webp"),
        "avif" => (MediaKind::Image, "image/avif"),
        "jxl" => (MediaKind::Image, "image/jxl"),
        "gif" => (MediaKind::Image, "image/gif"),
        "dng" => (MediaKind::Image, "image/x-adobe-dng"),
        "mp4" | "m4v" => (MediaKind::Video, "video/mp4"),
        "mov" => (MediaKind::Video, "video/quicktime"),
        "mkv" => (MediaKind::Video, "video/x-matroska"),
        "webm" => (MediaKind::Video, "video/webm"),
        "3gp" => (MediaKind::Video, "video/3gpp"),
        _ => return None,
    })
}

fn describe(path: &Path, kind: MediaKind, mime: &str) -> Result<MediaItem> {
    let meta = std::fs::metadata(path)?;
    let modified_at_ms = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64);
    let exif = if kind == MediaKind::Image {
        File::open(path).ok().and_then(|f| read_exif(&mut BufReader::new(f)))
    } else {
        None
    };
    let abs = std::fs::canonicalize(path)?;
    let abs_str = abs.to_string_lossy().into_owned();
    Ok(MediaItem {
        key: abs_str.clone(),
        uri: abs_str,
        kind,
        mime: Some(mime.to_string()),
        size_bytes: meta.len(),
        width: exif.as_ref().and_then(|e| e.width),
        height: exif.as_ref().and_then(|e| e.height),
        taken_at_ms: exif.as_ref().and_then(|e| e.taken_at_ms),
        modified_at_ms,
        duration_ms: None,
        album: abs.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()),
        favorite: false,
    })
}

fn scan(lib: &mut Library, folder: &Path) -> Result<()> {
    let started = Instant::now();
    index_folder(lib, folder)?;

    let mut hashed = 0usize;
    loop {
        let jobs = lib.pending_hash_jobs(256)?;
        if jobs.is_empty() {
            break;
        }
        for job in jobs {
            match hash_file(Path::new(&job.uri)) {
                Ok((h, _)) => {
                    lib.set_hash(&job.key, &h)?;
                    hashed += 1;
                }
                Err(e) => {
                    eprintln!("cannot read {}: {e}", job.uri);
                    lib.mark_hash_failed(&job.key)?;
                }
            }
        }
    }
    println!("hashed {hashed} files in {:.1?}", started.elapsed());
    print_stats(lib)
}

/// Mirror a folder's photos and videos into the library.
fn index_folder(lib: &mut Library, folder: &Path) -> Result<()> {
    let sync = lib.begin_sync()?;
    let mut batch = Vec::with_capacity(500);
    let mut totals = gallery_core::SyncStats::default();
    let mut skipped = 0usize;
    for entry in WalkDir::new(folder).follow_links(false) {
        let entry = match entry {
            Ok(e) => e,
            Err(e) => {
                eprintln!("skip: {e}");
                skipped += 1;
                continue;
            }
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let Some((kind, mime)) = classify(entry.path()) else { continue };
        match describe(entry.path(), kind, mime) {
            Ok(item) => batch.push(item),
            Err(e) => {
                eprintln!("skip {}: {e}", entry.path().display());
                skipped += 1;
            }
        }
        if batch.len() == 500 {
            totals += lib.apply_batch(sync, &batch)?;
            batch.clear();
        }
    }
    totals += lib.apply_batch(sync, &batch)?;
    // Note: this removes items from *other* folders scanned into the same
    // library before. Use one --db per folder tree.
    let removed = lib.finish_sync(sync)?;
    println!(
        "indexed: {} new, {} changed, {} unchanged, {} removed, {} skipped",
        totals.inserted, totals.changed, totals.unchanged, removed, skipped
    );
    Ok(())
}

/// Decode a photo upright and shrink it by powers of two to roughly
/// 1000-2000 px, like the phone does.
fn load_rgba(path: &Path) -> Result<image::RgbaImage> {
    let mut decoder = ImageReader::open(path)?.with_guessed_format()?.into_decoder()?;
    let orientation = decoder.orientation()?;
    let mut img = DynamicImage::from_decoder(decoder)?;
    img.apply_orientation(orientation);
    let mut img = img.to_rgba8();
    while img.width().max(img.height()) / 2 >= 960 {
        img = imageops::resize(&img, img.width() / 2, img.height() / 2, imageops::FilterType::Triangle);
    }
    Ok(img)
}

fn faces(lib: &mut Library, folder: &Path, models: &Path, crops: Option<&Path>) -> Result<()> {
    index_folder(lib, folder)?;
    let t = Instant::now();
    let engine = FaceEngine::load(
        &models.join("face_detection_yunet_2026may.onnx"),
        &models.join("face_recognition_sface_2021dec.onnx"),
    )
    .with_context(|| format!("loading face models from {} (see models/README.md)", models.display()))?;
    println!("face models loaded in {:.1?}", t.elapsed());
    if let Some(dir) = crops {
        std::fs::create_dir_all(dir)?;
    }

    let model = gallery_faces::MODEL_ID;
    let started = Instant::now();
    let (mut photos, mut found) = (0usize, 0usize);
    loop {
        let jobs = lib.pending_face_jobs(model, 64)?;
        if jobs.is_empty() {
            break;
        }
        for job in jobs {
            let img = match load_rgba(Path::new(&job.uri)) {
                Ok(img) => img,
                Err(e) => {
                    eprintln!("cannot decode {}: {e}", job.uri);
                    lib.mark_faces_failed(&job.key)?;
                    continue;
                }
            };
            let rgba = RgbaImage::new(img.width(), img.height(), img.as_raw())?;
            let faces = engine.analyze(&rgba)?;
            let (w, h) = (img.width() as f32, img.height() as f32);
            let stored: Vec<NewFace> = faces
                .iter()
                .map(|f| {
                    let b = f.detection.bbox;
                    let (x0, y0) = ((b.x / w).clamp(0.0, 1.0), (b.y / h).clamp(0.0, 1.0));
                    let (x1, y1) = (((b.x + b.w) / w).clamp(0.0, 1.0), ((b.y + b.h) / h).clamp(0.0, 1.0));
                    NewFace {
                        x: x0,
                        y: y0,
                        w: x1 - x0,
                        h: y1 - y0,
                        landmarks: f.detection.landmarks.map(|[lx, ly]| [lx / w, ly / h]),
                        score: f.detection.score,
                        quality: f.quality,
                        embedding: f.embedding.clone(),
                    }
                })
                .collect();
            let ids = lib.store_faces(&job.key, model, &stored)?;
            if let Some(dir) = crops {
                for (id, f) in ids.iter().zip(&faces) {
                    if let Some(px) = FaceEngine::aligned_rgb(&rgba, &f.detection) {
                        image::RgbImage::from_raw(112, 112, px)
                            .context("crop")?
                            .save(dir.join(format!("face_{id}.png")))?;
                    }
                }
            }
            photos += 1;
            found += faces.len();
            if photos % 50 == 0 {
                println!("  {photos} photos, {found} faces...");
            }
        }
    }
    let elapsed = started.elapsed();
    println!(
        "scanned {photos} photos in {:.1?} ({:.0} ms per photo), found {found} faces",
        elapsed,
        if photos > 0 { elapsed.as_secs_f64() * 1000.0 / photos as f64 } else { 0.0 }
    );

    let t = Instant::now();
    let st = lib.cluster_faces(model, &ClusterParams::default())?;
    println!(
        "grouped in {:.1?}: {} joined existing people, {} new people ({} faces), {} faces without a person",
        t.elapsed(),
        st.attached,
        st.new_people,
        st.new_people_faces,
        st.unassigned
    );
    print_people(lib)?;

    if let Some(dir) = crops {
        for person in lib.people(true)? {
            let faces = lib.person_faces(person.id)?;
            let n = faces.len().min(32);
            let cols = n.min(8) as u32;
            let rows = n.div_ceil(8) as u32;
            let mut sheet = image::RgbImage::new(cols * 114, rows * 114);
            for (i, f) in faces.iter().take(n).enumerate() {
                if let Ok(tile) = image::open(dir.join(format!("face_{}.png", f.face_id))) {
                    let (x, y) = ((i as u32 % 8) * 114, (i as u32 / 8) * 114);
                    imageops::overlay(&mut sheet, &tile.to_rgb8(), x as i64, y as i64);
                }
            }
            sheet.save(dir.join(format!("person_{}.png", person.id)))?;
        }
        println!("face crops and one sheet per person written to {}", dir.display());
    }
    Ok(())
}

fn print_people(lib: &Library) -> Result<()> {
    let stats = lib.face_stats(gallery_faces::MODEL_ID)?;
    println!(
        "\n{} people, {} faces in {} of {} photos ({} could not be read), {} faces without a person",
        stats.people, stats.faces, stats.photos_scanned, stats.photos, stats.photos_failed, stats.unassigned_faces
    );
    for p in lib.people(true)? {
        let keys = lib.person_asset_keys(p.id)?;
        let names: Vec<&str> = keys.iter().take(6).map(|k| k.rsplit('/').next().unwrap_or(k)).collect();
        println!(
            "  person {:>3}  {:<14} {:>4} photos{}  {}{}",
            p.id,
            p.name.as_deref().unwrap_or("(no name)"),
            p.photo_count,
            if p.hidden { " (hidden)" } else { "" },
            names.join(", "),
            if keys.len() > 6 { ", ..." } else { "" }
        );
    }
    let maybe_same = lib.merge_suggestions(gallery_faces::MODEL_ID, 10)?;
    if !maybe_same.is_empty() {
        println!("possibly the same person (the app asks \"Same person?\"):");
        for m in maybe_same {
            println!("  person {} and person {}  (similarity {:.2})", m.a.id, m.b.id, m.score);
        }
    }
    Ok(())
}

fn print_stats(lib: &Library) -> Result<()> {
    let s = lib.stats()?;
    println!(
        "library: {} items ({} photos, {} videos), {}",
        s.total, s.images, s.videos, human(s.total_bytes)
    );
    println!("hashed: {} (unreadable: {})", s.hashed, s.hash_failed);
    println!(
        "duplicates: {} groups, {} could be freed by keeping one copy of each",
        s.duplicate_groups,
        human(s.duplicate_wasted_bytes)
    );
    Ok(())
}

fn print_dupes(lib: &Library, limit: usize) -> Result<()> {
    let groups = lib.duplicate_groups()?;
    if groups.is_empty() {
        println!("no duplicates found (run `scan` first)");
    }
    for g in groups.iter().take(limit) {
        println!(
            "\n{} x{}  ({} each, {} wasted)",
            &g.hash.to_hex()[..12],
            g.members.len(),
            human(g.size_bytes),
            human(g.wasted_bytes())
        );
        for (i, m) in g.members.iter().enumerate() {
            println!("  {} {}", if i == 0 { "keep" } else { "dup " }, m.uri);
        }
    }
    if groups.len() > limit {
        println!("\n... and {} more groups (use --limit)", groups.len() - limit);
    }
    Ok(())
}

fn human(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut v = bytes as f64;
    let mut u = 0;
    while v >= 1024.0 && u < UNITS.len() - 1 {
        v /= 1024.0;
        u += 1;
    }
    if u == 0 { format!("{bytes} B") } else { format!("{v:.1} {}", UNITS[u]) }
}
