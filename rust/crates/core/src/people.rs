//! Faces and people: storing what the face engine found, grouping faces into
//! people, and the user's corrections (names, merges, "not this person").
//!
//! Grouping, in two phases (`cluster_faces`):
//! 1. **Attach**: each face without a person joins the existing person it
//!    matches best, if the average of its 3 highest similarities to that
//!    person's faces reaches `attach_threshold`, and the user never said
//!    "not this person" for that pair.
//! 2. **Form**: the remaining good-quality faces are grouped with DBSCAN:
//!    faces with at least `min_cluster_size - 1` neighbours above
//!    `link_threshold` are "core" faces; connected core faces (plus their
//!    direct neighbours) form a group, and every group of at least
//!    `min_cluster_size` faces becomes a new, unnamed person.
//!
//! Faces already in a person are never moved automatically, so names and
//! corrections stay put. Wrongly merged people are worse than split ones
//! (merging is one tap; splitting means reviewing faces), so the defaults
//! are deliberately strict.

use std::collections::{BTreeMap, HashSet};

use rusqlite::{OptionalExtension, Transaction, params};

use crate::db::Library;
use crate::error::{Error, Result};

/// A face found by the face engine, ready to store. Positions are fractions
/// (0..1) of the image's width and height.
#[derive(Debug, Clone, PartialEq)]
pub struct NewFace {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub landmarks: [[f32; 2]; 5],
    pub score: f32,
    pub quality: f32,
    /// L2-normalised embedding.
    pub embedding: Vec<f32>,
}

/// A photo that still needs its faces found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FaceJob {
    pub key: String,
    pub uri: String,
}

/// A stored face plus what is needed to show a crop of it.
#[derive(Debug, Clone, PartialEq)]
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

#[derive(Debug, Clone, PartialEq)]
pub struct PersonSummary {
    pub id: i64,
    pub name: Option<String>,
    pub hidden: bool,
    pub face_count: u64,
    pub photo_count: u64,
    pub cover: Option<FaceRef>,
}

/// A face on one photo and who it belongs to.
#[derive(Debug, Clone, PartialEq)]
pub struct AssetFace {
    pub face: FaceRef,
    pub person_id: Option<i64>,
    pub person_name: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct FaceStats {
    /// Photos in the library (videos are not scanned yet).
    pub photos: u64,
    /// Photos scanned with the current model.
    pub photos_scanned: u64,
    /// Photos that could not be decoded.
    pub photos_failed: u64,
    pub faces: u64,
    /// Visible people with at least one face.
    pub people: u64,
    pub unassigned_faces: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClusterParams {
    /// Two faces this similar count as neighbours when forming new people.
    pub link_threshold: f32,
    /// A face joins an existing person at this similarity (average of its
    /// 3 best matches). Low-quality faces need 0.1 more.
    pub attach_threshold: f32,
    /// Smallest group that becomes a person automatically.
    pub min_cluster_size: usize,
    /// Faces below this quality never start a new person.
    pub min_quality: f32,
}

impl Default for ClusterParams {
    /// Tuned for SFace. On a small labelled test set, same-person pairs
    /// scored 0.62–0.98 and different people at most 0.26.
    fn default() -> Self {
        ClusterParams { link_threshold: 0.45, attach_threshold: 0.40, min_cluster_size: 3, min_quality: 0.3 }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ClusterStats {
    /// Faces that joined existing people.
    pub attached: u64,
    pub new_people: u64,
    /// Faces in the new people.
    pub new_people_faces: u64,
    /// Faces still without a person.
    pub unassigned: u64,
    /// People with at least one face.
    pub people: u64,
}

fn f32_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn blob_f32(b: &[u8]) -> Vec<f32> {
    b.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

const FACE_REF_SELECT: &str = "SELECT f.id, a.key, a.uri, a.modified_at_ms, f.x, f.y, f.w, f.h, f.quality
     FROM faces f JOIN assets a ON a.id = f.asset_id";

fn face_ref_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FaceRef> {
    Ok(FaceRef {
        face_id: r.get(0)?,
        asset_key: r.get(1)?,
        asset_uri: r.get(2)?,
        asset_modified_at_ms: r.get(3)?,
        x: r.get(4)?,
        y: r.get(5)?,
        w: r.get(6)?,
        h: r.get(7)?,
        quality: r.get(8)?,
    })
}

/// Give every person without a valid cover its best face.
fn pick_covers(tx: &Transaction<'_>) -> Result<()> {
    tx.execute(
        "UPDATE persons SET cover_face_id = (
             SELECT f.id FROM faces f WHERE f.person_id = persons.id
             ORDER BY f.quality DESC, f.w * f.h DESC, f.id LIMIT 1)
         WHERE cover_face_id IS NULL
            OR cover_face_id NOT IN (SELECT id FROM faces WHERE person_id = persons.id)",
        [],
    )?;
    Ok(())
}

/// Unnamed people with no faces left are just noise.
fn drop_empty_people(tx: &Transaction<'_>) -> Result<()> {
    tx.execute(
        "DELETE FROM persons WHERE name IS NULL
         AND id NOT IN (SELECT person_id FROM faces WHERE person_id IS NOT NULL)",
        [],
    )?;
    Ok(())
}

fn person_exists(tx: &Transaction<'_>, id: i64) -> Result<bool> {
    Ok(tx.query_row("SELECT 1 FROM persons WHERE id = ?1", [id], |_| Ok(())).optional()?.is_some())
}

struct UnionFind(Vec<usize>);

impl UnionFind {
    fn new(n: usize) -> Self {
        UnionFind((0..n).collect())
    }
    fn find(&mut self, mut x: usize) -> usize {
        while self.0[x] != x {
            self.0[x] = self.0[self.0[x]];
            x = self.0[x];
        }
        x
    }
    fn union(&mut self, a: usize, b: usize) {
        let (ra, rb) = (self.find(a), self.find(b));
        if ra != rb {
            self.0[ra.max(rb)] = ra.min(rb);
        }
    }
}

impl Library {
    /// Photos not yet scanned with `model`, newest first.
    pub fn pending_face_jobs(&self, model: &str, limit: u32) -> Result<Vec<FaceJob>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT key, uri FROM assets
             WHERE kind = 0 AND faces_failed = 0 AND (faces_model IS NULL OR faces_model <> ?1)
             ORDER BY COALESCE(taken_at_ms, modified_at_ms) DESC, id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![model, limit], |r| Ok(FaceJob { key: r.get(0)?, uri: r.get(1)? }))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Replace the faces of one photo (marking it scanned with `model`).
    /// Returns the new face ids in the same order as `faces`.
    pub fn store_faces(&mut self, key: &str, model: &str, faces: &[NewFace]) -> Result<Vec<i64>> {
        let tx = self.conn.transaction()?;
        let asset_id: i64 = tx
            .query_row("SELECT id FROM assets WHERE key = ?1", [key], |r| r.get(0))
            .optional()?
            .ok_or_else(|| Error::UnknownAsset(key.to_string()))?;
        tx.execute("DELETE FROM faces WHERE asset_id = ?1", [asset_id])?;
        let mut ids = Vec::with_capacity(faces.len());
        {
            let mut insert = tx.prepare_cached(
                "INSERT INTO faces (asset_id, x, y, w, h, landmarks, score, quality, embedding, model)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )?;
            for f in faces {
                let lm: Vec<f32> = f.landmarks.iter().flatten().copied().collect();
                insert.execute(params![
                    asset_id,
                    f.x,
                    f.y,
                    f.w,
                    f.h,
                    f32_blob(&lm),
                    f.score,
                    f.quality,
                    f32_blob(&f.embedding),
                    model
                ])?;
                ids.push(tx.last_insert_rowid());
            }
        }
        tx.execute("UPDATE assets SET faces_model = ?2, faces_failed = 0 WHERE id = ?1", params![asset_id, model])?;
        tx.commit()?;
        Ok(ids)
    }

    /// The photo could not be decoded; skip it until it changes.
    pub fn mark_faces_failed(&mut self, key: &str) -> Result<()> {
        self.conn.execute("UPDATE assets SET faces_failed = 1 WHERE key = ?1", [key])?;
        Ok(())
    }

    pub fn face_stats(&self, model: &str) -> Result<FaceStats> {
        let (photos, scanned, failed): (i64, i64, i64) = self.conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(faces_model IS ?1), 0), COALESCE(SUM(faces_failed), 0)
             FROM assets WHERE kind = 0",
            [model],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let (faces, unassigned): (i64, i64) = self.conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(person_id IS NULL), 0) FROM faces WHERE model = ?1",
            [model],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let people: i64 = self.conn.query_row(
            "SELECT COUNT(DISTINCT p.id) FROM persons p JOIN faces f ON f.person_id = p.id WHERE p.hidden = 0",
            [],
            |r| r.get(0),
        )?;
        Ok(FaceStats {
            photos: photos as u64,
            photos_scanned: scanned as u64,
            photos_failed: failed as u64,
            faces: faces as u64,
            people: people as u64,
            unassigned_faces: unassigned as u64,
        })
    }

    fn face_ref(&self, face_id: i64) -> Result<Option<FaceRef>> {
        let mut stmt = self.conn.prepare_cached(&format!("{FACE_REF_SELECT} WHERE f.id = ?1"))?;
        Ok(stmt.query_row([face_id], face_ref_row).optional()?)
    }

    /// People with at least one face, most photographed first.
    pub fn people(&self, include_hidden: bool) -> Result<Vec<PersonSummary>> {
        // id, name, hidden, faces, photos, cover face
        type Row = (i64, Option<String>, bool, i64, i64, Option<i64>);
        let rows: Vec<Row> = {
            let mut stmt = self.conn.prepare_cached(
                // The stored cover if it still belongs to the person (a
                // deleted photo can take it away), else the best face.
                "SELECT p.id, p.name, p.hidden, COUNT(f.id), COUNT(DISTINCT f.asset_id),
                        COALESCE(
                          (SELECT c.id FROM faces c WHERE c.id = p.cover_face_id AND c.person_id = p.id),
                          (SELECT c.id FROM faces c WHERE c.person_id = p.id
                           ORDER BY c.quality DESC, c.w * c.h DESC, c.id LIMIT 1))
                 FROM persons p JOIN faces f ON f.person_id = p.id
                 WHERE ?1 OR p.hidden = 0
                 GROUP BY p.id
                 ORDER BY COUNT(DISTINCT f.asset_id) DESC, p.id",
            )?;
            let rows = stmt.query_map([include_hidden], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
            })?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        rows.into_iter()
            .map(|(id, name, hidden, faces, photos, cover)| {
                Ok(PersonSummary {
                    id,
                    name,
                    hidden,
                    face_count: faces as u64,
                    photo_count: photos as u64,
                    cover: match cover {
                        Some(c) => self.face_ref(c)?,
                        None => None,
                    },
                })
            })
            .collect()
    }

    /// Keys of the photos a person appears in, newest first.
    pub fn person_asset_keys(&self, person_id: i64) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT a.key FROM assets a
             WHERE a.id IN (SELECT asset_id FROM faces WHERE person_id = ?1)
             ORDER BY COALESCE(a.taken_at_ms, a.modified_at_ms) DESC, a.id DESC",
        )?;
        let rows = stmt.query_map([person_id], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// A person's faces, best first (for reviewing wrong matches).
    pub fn person_faces(&self, person_id: i64) -> Result<Vec<FaceRef>> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "{FACE_REF_SELECT} WHERE f.person_id = ?1 ORDER BY f.quality DESC, f.id"
        ))?;
        let rows = stmt.query_map([person_id], face_ref_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Faces on one photo, left to right, with who they are.
    pub fn asset_faces(&self, key: &str) -> Result<Vec<AssetFace>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT f.id, a.key, a.uri, a.modified_at_ms, f.x, f.y, f.w, f.h, f.quality, f.person_id, p.name
             FROM faces f JOIN assets a ON a.id = f.asset_id LEFT JOIN persons p ON p.id = f.person_id
             WHERE a.key = ?1 ORDER BY f.x",
        )?;
        let rows = stmt.query_map([key], |r| {
            Ok(AssetFace { face: face_ref_row(r)?, person_id: r.get(9)?, person_name: r.get(10)? })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Set or clear (empty/None) a person's name.
    pub fn rename_person(&mut self, person_id: i64, name: Option<&str>) -> Result<()> {
        let name = name.map(str::trim).filter(|n| !n.is_empty());
        let n = self.conn.execute("UPDATE persons SET name = ?2 WHERE id = ?1", params![person_id, name])?;
        if n == 0 { Err(Error::UnknownPerson(person_id)) } else { Ok(()) }
    }

    pub fn set_person_hidden(&mut self, person_id: i64, hidden: bool) -> Result<()> {
        let n = self.conn.execute("UPDATE persons SET hidden = ?2 WHERE id = ?1", params![person_id, hidden])?;
        if n == 0 { Err(Error::UnknownPerson(person_id)) } else { Ok(()) }
    }

    /// Move all of `other`'s faces into `keep` and delete `other`. `keep`
    /// takes `other`'s name if it has none.
    pub fn merge_people(&mut self, keep: i64, other: i64) -> Result<()> {
        if keep == other {
            return Ok(());
        }
        let tx = self.conn.transaction()?;
        for id in [keep, other] {
            if !person_exists(&tx, id)? {
                return Err(Error::UnknownPerson(id));
            }
        }
        tx.execute("UPDATE faces SET person_id = ?1 WHERE person_id = ?2", [keep, other])?;
        tx.execute(
            "INSERT OR IGNORE INTO face_rejections (face_id, person_id)
             SELECT face_id, ?1 FROM face_rejections WHERE person_id = ?2",
            [keep, other],
        )?;
        // The user just said these faces belong together.
        tx.execute(
            "DELETE FROM face_rejections WHERE person_id = ?1
             AND face_id IN (SELECT id FROM faces WHERE person_id = ?1)",
            [keep],
        )?;
        tx.execute(
            "UPDATE persons SET name = COALESCE(name, (SELECT name FROM persons WHERE id = ?2)) WHERE id = ?1",
            [keep, other],
        )?;
        tx.execute("DELETE FROM persons WHERE id = ?1", [other])?;
        pick_covers(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// "Not this person": take the face out of its person and never put it
    /// back there automatically.
    pub fn remove_face_from_person(&mut self, face_id: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        let person: Option<i64> = tx
            .query_row("SELECT person_id FROM faces WHERE id = ?1", [face_id], |r| r.get(0))
            .optional()?
            .ok_or(Error::UnknownFace(face_id))?;
        if let Some(p) = person {
            tx.execute("INSERT OR IGNORE INTO face_rejections (face_id, person_id) VALUES (?1, ?2)", [face_id, p])?;
            tx.execute("UPDATE faces SET person_id = NULL, by_user = 0 WHERE id = ?1", [face_id])?;
            pick_covers(&tx)?;
            drop_empty_people(&tx)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// "This is X": put a face into a person by hand.
    pub fn assign_face(&mut self, face_id: i64, person_id: i64) -> Result<()> {
        let tx = self.conn.transaction()?;
        if !person_exists(&tx, person_id)? {
            return Err(Error::UnknownPerson(person_id));
        }
        let n = tx.execute("UPDATE faces SET person_id = ?2, by_user = 1 WHERE id = ?1", [face_id, person_id])?;
        if n == 0 {
            return Err(Error::UnknownFace(face_id));
        }
        tx.execute("DELETE FROM face_rejections WHERE face_id = ?1 AND person_id = ?2", [face_id, person_id])?;
        pick_covers(&tx)?;
        drop_empty_people(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Group faces without a person (see the module docs).
    pub fn cluster_faces(&mut self, model: &str, p: &ClusterParams) -> Result<ClusterStats> {
        struct F {
            id: i64,
            person: Option<i64>,
            quality: f32,
            emb: Vec<f32>,
        }
        let tx = self.conn.transaction()?;
        let faces: Vec<F> = {
            let mut stmt = tx.prepare("SELECT id, person_id, quality, embedding FROM faces WHERE model = ?1 ORDER BY id")?;
            let rows = stmt.query_map([model], |r| {
                Ok(F { id: r.get(0)?, person: r.get(1)?, quality: r.get(2)?, emb: blob_f32(&r.get::<_, Vec<u8>>(3)?) })
            })?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let rejected: HashSet<(i64, i64)> = {
            let mut stmt = tx.prepare("SELECT face_id, person_id FROM face_rejections")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut members: BTreeMap<i64, Vec<usize>> = BTreeMap::new();
        let mut unassigned: Vec<usize> = Vec::new();
        for (i, f) in faces.iter().enumerate() {
            match f.person {
                Some(pid) => members.entry(pid).or_default().push(i),
                None => unassigned.push(i),
            }
        }
        unassigned.sort_by(|&a, &b| faces[b].quality.total_cmp(&faces[a].quality));

        let mut stats = ClusterStats::default();
        let mut set_person = tx.prepare_cached("UPDATE faces SET person_id = ?2 WHERE id = ?1")?;

        // Phase 1: attach to existing people.
        let mut remaining = Vec::new();
        for &i in &unassigned {
            let f = &faces[i];
            let threshold = if f.quality >= p.min_quality { p.attach_threshold } else { p.attach_threshold + 0.1 };
            let mut best: Option<(i64, f32)> = None;
            for (&pid, idxs) in &members {
                if rejected.contains(&(f.id, pid)) {
                    continue;
                }
                let mut sims: Vec<f32> = idxs.iter().map(|&j| dot(&f.emb, &faces[j].emb)).collect();
                sims.sort_by(|a, b| b.total_cmp(a));
                let top = &sims[..sims.len().min(3)];
                let score = top.iter().sum::<f32>() / top.len() as f32;
                if score >= threshold && best.is_none_or(|(_, b)| score > b) {
                    best = Some((pid, score));
                }
            }
            match best {
                Some((pid, _)) => {
                    set_person.execute([f.id, pid])?;
                    members.get_mut(&pid).expect("person exists").push(i);
                    stats.attached += 1;
                }
                None => remaining.push(i),
            }
        }

        // Phase 2: DBSCAN over the remaining good faces.
        let cand: Vec<usize> = remaining.iter().copied().filter(|&i| faces[i].quality >= p.min_quality).collect();
        let n = cand.len();
        let min_neighbours = p.min_cluster_size.saturating_sub(1).max(1);
        let mut count = vec![0usize; n];
        for a in 0..n {
            for b in a + 1..n {
                if dot(&faces[cand[a]].emb, &faces[cand[b]].emb) >= p.link_threshold {
                    count[a] += 1;
                    count[b] += 1;
                }
            }
        }
        let core: Vec<bool> = count.iter().map(|&c| c >= min_neighbours).collect();
        let mut uf = UnionFind::new(n);
        let mut border: Vec<Option<(usize, f32)>> = vec![None; n];
        for a in 0..n {
            for b in a + 1..n {
                if !(core[a] || core[b]) {
                    continue;
                }
                let s = dot(&faces[cand[a]].emb, &faces[cand[b]].emb);
                if s < p.link_threshold {
                    continue;
                }
                match (core[a], core[b]) {
                    (true, true) => uf.union(a, b),
                    (true, false) if border[b].is_none_or(|(_, bs)| s > bs) => border[b] = Some((a, s)),
                    (false, true) if border[a].is_none_or(|(_, bs)| s > bs) => border[a] = Some((b, s)),
                    _ => {}
                }
            }
        }
        let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
        for a in 0..n {
            let anchor = if core[a] { Some(a) } else { border[a].map(|(c, _)| c) };
            if let Some(c) = anchor {
                groups.entry(uf.find(c)).or_default().push(a);
            }
        }
        let created = now_ms();
        for group in groups.values().filter(|g| g.len() >= p.min_cluster_size) {
            tx.execute("INSERT INTO persons (created_at_ms) VALUES (?1)", [created])?;
            let pid = tx.last_insert_rowid();
            for &a in group {
                set_person.execute([faces[cand[a]].id, pid])?;
            }
            stats.new_people += 1;
            stats.new_people_faces += group.len() as u64;
        }
        drop(set_person);

        pick_covers(&tx)?;
        drop_empty_people(&tx)?;
        stats.unassigned = tx.query_row(
            "SELECT COUNT(*) FROM faces WHERE model = ?1 AND person_id IS NULL",
            [model],
            |r| r.get::<_, i64>(0),
        )? as u64;
        stats.people = tx.query_row(
            "SELECT COUNT(DISTINCT person_id) FROM faces WHERE person_id IS NOT NULL",
            [],
            |r| r.get::<_, i64>(0),
        )? as u64;
        tx.commit()?;
        Ok(stats)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{MediaItem, MediaKind};

    const MODEL: &str = "test-model";

    /// Tiny deterministic RNG (xorshift) so tests need no extra crates.
    struct Rng(u64);
    impl Rng {
        fn next_f32(&mut self) -> f32 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 40) as f32 / (1u64 << 24) as f32
        }
        fn gauss(&mut self) -> f32 {
            let (u1, u2) = (self.next_f32().max(1e-7), self.next_f32());
            (-2.0 * u1.ln()).sqrt() * (2.0 * std::f32::consts::PI * u2).cos()
        }
        fn unit(&mut self) -> Vec<f32> {
            let mut v: Vec<f32> = (0..128).map(|_| self.gauss()).collect();
            let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
            v.iter_mut().for_each(|x| *x /= n);
            v
        }
        /// A face of the person with this centre: same-person similarity ~0.7.
        fn face_of(&mut self, centre: &[f32]) -> Vec<f32> {
            let mut v: Vec<f32> = centre.iter().map(|c| c + 0.058 * self.gauss()).collect();
            let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
            v.iter_mut().for_each(|x| *x /= n);
            v
        }
    }

    fn photo(key: &str, taken: i64) -> MediaItem {
        MediaItem {
            key: key.into(),
            uri: format!("content://media/{key}"),
            kind: MediaKind::Image,
            mime: Some("image/jpeg".into()),
            size_bytes: 1000,
            width: None,
            height: None,
            taken_at_ms: Some(taken),
            modified_at_ms: taken,
            duration_ms: None,
            album: None,
            favorite: false,
        }
    }

    fn face(emb: Vec<f32>, quality: f32) -> NewFace {
        NewFace {
            x: 0.4,
            y: 0.3,
            w: 0.2,
            h: 0.25,
            landmarks: [[0.45, 0.4], [0.55, 0.4], [0.5, 0.45], [0.46, 0.5], [0.54, 0.5]],
            score: 0.9,
            quality,
            embedding: emb,
        }
    }

    /// Library with one photo per face; returns face ids per photo key.
    fn library_with(photos: &[(&str, Vec<NewFace>)]) -> (Library, BTreeMap<String, Vec<i64>>) {
        let mut lib = Library::open_in_memory().unwrap();
        let sync = lib.begin_sync().unwrap();
        let items: Vec<MediaItem> = photos.iter().enumerate().map(|(i, (k, _))| photo(k, 1000 + i as i64)).collect();
        lib.apply_batch(sync, &items).unwrap();
        lib.finish_sync(sync).unwrap();
        let mut ids = BTreeMap::new();
        for (k, faces) in photos {
            ids.insert(k.to_string(), lib.store_faces(k, MODEL, faces).unwrap());
        }
        (lib, ids)
    }

    fn person_of(lib: &Library, face_id: i64) -> Option<i64> {
        lib.conn.query_row("SELECT person_id FROM faces WHERE id = ?1", [face_id], |r| r.get(0)).unwrap()
    }

    #[test]
    fn first_run_groups_people_and_leaves_strangers_alone() {
        let mut rng = Rng(42);
        let (a, b, c) = (rng.unit(), rng.unit(), rng.unit());
        let mut photos = Vec::new();
        for i in 0..5 {
            photos.push((format!("a{i}"), vec![face(rng.face_of(&a), 0.9)]));
        }
        for i in 0..4 {
            photos.push((format!("b{i}"), vec![face(rng.face_of(&b), 0.9)]));
        }
        for i in 0..3 {
            photos.push((format!("c{i}"), vec![face(rng.face_of(&c), 0.9)]));
        }
        photos.push(("stranger1".into(), vec![face(rng.unit(), 0.9)]));
        photos.push(("stranger2".into(), vec![face(rng.unit(), 0.9)]));
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, ids) = library_with(&refs);

        let st = lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        assert_eq!(st.new_people, 3, "{st:?}");
        assert_eq!(st.new_people_faces, 12);
        assert_eq!(st.unassigned, 2);
        assert_eq!(st.people, 3);

        // Each synthetic person ended up in exactly one person, and different
        // people were not mixed.
        let pa = person_of(&lib, ids["a0"][0]).unwrap();
        let pb = person_of(&lib, ids["b0"][0]).unwrap();
        let pc = person_of(&lib, ids["c0"][0]).unwrap();
        assert!(pa != pb && pb != pc && pa != pc);
        for i in 0..5 {
            assert_eq!(person_of(&lib, ids[&format!("a{i}")][0]), Some(pa));
        }
        assert_eq!(person_of(&lib, ids["stranger1"][0]), None);

        let people = lib.people(false).unwrap();
        assert_eq!(people.iter().map(|p| p.photo_count).collect::<Vec<_>>(), vec![5, 4, 3]);
        assert!(people.iter().all(|p| p.cover.is_some() && p.name.is_none()));

        // Running again changes nothing.
        let again = lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        assert_eq!((again.attached, again.new_people), (0, 0));
    }

    #[test]
    fn new_photos_join_existing_people() {
        let mut rng = Rng(7);
        let a = rng.unit();
        let photos: Vec<(String, Vec<NewFace>)> =
            (0..4).map(|i| (format!("a{i}"), vec![face(rng.face_of(&a), 0.9)])).collect();
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, ids) = library_with(&refs);
        lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        let pa = person_of(&lib, ids["a0"][0]).unwrap();
        lib.rename_person(pa, Some("Asha")).unwrap();

        // Two new photos of the same person arrive.
        let sync = lib.begin_sync().unwrap();
        let mut items: Vec<MediaItem> = (0..4).map(|i| photo(&format!("a{i}"), 1000 + i)).collect();
        items.push(photo("new1", 5000));
        items.push(photo("new2", 6000));
        lib.apply_batch(sync, &items).unwrap();
        lib.finish_sync(sync).unwrap();
        assert_eq!(lib.pending_face_jobs(MODEL, 10).unwrap().iter().map(|j| j.key.as_str()).collect::<Vec<_>>(), vec!["new2", "new1"]);
        let n1 = lib.store_faces("new1", MODEL, &[face(rng.face_of(&a), 0.9)]).unwrap();
        let n2 = lib.store_faces("new2", MODEL, &[face(rng.face_of(&a), 0.2)]).unwrap(); // blurry

        let st = lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        assert_eq!(st.attached, 2, "{st:?}");
        assert_eq!(st.new_people, 0);
        assert_eq!(person_of(&lib, n1[0]), Some(pa));
        assert_eq!(person_of(&lib, n2[0]), Some(pa));
        let people = lib.people(false).unwrap();
        assert_eq!(people.len(), 1);
        assert_eq!(people[0].name.as_deref(), Some("Asha"));
        assert_eq!(lib.person_asset_keys(pa).unwrap()[..2], ["new2".to_string(), "new1".to_string()]);
    }

    #[test]
    fn low_quality_faces_never_start_a_person() {
        let mut rng = Rng(3);
        let d = rng.unit();
        let photos: Vec<(String, Vec<NewFace>)> =
            (0..5).map(|i| (format!("d{i}"), vec![face(rng.face_of(&d), 0.1)])).collect();
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, _) = library_with(&refs);
        let st = lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        assert_eq!((st.new_people, st.unassigned), (0, 5));
    }

    #[test]
    fn not_this_person_sticks() {
        let mut rng = Rng(11);
        let a = rng.unit();
        let photos: Vec<(String, Vec<NewFace>)> =
            (0..5).map(|i| (format!("a{i}"), vec![face(rng.face_of(&a), 0.9)])).collect();
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, ids) = library_with(&refs);
        lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        let wrong = ids["a3"][0];
        let pa = person_of(&lib, wrong).unwrap();

        lib.remove_face_from_person(wrong).unwrap();
        assert_eq!(person_of(&lib, wrong), None);
        let st = lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        assert_eq!(st.attached, 0, "rejected face must not come back");
        assert_eq!(person_of(&lib, wrong), None);
        assert_eq!(lib.person_faces(pa).unwrap().len(), 4);

        // The user can still put it back by hand.
        lib.assign_face(wrong, pa).unwrap();
        assert_eq!(person_of(&lib, wrong), Some(pa));
    }

    #[test]
    fn merge_rename_hide() {
        let mut rng = Rng(5);
        let (a, b) = (rng.unit(), rng.unit());
        let mut photos: Vec<(String, Vec<NewFace>)> = Vec::new();
        for i in 0..3 {
            photos.push((format!("a{i}"), vec![face(rng.face_of(&a), 0.9)]));
            photos.push((format!("b{i}"), vec![face(rng.face_of(&b), 0.9)]));
        }
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, ids) = library_with(&refs);
        lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        let (pa, pb) = (person_of(&lib, ids["a0"][0]).unwrap(), person_of(&lib, ids["b0"][0]).unwrap());

        lib.rename_person(pb, Some("  Ravi ")).unwrap();
        lib.merge_people(pa, pb).unwrap();
        let people = lib.people(false).unwrap();
        assert_eq!(people.len(), 1);
        assert_eq!(people[0].id, pa);
        assert_eq!(people[0].name.as_deref(), Some("Ravi")); // took the other's name, trimmed
        assert_eq!(people[0].photo_count, 6);
        assert!(matches!(lib.rename_person(pb, Some("x")), Err(Error::UnknownPerson(_))));

        lib.rename_person(pa, Some("")).unwrap();
        assert_eq!(lib.people(false).unwrap()[0].name, None);
        lib.set_person_hidden(pa, true).unwrap();
        assert!(lib.people(false).unwrap().is_empty());
        assert_eq!(lib.people(true).unwrap().len(), 1);
        assert_eq!(lib.face_stats(MODEL).unwrap().people, 0);
    }

    #[test]
    fn edited_or_deleted_photos_drop_their_faces() {
        let mut rng = Rng(9);
        let a = rng.unit();
        let photos: Vec<(String, Vec<NewFace>)> =
            (0..3).map(|i| (format!("a{i}"), vec![face(rng.face_of(&a), 0.9)])).collect();
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, _) = library_with(&refs);
        lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        assert_eq!(lib.face_stats(MODEL).unwrap().faces, 3);

        // a0 edited (new size), a1 deleted, a2 unchanged.
        let sync = lib.begin_sync().unwrap();
        let mut edited = photo("a0", 1000);
        edited.size_bytes = 2000;
        lib.apply_batch(sync, &[edited, photo("a2", 1002)]).unwrap();
        lib.finish_sync(sync).unwrap();

        let st = lib.face_stats(MODEL).unwrap();
        assert_eq!(st.faces, 1);
        assert_eq!(st.photos, 2);
        assert_eq!(st.photos_scanned, 1);
        assert_eq!(lib.pending_face_jobs(MODEL, 10).unwrap()[0].key, "a0");
        // The person kept its one remaining face and a valid cover.
        let people = lib.people(false).unwrap();
        assert_eq!(people.len(), 1);
        assert_eq!(people[0].cover.as_ref().unwrap().asset_key, "a2");
    }

    #[test]
    fn new_model_means_rescan_and_old_faces_are_not_mixed() {
        let mut rng = Rng(13);
        let a = rng.unit();
        let (lib, _) = library_with(&[("a0", vec![face(rng.face_of(&a), 0.9)])]);
        assert!(lib.pending_face_jobs(MODEL, 10).unwrap().is_empty());
        assert_eq!(lib.pending_face_jobs("model-v2", 10).unwrap().len(), 1);
        assert_eq!(lib.face_stats("model-v2").unwrap().faces, 0);
    }

    #[test]
    fn failed_photos_are_skipped_and_counted() {
        let (mut lib, _) = library_with(&[("bad", vec![])]);
        lib.conn.execute("UPDATE assets SET faces_model = NULL", []).unwrap();
        lib.mark_faces_failed("bad").unwrap();
        assert!(lib.pending_face_jobs(MODEL, 10).unwrap().is_empty());
        assert_eq!(lib.face_stats(MODEL).unwrap().photos_failed, 1);
        assert!(matches!(lib.store_faces("missing", MODEL, &[]), Err(Error::UnknownAsset(_))));
    }

    #[test]
    fn asset_faces_lists_people_left_to_right() {
        let mut rng = Rng(21);
        let a = rng.unit();
        let mut photos: Vec<(String, Vec<NewFace>)> =
            (0..3).map(|i| (format!("a{i}"), vec![face(rng.face_of(&a), 0.9)])).collect();
        let mut right = face(rng.unit(), 0.9);
        right.x = 0.8;
        let mut left = face(rng.face_of(&a), 0.9);
        left.x = 0.1;
        photos.push(("group".into(), vec![right, left]));
        let refs: Vec<(&str, Vec<NewFace>)> = photos.iter().map(|(k, f)| (k.as_str(), f.clone())).collect();
        let (mut lib, _) = library_with(&refs);
        lib.cluster_faces(MODEL, &ClusterParams::default()).unwrap();
        let pa = lib.people(false).unwrap()[0].id;
        lib.rename_person(pa, Some("Asha")).unwrap();

        let faces = lib.asset_faces("group").unwrap();
        assert_eq!(faces.len(), 2);
        assert_eq!(faces[0].person_name.as_deref(), Some("Asha"));
        assert_eq!(faces[1].person_id, None);
    }
}
