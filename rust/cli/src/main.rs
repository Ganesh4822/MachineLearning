//! `gallery-cli`: run the gallery's Rust core on a folder of photos on a PC.
//! Much faster for experiments than deploying to the phone every time.

use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use gallery_core::{Library, MediaItem, MediaKind, hash_file, read_exif};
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
}

fn main() -> Result<()> {
    let cli = Cli::parse();
    let mut lib = Library::open(&cli.db)
        .with_context(|| format!("opening library {}", cli.db.display()))?;
    match cli.cmd {
        Cmd::Scan { folder } => scan(&mut lib, &folder)?,
        Cmd::Stats => print_stats(&lib)?,
        Cmd::Dupes { limit } => print_dupes(&lib, limit)?,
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
