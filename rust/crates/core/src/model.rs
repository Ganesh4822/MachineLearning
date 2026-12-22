use crate::hash::ContentHash;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaKind {
    Image,
    Video,
}

impl MediaKind {
    pub(crate) fn to_db(self) -> i64 {
        match self {
            MediaKind::Image => 0,
            MediaKind::Video => 1,
        }
    }

    pub(crate) fn from_db(v: i64) -> Self {
        if v == 1 { MediaKind::Video } else { MediaKind::Image }
    }
}

/// One photo or video as reported by its source (Android MediaStore, or a
/// folder scan on a PC).
#[derive(Debug, Clone, PartialEq)]
pub struct MediaItem {
    /// Stable unique key within the source: the MediaStore `_ID` on Android,
    /// the absolute path on a PC.
    pub key: String,
    /// How to open the file: a `content://` URI on Android, a path on a PC.
    pub uri: String,
    pub kind: MediaKind,
    pub mime: Option<String>,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// When the photo was taken, in milliseconds since the Unix epoch.
    pub taken_at_ms: Option<i64>,
    /// Last modification time of the file, in milliseconds since the Unix epoch.
    pub modified_at_ms: i64,
    pub duration_ms: Option<u64>,
    /// Folder / bucket name ("Camera", "WhatsApp Images", ...).
    pub album: Option<String>,
    pub favorite: bool,
}

/// Result of applying one batch of items during a sync.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SyncStats {
    pub inserted: u64,
    /// Items whose size or modification time changed (their hash is reset).
    pub changed: u64,
    pub unchanged: u64,
}

impl std::ops::AddAssign for SyncStats {
    fn add_assign(&mut self, o: Self) {
        self.inserted += o.inserted;
        self.changed += o.changed;
        self.unchanged += o.unchanged;
    }
}

/// A file that still needs its content hash computed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HashJob {
    pub key: String,
    pub uri: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LibraryStats {
    pub total: u64,
    pub images: u64,
    pub videos: u64,
    pub total_bytes: u64,
    pub hashed: u64,
    pub hash_failed: u64,
    pub duplicate_groups: u64,
    /// Bytes that would be freed by keeping one copy of each duplicate group.
    pub duplicate_wasted_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DuplicateMember {
    pub key: String,
    pub uri: String,
    pub album: Option<String>,
    pub taken_at_ms: Option<i64>,
    pub modified_at_ms: i64,
}

/// Files with byte-identical content.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DuplicateGroup {
    pub hash: ContentHash,
    pub size_bytes: u64,
    /// Oldest first (by taken time, then modification time): a sensible
    /// default for which copy to keep.
    pub members: Vec<DuplicateMember>,
}

impl DuplicateGroup {
    pub fn wasted_bytes(&self) -> u64 {
        self.size_bytes * (self.members.len() as u64).saturating_sub(1)
    }
}
