//! Core logic for the local gallery: library database, content hashing,
//! EXIF reading and duplicate detection.
//!
//! This crate has no Android-specific code. It is used by the `gallery-ffi`
//! crate (the bridge to Kotlin) and by `gallery-cli` (for testing on a PC).

mod db;
mod error;
mod exif_meta;
mod hash;
mod model;
mod time;

pub use db::Library;
pub use error::{Error, Result};
pub use exif_meta::{ExifInfo, read_exif};
pub use hash::{ContentHash, hash_file, hash_reader};
pub use model::{
    DuplicateGroup, DuplicateMember, HashJob, LibraryStats, MediaItem, MediaKind, SyncStats,
};
