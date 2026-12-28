use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};

use crate::error::{Error, Result};
use crate::hash::ContentHash;
use crate::model::{
    DuplicateGroup, DuplicateMember, HashJob, LibraryStats, MediaItem, MediaKind, SyncStats,
};

const SCHEMA_VERSION: i64 = 3;

const SCHEMA_V1: &str = "
CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
CREATE TABLE assets (
    id             INTEGER PRIMARY KEY,
    key            TEXT NOT NULL UNIQUE,
    uri            TEXT NOT NULL,
    kind           INTEGER NOT NULL,          -- 0 image, 1 video
    mime           TEXT,
    size_bytes     INTEGER NOT NULL,
    width          INTEGER,
    height         INTEGER,
    taken_at_ms    INTEGER,
    modified_at_ms INTEGER NOT NULL,
    duration_ms    INTEGER,
    album          TEXT,
    favorite       INTEGER NOT NULL DEFAULT 0,
    content_hash   BLOB,                      -- BLAKE3, NULL until hashed
    hash_failed    INTEGER NOT NULL DEFAULT 0,
    seen_sync      INTEGER NOT NULL           -- id of the last sync that saw this item
);
CREATE INDEX idx_assets_hash  ON assets(content_hash) WHERE content_hash IS NOT NULL;
CREATE INDEX idx_assets_taken ON assets(taken_at_ms);
CREATE INDEX idx_assets_seen  ON assets(seen_sync);
";

/// Faces and people.
const SCHEMA_V2: &str = "
ALTER TABLE assets ADD COLUMN faces_model TEXT;                     -- model the faces were found with; NULL = not scanned
ALTER TABLE assets ADD COLUMN faces_failed INTEGER NOT NULL DEFAULT 0;
CREATE TABLE persons (
    id            INTEGER PRIMARY KEY,
    name          TEXT,
    hidden        INTEGER NOT NULL DEFAULT 0,
    cover_face_id INTEGER,
    created_at_ms INTEGER NOT NULL
);
CREATE TABLE faces (
    id        INTEGER PRIMARY KEY,
    asset_id  INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    x REAL NOT NULL, y REAL NOT NULL, w REAL NOT NULL, h REAL NOT NULL,  -- fractions of the image
    landmarks BLOB NOT NULL,                  -- 10 x f32 LE, fractions of the image
    score     REAL NOT NULL,
    quality   REAL NOT NULL,
    embedding BLOB NOT NULL,                  -- f32 LE, L2-normalised
    model     TEXT NOT NULL,
    person_id INTEGER REFERENCES persons(id) ON DELETE SET NULL,
    by_user   INTEGER NOT NULL DEFAULT 0      -- 1 = placed by the user, never moved automatically
);
CREATE INDEX idx_faces_asset  ON faces(asset_id);
CREATE INDEX idx_faces_person ON faces(person_id);
CREATE TABLE face_rejections (                -- the user said: this face is not this person
    face_id   INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
    person_id INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    PRIMARY KEY (face_id, person_id)
);
";

/// "Not the same person" answers to merge suggestions.
const SCHEMA_V3: &str = "
CREATE TABLE person_not_same (
    a INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    b INTEGER NOT NULL REFERENCES persons(id) ON DELETE CASCADE,
    PRIMARY KEY (a, b),
    CHECK (a < b)
);
";

/// The gallery's own database. It mirrors what the phone's media store
/// reports and adds what the app computes (hashes now; faces and Defuse
/// records later).
///
/// Sync protocol:
/// 1. `begin_sync()` returns a sync id.
/// 2. `apply_batch(id, items)` for every item the source currently has, in
///    any number of batches.
/// 3. `finish_sync(id)` removes items that were not seen in this sync.
pub struct Library {
    pub(crate) conn: Connection,
}

impl Library {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let mut lib = Library { conn };
        lib.migrate()?;
        Ok(lib)
    }

    fn migrate(&mut self) -> Result<()> {
        let version: i64 = self.conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version > SCHEMA_VERSION {
            return Err(Error::SchemaTooNew { found: version, supported: SCHEMA_VERSION });
        }
        if version < 1 {
            let tx = self.conn.transaction()?;
            tx.execute_batch(SCHEMA_V1)?;
            tx.execute("INSERT INTO meta(key, value) VALUES ('last_sync_id', 0)", [])?;
            tx.pragma_update(None, "user_version", 1)?;
            tx.commit()?;
        }
        if version < 2 {
            let tx = self.conn.transaction()?;
            tx.execute_batch(SCHEMA_V2)?;
            tx.pragma_update(None, "user_version", 2)?;
            tx.commit()?;
        }
        if version < 3 {
            let tx = self.conn.transaction()?;
            tx.execute_batch(SCHEMA_V3)?;
            tx.pragma_update(None, "user_version", 3)?;
            tx.commit()?;
        }
        Ok(())
    }

    /// Start a full sync and return its id.
    pub fn begin_sync(&mut self) -> Result<i64> {
        let tx = self.conn.transaction()?;
        tx.execute("UPDATE meta SET value = value + 1 WHERE key = 'last_sync_id'", [])?;
        let id: i64 =
            tx.query_row("SELECT value FROM meta WHERE key = 'last_sync_id'", [], |r| r.get(0))?;
        tx.commit()?;
        Ok(id)
    }

    fn check_sync_id(&self, sync_id: i64) -> Result<()> {
        let last: i64 = self
            .conn
            .query_row("SELECT value FROM meta WHERE key = 'last_sync_id'", [], |r| r.get(0))?;
        if sync_id < 1 || sync_id > last {
            return Err(Error::UnknownSync(sync_id));
        }
        Ok(())
    }

    /// Insert or update a batch of items, all in one transaction. An item
    /// whose size or modification time changed loses its hash, so it gets
    /// re-hashed.
    pub fn apply_batch(&mut self, sync_id: i64, items: &[MediaItem]) -> Result<SyncStats> {
        self.check_sync_id(sync_id)?;
        let tx = self.conn.transaction()?;
        let mut stats = SyncStats::default();
        {
            let mut find = tx.prepare_cached(
                "SELECT size_bytes, modified_at_ms FROM assets WHERE key = ?1",
            )?;
            let mut insert = tx.prepare_cached(
                "INSERT INTO assets (key, uri, kind, mime, size_bytes, width, height,
                    taken_at_ms, modified_at_ms, duration_ms, album, favorite, seen_sync)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            )?;
            let mut update = tx.prepare_cached(
                "UPDATE assets SET uri = ?2, kind = ?3, mime = ?4, size_bytes = ?5, width = ?6,
                    height = ?7, taken_at_ms = ?8, modified_at_ms = ?9, duration_ms = ?10,
                    album = ?11, favorite = ?12, seen_sync = ?13,
                    content_hash = CASE WHEN ?14 THEN NULL ELSE content_hash END,
                    hash_failed  = CASE WHEN ?14 THEN 0 ELSE hash_failed END,
                    faces_model  = CASE WHEN ?14 THEN NULL ELSE faces_model END,
                    faces_failed = CASE WHEN ?14 THEN 0 ELSE faces_failed END
                 WHERE key = ?1",
            )?;
            // An edited photo gets its faces found again.
            let mut drop_faces = tx.prepare_cached(
                "DELETE FROM faces WHERE asset_id = (SELECT id FROM assets WHERE key = ?1)",
            )?;
            for it in items {
                let existing: Option<(i64, i64)> = find
                    .query_row([&it.key], |r| Ok((r.get(0)?, r.get(1)?)))
                    .optional()?;
                let size = it.size_bytes as i64;
                let common = params![
                    it.key,
                    it.uri,
                    it.kind.to_db(),
                    it.mime,
                    size,
                    it.width,
                    it.height,
                    it.taken_at_ms,
                    it.modified_at_ms,
                    it.duration_ms.map(|d| d as i64),
                    it.album,
                    it.favorite,
                    sync_id,
                ];
                match existing {
                    None => {
                        insert.execute(common)?;
                        stats.inserted += 1;
                    }
                    Some((old_size, old_mtime)) => {
                        let changed = old_size != size || old_mtime != it.modified_at_ms;
                        let mut p: Vec<&dyn rusqlite::ToSql> = common.to_vec();
                        p.push(&changed);
                        update.execute(p.as_slice())?;
                        if changed {
                            drop_faces.execute([&it.key])?;
                            stats.changed += 1;
                        } else {
                            stats.unchanged += 1;
                        }
                    }
                }
            }
        }
        tx.commit()?;
        Ok(stats)
    }

    /// Remove items not seen during sync `sync_id`. Returns how many were
    /// removed.
    ///
    /// Safety net: if the sync saw no items at all while the library is not
    /// empty, nothing is removed. An empty result usually means the media
    /// permission was revoked or the query failed, not that every photo is
    /// gone, and wiping the library would also wipe face names and other
    /// data added later.
    pub fn finish_sync(&mut self, sync_id: i64) -> Result<u64> {
        self.check_sync_id(sync_id)?;
        let tx = self.conn.transaction()?;
        let seen: i64 =
            tx.query_row("SELECT COUNT(*) FROM assets WHERE seen_sync = ?1", [sync_id], |r| {
                r.get(0)
            })?;
        if seen == 0 {
            return Ok(0);
        }
        let removed = tx.execute("DELETE FROM assets WHERE seen_sync < ?1", [sync_id])?;
        tx.commit()?;
        Ok(removed as u64)
    }

    /// Items that still need hashing (skipping ones that failed before and
    /// have not changed since).
    pub fn pending_hash_jobs(&self, limit: u32) -> Result<Vec<HashJob>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT key, uri FROM assets WHERE content_hash IS NULL AND hash_failed = 0
             ORDER BY id LIMIT ?1",
        )?;
        let rows = stmt.query_map([limit], |r| Ok(HashJob { key: r.get(0)?, uri: r.get(1)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn set_hash(&mut self, key: &str, hash: &ContentHash) -> Result<()> {
        self.conn.execute(
            "UPDATE assets SET content_hash = ?2, hash_failed = 0 WHERE key = ?1",
            params![key, &hash.0[..]],
        )?;
        Ok(())
    }

    /// Mark an item as unreadable so it is not retried until it changes.
    pub fn mark_hash_failed(&mut self, key: &str) -> Result<()> {
        self.conn.execute("UPDATE assets SET hash_failed = 1 WHERE key = ?1", [key])?;
        Ok(())
    }

    /// Groups of byte-identical files, biggest savings first.
    pub fn duplicate_groups(&self) -> Result<Vec<DuplicateGroup>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT content_hash, size_bytes, key, uri, album, taken_at_ms, modified_at_ms
             FROM assets
             WHERE content_hash IN (
                 SELECT content_hash FROM assets WHERE content_hash IS NOT NULL
                 GROUP BY content_hash HAVING COUNT(*) > 1)
             ORDER BY content_hash,
                      COALESCE(taken_at_ms, modified_at_ms), modified_at_ms, key",
        )?;
        let mut groups: Vec<DuplicateGroup> = Vec::new();
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let raw: Vec<u8> = r.get(0)?;
            let Some(hash) = ContentHash::from_slice(&raw) else { continue };
            let size: i64 = r.get(1)?;
            let member = DuplicateMember {
                key: r.get(2)?,
                uri: r.get(3)?,
                album: r.get(4)?,
                taken_at_ms: r.get(5)?,
                modified_at_ms: r.get(6)?,
            };
            match groups.last_mut() {
                Some(g) if g.hash == hash => g.members.push(member),
                _ => groups.push(DuplicateGroup {
                    hash,
                    size_bytes: size as u64,
                    members: vec![member],
                }),
            }
        }
        groups.sort_by(|a, b| b.wasted_bytes().cmp(&a.wasted_bytes()).then(a.hash.cmp(&b.hash)));
        Ok(groups)
    }

    pub fn stats(&self) -> Result<LibraryStats> {
        let (total, images, videos, total_bytes, hashed, hash_failed): (i64, i64, i64, i64, i64, i64) =
            self.conn.query_row(
                "SELECT COUNT(*),
                        COALESCE(SUM(kind = 0), 0),
                        COALESCE(SUM(kind = 1), 0),
                        COALESCE(SUM(size_bytes), 0),
                        COALESCE(SUM(content_hash IS NOT NULL), 0),
                        COALESCE(SUM(hash_failed), 0)
                 FROM assets",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )?;
        let (groups, wasted): (i64, i64) = self.conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(size_bytes * (n - 1)), 0) FROM (
                 SELECT MAX(size_bytes) AS size_bytes, COUNT(*) AS n FROM assets
                 WHERE content_hash IS NOT NULL
                 GROUP BY content_hash HAVING COUNT(*) > 1)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        Ok(LibraryStats {
            total: total as u64,
            images: images as u64,
            videos: videos as u64,
            total_bytes: total_bytes as u64,
            hashed: hashed as u64,
            hash_failed: hash_failed as u64,
            duplicate_groups: groups as u64,
            duplicate_wasted_bytes: wasted as u64,
        })
    }

    /// Look up one item by key.
    pub fn get(&self, key: &str) -> Result<Option<MediaItem>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT key, uri, kind, mime, size_bytes, width, height, taken_at_ms,
                    modified_at_ms, duration_ms, album, favorite
             FROM assets WHERE key = ?1",
        )?;
        Ok(stmt
            .query_row([key], |r| {
                Ok(MediaItem {
                    key: r.get(0)?,
                    uri: r.get(1)?,
                    kind: MediaKind::from_db(r.get(2)?),
                    mime: r.get(3)?,
                    size_bytes: r.get::<_, i64>(4)? as u64,
                    width: r.get(5)?,
                    height: r.get(6)?,
                    taken_at_ms: r.get(7)?,
                    modified_at_ms: r.get(8)?,
                    duration_ms: r.get::<_, Option<i64>>(9)?.map(|d| d as u64),
                    album: r.get(10)?,
                    favorite: r.get(11)?,
                })
            })
            .optional()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hash::hash_reader;

    fn item(key: &str, size: u64, mtime: i64) -> MediaItem {
        MediaItem {
            key: key.into(),
            uri: format!("content://media/external/images/media/{key}"),
            kind: MediaKind::Image,
            mime: Some("image/jpeg".into()),
            size_bytes: size,
            width: Some(4000),
            height: Some(3000),
            taken_at_ms: Some(1_700_000_000_000 + mtime),
            modified_at_ms: mtime,
            duration_ms: None,
            album: Some("Camera".into()),
            favorite: false,
        }
    }

    fn h(bytes: &[u8]) -> ContentHash {
        hash_reader(bytes).unwrap().0
    }

    #[test]
    fn sync_inserts_updates_and_removes() {
        let mut lib = Library::open_in_memory().unwrap();
        let s1 = lib.begin_sync().unwrap();
        let st = lib.apply_batch(s1, &[item("1", 10, 1), item("2", 20, 2), item("3", 30, 3)]).unwrap();
        assert_eq!(st, SyncStats { inserted: 3, changed: 0, unchanged: 0 });
        assert_eq!(lib.finish_sync(s1).unwrap(), 0);
        assert_eq!(lib.stats().unwrap().total, 3);

        // Second sync: "1" unchanged, "2" edited, "3" deleted, "4" new.
        let s2 = lib.begin_sync().unwrap();
        assert!(s2 > s1);
        let st = lib.apply_batch(s2, &[item("1", 10, 1), item("2", 25, 9), item("4", 40, 4)]).unwrap();
        assert_eq!(st, SyncStats { inserted: 1, changed: 1, unchanged: 1 });
        assert_eq!(lib.finish_sync(s2).unwrap(), 1);
        assert!(lib.get("3").unwrap().is_none());
        assert_eq!(lib.get("2").unwrap().unwrap().size_bytes, 25);
        assert_eq!(lib.stats().unwrap().total, 3);
    }

    #[test]
    fn empty_sync_never_wipes_library() {
        let mut lib = Library::open_in_memory().unwrap();
        let s1 = lib.begin_sync().unwrap();
        lib.apply_batch(s1, &[item("1", 10, 1)]).unwrap();
        lib.finish_sync(s1).unwrap();

        let s2 = lib.begin_sync().unwrap();
        assert_eq!(lib.finish_sync(s2).unwrap(), 0);
        assert_eq!(lib.stats().unwrap().total, 1);
    }

    #[test]
    fn unknown_sync_id_is_rejected() {
        let mut lib = Library::open_in_memory().unwrap();
        assert!(matches!(lib.apply_batch(7, &[item("1", 1, 1)]), Err(Error::UnknownSync(7))));
        assert!(matches!(lib.finish_sync(0), Err(Error::UnknownSync(0))));
    }

    #[test]
    fn changed_file_loses_hash_unchanged_keeps_it() {
        let mut lib = Library::open_in_memory().unwrap();
        let s1 = lib.begin_sync().unwrap();
        lib.apply_batch(s1, &[item("a", 10, 1), item("b", 10, 1)]).unwrap();
        assert_eq!(lib.pending_hash_jobs(10).unwrap().len(), 2);
        lib.set_hash("a", &h(b"x")).unwrap();
        lib.set_hash("b", &h(b"y")).unwrap();
        assert!(lib.pending_hash_jobs(10).unwrap().is_empty());

        let s2 = lib.begin_sync().unwrap();
        lib.apply_batch(s2, &[item("a", 10, 1), item("b", 11, 5)]).unwrap();
        let pending = lib.pending_hash_jobs(10).unwrap();
        assert_eq!(pending.iter().map(|j| j.key.as_str()).collect::<Vec<_>>(), vec!["b"]);
    }

    #[test]
    fn failed_hash_is_not_retried_until_file_changes() {
        let mut lib = Library::open_in_memory().unwrap();
        let s1 = lib.begin_sync().unwrap();
        lib.apply_batch(s1, &[item("a", 10, 1)]).unwrap();
        lib.mark_hash_failed("a").unwrap();
        assert!(lib.pending_hash_jobs(10).unwrap().is_empty());
        assert_eq!(lib.stats().unwrap().hash_failed, 1);

        let s2 = lib.begin_sync().unwrap();
        lib.apply_batch(s2, &[item("a", 12, 2)]).unwrap();
        assert_eq!(lib.pending_hash_jobs(10).unwrap().len(), 1);
    }

    #[test]
    fn duplicates_grouped_oldest_first_and_counted() {
        let mut lib = Library::open_in_memory().unwrap();
        let s = lib.begin_sync().unwrap();
        lib.apply_batch(
            s,
            &[item("new", 100, 50), item("old", 100, 10), item("mid", 100, 30), item("solo", 100, 5),
              item("p1", 7, 1), item("p2", 7, 2)],
        )
        .unwrap();
        for k in ["new", "old", "mid"] {
            lib.set_hash(k, &h(b"same photo")).unwrap();
        }
        lib.set_hash("solo", &h(b"unique")).unwrap();
        lib.set_hash("p1", &h(b"small")).unwrap();
        lib.set_hash("p2", &h(b"small")).unwrap();

        let groups = lib.duplicate_groups().unwrap();
        assert_eq!(groups.len(), 2);
        let keys: Vec<_> = groups[0].members.iter().map(|m| m.key.as_str()).collect();
        assert_eq!(keys, vec!["old", "mid", "new"]);
        assert_eq!(groups[0].wasted_bytes(), 200);
        assert_eq!(groups[1].wasted_bytes(), 7);

        let st = lib.stats().unwrap();
        assert_eq!(st.duplicate_groups, 2);
        assert_eq!(st.duplicate_wasted_bytes, 207);
        assert_eq!(st.hashed, 6);
    }

    #[test]
    fn upgrades_a_version_1_library_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("old.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(SCHEMA_V1).unwrap();
            conn.execute("INSERT INTO meta(key, value) VALUES ('last_sync_id', 3)", []).unwrap();
            conn.execute(
                "INSERT INTO assets (key, uri, kind, size_bytes, modified_at_ms, seen_sync, content_hash)
                 VALUES ('1', 'content://x/1', 0, 10, 1, 3, x'00')",
                [],
            )
            .unwrap();
            conn.pragma_update(None, "user_version", 1).unwrap();
        }
        let lib = Library::open(&path).unwrap();
        let version: i64 = lib.conn.pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert_eq!(lib.stats().unwrap().total, 1);
        assert_eq!(lib.pending_face_jobs("m", 10).unwrap().len(), 1);
        assert_eq!(lib.face_stats("m").unwrap().faces, 0);
    }

    #[test]
    fn refuses_a_newer_library() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("future.db");
        Connection::open(&path).unwrap().pragma_update(None, "user_version", 99).unwrap();
        assert!(matches!(Library::open(&path), Err(Error::SchemaTooNew { found: 99, .. })));
    }

    #[test]
    fn reopening_file_db_keeps_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("lib.db");
        {
            let mut lib = Library::open(&path).unwrap();
            let s = lib.begin_sync().unwrap();
            lib.apply_batch(s, &[item("1", 10, 1)]).unwrap();
        }
        let mut lib = Library::open(&path).unwrap();
        assert_eq!(lib.stats().unwrap().total, 1);
        assert!(lib.begin_sync().unwrap() >= 2);
    }
}
