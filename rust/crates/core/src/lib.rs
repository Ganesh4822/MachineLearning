//! Core logic for the local gallery: library database, content hashing,
//! EXIF reading, duplicate detection, and grouping faces into people.
//!
//! This crate has no Android-specific code. It is used by the `gallery-ffi`
//! crate (the bridge to Kotlin) and by `gallery-cli` (for testing on a PC).

mod db;
mod error;
mod exif_meta;
mod hash;
mod model;
mod people;
mod time;

pub use db::Library;
pub use error::{Error, Result};
pub use exif_meta::{ExifInfo, read_exif};
pub use hash::{ContentHash, hash_file, hash_reader};
pub use people::{
    AssetFace, ClusterParams, ClusterStats, FACE_SUGGESTION_MIN, FaceJob, FaceRef, FaceStats,
    MERGE_SUGGESTION_MIN, MergeSuggestion, NewFace, PersonMatch, PersonSummary,
};
pub use model::{
    DuplicateGroup, DuplicateMember, HashJob, LibraryStats, MediaItem, MediaKind, SyncStats,
};
