//! The bridge between the Android app (Kotlin) and the Rust core.
//!
//! UniFFI generates the Kotlin side from the `#[uniffi::export]` items here.
//! Keep this layer thin: convert types, take locks, and call `gallery-core`.

use std::sync::{Arc, Mutex, MutexGuard};

use gallery_core as core;

uniffi::setup_scaffolding!();

/// Errors reach Kotlin as `GalleryException.Database` / `.Io`, with the
/// Display text below as the exception message ("flat" error).
#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum GalleryError {
    #[error("database: {message}")]
    Database { message: String },
    #[error("file: {message}")]
    Io { message: String },
}

impl From<core::Error> for GalleryError {
    fn from(e: core::Error) -> Self {
        match e {
            core::Error::Io(io) => GalleryError::Io { message: io.to_string() },
            other => GalleryError::Database { message: other.to_string() },
        }
    }
}

type Result<T> = std::result::Result<T, GalleryError>;

#[derive(Debug, Clone, Copy, uniffi::Enum)]
pub enum MediaKind {
    Image,
    Video,
}

/// One photo or video from the phone's media store.
#[derive(Debug, Clone, uniffi::Record)]
pub struct MediaItem {
    pub key: String,
    pub uri: String,
    pub kind: MediaKind,
    pub mime: Option<String>,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub taken_at_ms: Option<i64>,
    pub modified_at_ms: i64,
    pub duration_ms: Option<u64>,
    pub album: Option<String>,
    pub favorite: bool,
}

impl From<MediaItem> for core::MediaItem {
    fn from(m: MediaItem) -> Self {
        core::MediaItem {
            key: m.key,
            uri: m.uri,
            kind: match m.kind {
                MediaKind::Image => core::MediaKind::Image,
                MediaKind::Video => core::MediaKind::Video,
            },
            mime: m.mime,
            size_bytes: m.size_bytes,
            width: m.width,
            height: m.height,
            taken_at_ms: m.taken_at_ms,
            modified_at_ms: m.modified_at_ms,
            duration_ms: m.duration_ms,
            album: m.album,
            favorite: m.favorite,
        }
    }
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct SyncStats {
    pub inserted: u64,
    pub changed: u64,
    pub unchanged: u64,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct LibraryStats {
    pub total: u64,
    pub images: u64,
    pub videos: u64,
    pub total_bytes: u64,
    pub hashed: u64,
    pub hash_failed: u64,
    pub duplicate_groups: u64,
    pub duplicate_wasted_bytes: u64,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct HashJob {
    pub key: String,
    pub uri: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct DuplicateMember {
    pub key: String,
    pub uri: String,
    pub album: Option<String>,
    pub taken_at_ms: Option<i64>,
    pub modified_at_ms: i64,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct DuplicateGroup {
    pub hash_hex: String,
    pub size_bytes: u64,
    pub wasted_bytes: u64,
    /// Oldest first: the first one is the suggested copy to keep.
    pub members: Vec<DuplicateMember>,
}

/// Version of the Rust core, shown in the app so you can see Rust is running.
#[uniffi::export]
pub fn core_version() -> String {
    format!("gallery-core {}", env!("CARGO_PKG_VERSION"))
}

/// Handle to the gallery library database. Safe to share between threads.
#[derive(uniffi::Object)]
pub struct GalleryCore {
    lib: Mutex<core::Library>,
}

impl GalleryCore {
    fn lib(&self) -> MutexGuard<'_, core::Library> {
        // A panic while holding the lock leaves the DB itself consistent
        // (SQLite transactions roll back), so keep going.
        self.lib.lock().unwrap_or_else(|p| p.into_inner())
    }
}

#[uniffi::export]
impl GalleryCore {
    /// Open (or create) the library database at `db_path`.
    #[uniffi::constructor]
    pub fn open(db_path: String) -> Result<Arc<Self>> {
        Ok(Arc::new(GalleryCore { lib: Mutex::new(core::Library::open(db_path)?) }))
    }

    pub fn begin_sync(&self) -> Result<i64> {
        Ok(self.lib().begin_sync()?)
    }

    pub fn apply_batch(&self, sync_id: i64, items: Vec<MediaItem>) -> Result<SyncStats> {
        let items: Vec<core::MediaItem> = items.into_iter().map(Into::into).collect();
        let s = self.lib().apply_batch(sync_id, &items)?;
        Ok(SyncStats { inserted: s.inserted, changed: s.changed, unchanged: s.unchanged })
    }

    /// Returns how many items were removed. Call only after a sync that
    /// completed successfully.
    pub fn finish_sync(&self, sync_id: i64) -> Result<u64> {
        Ok(self.lib().finish_sync(sync_id)?)
    }

    pub fn stats(&self) -> Result<LibraryStats> {
        let s = self.lib().stats()?;
        Ok(LibraryStats {
            total: s.total,
            images: s.images,
            videos: s.videos,
            total_bytes: s.total_bytes,
            hashed: s.hashed,
            hash_failed: s.hash_failed,
            duplicate_groups: s.duplicate_groups,
            duplicate_wasted_bytes: s.duplicate_wasted_bytes,
        })
    }

    pub fn pending_hash_jobs(&self, limit: u32) -> Result<Vec<HashJob>> {
        Ok(self
            .lib()
            .pending_hash_jobs(limit)?
            .into_iter()
            .map(|j| HashJob { key: j.key, uri: j.uri })
            .collect())
    }

    /// Hash the file behind `fd` and store the result for `key`.
    ///
    /// Takes ownership of `fd` and closes it (on Android pass
    /// `ParcelFileDescriptor.detachFd()`). Reading happens without holding
    /// the database lock, so other calls are not blocked meanwhile. If the
    /// file cannot be read, the item is marked as failed (and not retried
    /// until it changes) and the error is returned.
    pub fn hash_fd(&self, key: String, fd: i32) -> Result<String> {
        match hash_owned_fd(fd) {
            Ok(hash) => {
                self.lib().set_hash(&key, &hash)?;
                Ok(hash.to_hex())
            }
            Err(e) => {
                self.lib().mark_hash_failed(&key)?;
                Err(GalleryError::Io { message: e.to_string() })
            }
        }
    }

    /// Mark an item whose file could not be opened at all.
    pub fn mark_hash_failed(&self, key: String) -> Result<()> {
        Ok(self.lib().mark_hash_failed(&key)?)
    }

    pub fn duplicate_groups(&self) -> Result<Vec<DuplicateGroup>> {
        Ok(self
            .lib()
            .duplicate_groups()?
            .into_iter()
            .map(|g| DuplicateGroup {
                hash_hex: g.hash.to_hex(),
                size_bytes: g.size_bytes,
                wasted_bytes: g.wasted_bytes(),
                members: g
                    .members
                    .into_iter()
                    .map(|m| DuplicateMember {
                        key: m.key,
                        uri: m.uri,
                        album: m.album,
                        taken_at_ms: m.taken_at_ms,
                        modified_at_ms: m.modified_at_ms,
                    })
                    .collect(),
            })
            .collect())
    }
}

#[cfg(unix)]
fn hash_owned_fd(fd: i32) -> std::io::Result<core::ContentHash> {
    use std::os::fd::{FromRawFd, OwnedFd};
    if fd < 0 {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "invalid file descriptor"));
    }
    // SAFETY: the caller hands over ownership of an open descriptor
    // (detachFd on Android); OwnedFd closes it when dropped.
    let owned = unsafe { OwnedFd::from_raw_fd(fd) };
    Ok(core::hash_reader(std::fs::File::from(owned))?.0)
}

#[cfg(not(unix))]
fn hash_owned_fd(_fd: i32) -> std::io::Result<core::ContentHash> {
    Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "file descriptors are only supported on Unix/Android"))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::fd::IntoRawFd;

    fn item(key: &str, uri: &str, size: u64) -> MediaItem {
        MediaItem {
            key: key.into(),
            uri: uri.into(),
            kind: MediaKind::Image,
            mime: Some("image/jpeg".into()),
            size_bytes: size,
            width: None,
            height: None,
            taken_at_ms: None,
            modified_at_ms: 1,
            duration_ms: None,
            album: None,
            favorite: false,
        }
    }

    #[test]
    fn end_to_end_sync_hash_and_find_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.jpg");
        let b = dir.path().join("b.jpg");
        std::fs::write(&a, b"identical bytes").unwrap();
        std::fs::write(&b, b"identical bytes").unwrap();

        let core = GalleryCore::open(dir.path().join("lib.db").display().to_string()).unwrap();
        let sync = core.begin_sync().unwrap();
        core.apply_batch(
            sync,
            vec![item("1", &a.display().to_string(), 15), item("2", &b.display().to_string(), 15)],
        )
        .unwrap();
        assert_eq!(core.finish_sync(sync).unwrap(), 0);

        for job in core.pending_hash_jobs(10).unwrap() {
            let fd = std::fs::File::open(&job.uri).unwrap().into_raw_fd();
            core.hash_fd(job.key, fd).unwrap();
        }
        let groups = core.duplicate_groups().unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].members.len(), 2);
        assert_eq!(groups[0].wasted_bytes, 15);
        assert_eq!(core.stats().unwrap().duplicate_wasted_bytes, 15);
    }

    #[test]
    fn bad_fd_marks_item_failed() {
        let dir = tempfile::tempdir().unwrap();
        let core = GalleryCore::open(dir.path().join("lib.db").display().to_string()).unwrap();
        let sync = core.begin_sync().unwrap();
        core.apply_batch(sync, vec![item("1", "/nope", 1)]).unwrap();
        assert!(matches!(core.hash_fd("1".into(), -1), Err(GalleryError::Io { .. })));
        assert!(core.pending_hash_jobs(10).unwrap().is_empty());
        assert_eq!(core.stats().unwrap().hash_failed, 1);
    }
}
