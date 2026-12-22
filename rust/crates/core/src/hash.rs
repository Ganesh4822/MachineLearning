use std::fmt;
use std::fs::File;
use std::io::{self, Read};
use std::path::Path;

/// BLAKE3 hash of a file's full contents. Two files with the same hash are
/// byte-identical copies.
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ContentHash(pub [u8; 32]);

impl ContentHash {
    pub fn to_hex(&self) -> String {
        blake3::Hash::from_bytes(self.0).to_hex().to_string()
    }

    pub(crate) fn from_slice(b: &[u8]) -> Option<Self> {
        <[u8; 32]>::try_from(b).ok().map(ContentHash)
    }
}

impl fmt::Debug for ContentHash {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "ContentHash({})", &self.to_hex()[..16])
    }
}

/// Hash everything readable from `reader`. Returns the hash and the number of
/// bytes read.
pub fn hash_reader<R: Read>(mut reader: R) -> io::Result<(ContentHash, u64)> {
    let mut hasher = blake3::Hasher::new();
    let mut buf = vec![0u8; 256 * 1024];
    let mut total = 0u64;
    loop {
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        };
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    Ok((ContentHash(*hasher.finalize().as_bytes()), total))
}

pub fn hash_file(path: &Path) -> io::Result<(ContentHash, u64)> {
    hash_reader(File::open(path)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_bytes_same_hash() {
        let (a, na) = hash_reader(&b"hello gallery"[..]).unwrap();
        let (b, _) = hash_reader(&b"hello gallery"[..]).unwrap();
        let (c, _) = hash_reader(&b"hello gallery!"[..]).unwrap();
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert_eq!(na, 13);
        assert_eq!(a.to_hex().len(), 64);
    }

    #[test]
    fn large_input_matches_one_shot() {
        let data: Vec<u8> = (0..1_000_000u32).map(|i| (i % 251) as u8).collect();
        let (streamed, n) = hash_reader(&data[..]).unwrap();
        assert_eq!(n, data.len() as u64);
        assert_eq!(streamed.0, *blake3::hash(&data).as_bytes());
    }
}
