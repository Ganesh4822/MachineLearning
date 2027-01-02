//! The bridge between the Android app (Kotlin) and the Rust core.
//!
//! UniFFI generates the Kotlin side from the `#[uniffi::export]` items here.
//! Keep this layer thin: convert types, take locks, and call `gallery-core`.

use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, RwLock};

use gallery_core as core;
use gallery_faces::{FaceEngine, RgbaImage};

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
    #[error("faces: {message}")]
    Face { message: String },
}

impl From<gallery_faces::FaceError> for GalleryError {
    fn from(e: gallery_faces::FaceError) -> Self {
        GalleryError::Face { message: e.to_string() }
    }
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

/// A photo that still needs its faces found.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FaceJob {
    pub key: String,
    pub uri: String,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct FaceStats {
    pub photos: u64,
    pub photos_scanned: u64,
    pub photos_failed: u64,
    pub faces: u64,
    pub people: u64,
    pub unassigned_faces: u64,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct ClusterStats {
    pub attached: u64,
    pub new_people: u64,
    pub new_people_faces: u64,
    pub unassigned: u64,
    pub people: u64,
}

/// A face and the photo it is on. Position and size are fractions (0..1)
/// of the photo, upright (EXIF orientation applied).
#[derive(Debug, Clone, uniffi::Record)]
pub struct FaceRef {
    pub face_id: i64,
    pub asset_key: String,
    pub asset_uri: String,
    pub asset_modified_at_ms: i64,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub quality: f32,
}

impl From<core::FaceRef> for FaceRef {
    fn from(f: core::FaceRef) -> Self {
        FaceRef {
            face_id: f.face_id,
            asset_key: f.asset_key,
            asset_uri: f.asset_uri,
            asset_modified_at_ms: f.asset_modified_at_ms,
            x: f.x,
            y: f.y,
            w: f.w,
            h: f.h,
            quality: f.quality,
        }
    }
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct PersonSummary {
    pub id: i64,
    pub name: Option<String>,
    pub hidden: bool,
    pub face_count: u64,
    pub photo_count: u64,
    pub cover: Option<FaceRef>,
}

impl From<core::PersonSummary> for PersonSummary {
    fn from(p: core::PersonSummary) -> Self {
        PersonSummary {
            id: p.id,
            name: p.name,
            hidden: p.hidden,
            face_count: p.face_count,
            photo_count: p.photo_count,
            cover: p.cover.map(Into::into),
        }
    }
}

/// "Who is this?": a person a face may belong to, and how well it matches.
#[derive(Debug, Clone, uniffi::Record)]
pub struct PersonMatch {
    pub person: PersonSummary,
    pub score: f32,
}

/// "Same person?": two people who probably are one.
#[derive(Debug, Clone, uniffi::Record)]
pub struct MergeSuggestion {
    pub a: PersonSummary,
    pub b: PersonSummary,
    pub score: f32,
}

#[derive(Debug, Clone, uniffi::Record)]
pub struct AssetFace {
    pub face: FaceRef,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
}

/// Where a model file lives: an open file descriptor and the byte range in
/// it (on Android, an uncompressed asset inside the APK).
#[derive(Debug, Clone, uniffi::Record)]
pub struct ModelFile {
    pub fd: i32,
    pub offset: u64,
    pub length: u64,
}

/// Identifies the face models; faces from different models are never mixed.
#[uniffi::export]
pub fn face_model_id() -> String {
    gallery_faces::MODEL_ID.to_string()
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
    faces: RwLock<Option<Arc<FaceEngine>>>,
}

impl GalleryCore {
    fn lib(&self) -> MutexGuard<'_, core::Library> {
        // A panic while holding the lock leaves the DB itself consistent
        // (SQLite transactions roll back), so keep going.
        self.lib.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn face_engine(&self) -> Result<Arc<FaceEngine>> {
        self.faces
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
            .ok_or_else(|| GalleryError::Face { message: "face models are not loaded".into() })
    }
}

#[uniffi::export]
impl GalleryCore {
    /// Open (or create) the library database at `db_path`.
    #[uniffi::constructor]
    pub fn open(db_path: String) -> Result<Arc<Self>> {
        Ok(Arc::new(GalleryCore {
            lib: Mutex::new(core::Library::open(db_path)?),
            faces: RwLock::new(None),
        }))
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

    // ---- Faces and people -------------------------------------------------

    /// Load the detector (YuNet) and recogniser (SFace) ONNX files. Takes a
    /// second or two; call once, off the main thread.
    pub fn load_face_models(&self, detector_path: String, embedder_path: String) -> Result<()> {
        let engine = FaceEngine::load(Path::new(&detector_path), Path::new(&embedder_path))?;
        *self.faces.write().unwrap_or_else(|p| p.into_inner()) = Some(Arc::new(engine));
        Ok(())
    }

    /// Load the models from file descriptor ranges (Android: APK assets,
    /// read in place). Takes ownership of both descriptors and closes them.
    pub fn load_face_models_from_fds(&self, detector: ModelFile, embedder: ModelFile) -> Result<()> {
        let mut det = fd_range_reader(detector)?;
        let mut emb = fd_range_reader(embedder)?;
        let engine = FaceEngine::load_from_readers(&mut det, &mut emb)?;
        *self.faces.write().unwrap_or_else(|p| p.into_inner()) = Some(Arc::new(engine));
        Ok(())
    }

    pub fn face_models_loaded(&self) -> bool {
        self.faces.read().unwrap_or_else(|p| p.into_inner()).is_some()
    }

    /// Photos still to scan for faces, newest first.
    pub fn pending_face_jobs(&self, limit: u32) -> Result<Vec<FaceJob>> {
        Ok(self
            .lib()
            .pending_face_jobs(gallery_faces::MODEL_ID, limit)?
            .into_iter()
            .map(|j| FaceJob { key: j.key, uri: j.uri })
            .collect())
    }

    /// Find, align and describe the faces in one decoded photo, and store
    /// them. `rgba` is the upright photo (any size; around 1000-2000 px on
    /// the long side works well), 4 bytes per pixel. Returns the number of
    /// faces stored. The heavy work runs without holding the database lock.
    pub fn analyze_faces(&self, key: String, rgba: Vec<u8>, width: u32, height: u32) -> Result<u32> {
        let engine = self.face_engine()?;
        let faces = match RgbaImage::new(width, height, &rgba).and_then(|img| engine.analyze(&img)) {
            Ok(f) => f,
            Err(e) => {
                self.lib().mark_faces_failed(&key)?;
                return Err(e.into());
            }
        };
        let stored = to_stored_faces(faces, width, height);
        self.lib().store_faces(&key, gallery_faces::MODEL_ID, &stored)?;
        Ok(stored.len() as u32)
    }

    /// The photo could not be decoded; skip it until it changes.
    pub fn mark_faces_failed(&self, key: String) -> Result<()> {
        Ok(self.lib().mark_faces_failed(&key)?)
    }

    /// Group faces without a person into people (see gallery-core).
    pub fn cluster_faces(&self) -> Result<ClusterStats> {
        let s = self.lib().cluster_faces(gallery_faces::MODEL_ID, &core::ClusterParams::default())?;
        Ok(ClusterStats {
            attached: s.attached,
            new_people: s.new_people,
            new_people_faces: s.new_people_faces,
            unassigned: s.unassigned,
            people: s.people,
        })
    }

    pub fn face_stats(&self) -> Result<FaceStats> {
        let s = self.lib().face_stats(gallery_faces::MODEL_ID)?;
        Ok(FaceStats {
            photos: s.photos,
            photos_scanned: s.photos_scanned,
            photos_failed: s.photos_failed,
            faces: s.faces,
            people: s.people,
            unassigned_faces: s.unassigned_faces,
        })
    }

    /// People with at least one face, most photographed first.
    pub fn people(&self, include_hidden: bool) -> Result<Vec<PersonSummary>> {
        Ok(self
            .lib()
            .people(include_hidden)?
            .into_iter()
            .map(Into::into)
            .collect())
    }

    /// Keys of the photos a person is in, newest first.
    pub fn person_media_keys(&self, person_id: i64) -> Result<Vec<String>> {
        Ok(self.lib().person_asset_keys(person_id)?)
    }

    /// A person's faces, best first.
    pub fn person_faces(&self, person_id: i64) -> Result<Vec<FaceRef>> {
        Ok(self.lib().person_faces(person_id)?.into_iter().map(Into::into).collect())
    }

    /// Faces on one photo, left to right, with names.
    pub fn asset_faces(&self, key: String) -> Result<Vec<AssetFace>> {
        Ok(self
            .lib()
            .asset_faces(&key)?
            .into_iter()
            .map(|a| AssetFace { face: a.face.into(), person_id: a.person_id, person_name: a.person_name })
            .collect())
    }

    /// Set a name, or clear it with None or an empty string.
    pub fn rename_person(&self, person_id: i64, name: Option<String>) -> Result<()> {
        Ok(self.lib().rename_person(person_id, name.as_deref())?)
    }

    pub fn set_person_hidden(&self, person_id: i64, hidden: bool) -> Result<()> {
        Ok(self.lib().set_person_hidden(person_id, hidden)?)
    }

    /// Move all of `other`'s faces into `keep`.
    pub fn merge_people(&self, keep: i64, other: i64) -> Result<()> {
        Ok(self.lib().merge_people(keep, other)?)
    }

    /// "Not this person".
    pub fn remove_face_from_person(&self, face_id: i64) -> Result<()> {
        Ok(self.lib().remove_face_from_person(face_id)?)
    }

    /// "This is ...": put a face into a person by hand.
    pub fn assign_face(&self, face_id: i64, person_id: i64) -> Result<()> {
        Ok(self.lib().assign_face(face_id, person_id)?)
    }

    /// "Who is this?": the people this face most likely belongs to, best first.
    pub fn face_suggestions(&self, face_id: i64, limit: u32) -> Result<Vec<PersonMatch>> {
        Ok(self
            .lib()
            .face_suggestions(gallery_faces::MODEL_ID, face_id, limit as usize)?
            .into_iter()
            .map(|m| PersonMatch { person: m.person.into(), score: m.score })
            .collect())
    }

    /// "New person": start a person with this face; returns the new id.
    pub fn create_person(&self, face_id: i64, name: Option<String>) -> Result<i64> {
        Ok(self.lib().create_person(face_id, name.as_deref())?)
    }

    /// "Not a face": forget a wrong detection.
    pub fn delete_face(&self, face_id: i64) -> Result<()> {
        Ok(self.lib().delete_face(face_id)?)
    }

    /// "Same person?": people who probably are one, most alike first.
    pub fn merge_suggestions(&self, limit: u32) -> Result<Vec<MergeSuggestion>> {
        Ok(self
            .lib()
            .merge_suggestions(gallery_faces::MODEL_ID, limit as usize)?
            .into_iter()
            .map(|m| MergeSuggestion { a: m.a.into(), b: m.b.into(), score: m.score })
            .collect())
    }

    /// "No, not the same person": don't ask about this pair again.
    pub fn dismiss_merge(&self, a: i64, b: i64) -> Result<()> {
        Ok(self.lib().dismiss_merge(a, b)?)
    }
}

/// Convert engine output (pixels) to stored faces (fractions of the photo,
/// boxes clipped to the photo).
fn to_stored_faces(faces: Vec<gallery_faces::Face>, width: u32, height: u32) -> Vec<core::NewFace> {
    let (w, h) = (width as f32, height as f32);
    faces
        .into_iter()
        .map(|f| {
            let b = f.detection.bbox;
            let (x0, y0) = ((b.x / w).clamp(0.0, 1.0), (b.y / h).clamp(0.0, 1.0));
            let (x1, y1) = (((b.x + b.w) / w).clamp(0.0, 1.0), ((b.y + b.h) / h).clamp(0.0, 1.0));
            core::NewFace {
                x: x0,
                y: y0,
                w: x1 - x0,
                h: y1 - y0,
                landmarks: f.detection.landmarks.map(|[lx, ly]| [lx / w, ly / h]),
                score: f.detection.score,
                quality: f.quality,
                embedding: f.embedding,
            }
        })
        .collect()
}

/// A buffered reader over `length` bytes starting at `offset` of an owned fd.
#[cfg(unix)]
fn fd_range_reader(m: ModelFile) -> Result<impl std::io::Read> {
    use std::io::{Read, Seek, SeekFrom};
    use std::os::fd::{FromRawFd, OwnedFd};
    if m.fd < 0 {
        return Err(GalleryError::Io { message: "invalid file descriptor".into() });
    }
    // SAFETY: the caller hands over ownership of an open descriptor.
    let mut file = std::fs::File::from(unsafe { OwnedFd::from_raw_fd(m.fd) });
    file.seek(SeekFrom::Start(m.offset)).map_err(|e| GalleryError::Io { message: e.to_string() })?;
    Ok(std::io::BufReader::with_capacity(1 << 20, file.take(m.length)))
}

#[cfg(not(unix))]
fn fd_range_reader(_m: ModelFile) -> Result<std::io::Empty> {
    Err(GalleryError::Io { message: "file descriptors are only supported on Unix/Android".into() })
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
    fn faces_are_stored_as_clipped_fractions() {
        let face = gallery_faces::Face {
            detection: gallery_faces::Detection {
                bbox: gallery_faces::FaceBox { x: -10.0, y: 50.0, w: 110.0, h: 100.0 },
                landmarks: [[20.0, 80.0], [60.0, 80.0], [40.0, 100.0], [25.0, 120.0], [55.0, 120.0]],
                score: 0.9,
            },
            embedding: vec![1.0; 128],
            sharpness: 300.0,
            quality: 0.8,
        };
        let stored = to_stored_faces(vec![face], 200, 400);
        let f = &stored[0];
        assert_eq!((f.x, f.y), (0.0, 0.125)); // clipped at the left edge
        assert!((f.w - 0.5).abs() < 1e-6 && (f.h - 0.25).abs() < 1e-6);
        assert_eq!(f.landmarks[0], [0.1, 0.2]);
        assert_eq!(f.quality, 0.8);
    }

    /// Pack both models into one file at odd offsets (like assets inside an
    /// APK) and load them from descriptor ranges. Skipped when the models
    /// have not been downloaded.
    #[test]
    fn loads_models_from_descriptor_ranges() {
        let models = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../models");
        let (Ok(det), Ok(emb)) = (
            std::fs::read(models.join("face_detection_yunet_2026may.onnx")),
            std::fs::read(models.join("face_recognition_sface_2021dec.onnx")),
        ) else {
            eprintln!("models not downloaded; skipping");
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let pack = dir.path().join("pack.bin");
        let mut bytes = vec![7u8; 123];
        let det_off = bytes.len() as u64;
        bytes.extend_from_slice(&det);
        bytes.extend_from_slice(&[9u8; 77]);
        let emb_off = bytes.len() as u64;
        bytes.extend_from_slice(&emb);
        bytes.extend_from_slice(&[1u8; 50]);
        std::fs::write(&pack, &bytes).unwrap();
        let open = || std::fs::File::open(&pack).unwrap().into_raw_fd();

        let core = GalleryCore::open(dir.path().join("lib.db").display().to_string()).unwrap();
        core.load_face_models_from_fds(
            ModelFile { fd: open(), offset: det_off, length: det.len() as u64 },
            ModelFile { fd: open(), offset: emb_off, length: emb.len() as u64 },
        )
        .unwrap();
        assert!(core.face_models_loaded());
        // A blank image has no faces, but the models must run on it.
        let sync = core.begin_sync().unwrap();
        core.apply_batch(sync, vec![item("1", "blank", 1)]).unwrap();
        assert_eq!(core.analyze_faces("1".into(), vec![128; 64 * 48 * 4], 64, 48).unwrap(), 0);
        assert_eq!(core.face_stats().unwrap().photos_scanned, 1);
    }

    #[test]
    fn analyzing_without_models_is_a_clear_error() {
        let dir = tempfile::tempdir().unwrap();
        let core = GalleryCore::open(dir.path().join("lib.db").display().to_string()).unwrap();
        assert!(!core.face_models_loaded());
        let err = core.analyze_faces("1".into(), vec![0; 16], 2, 2).unwrap_err();
        assert!(err.to_string().contains("not loaded"), "{err}");
        assert_eq!(core.face_stats().unwrap().faces, 0);
        assert!(core.people(false).unwrap().is_empty());
        assert_eq!(core.cluster_faces().unwrap().people, 0);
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
