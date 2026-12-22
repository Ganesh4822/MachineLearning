use std::io::{BufRead, Seek};

use exif::{In, Tag, Value};

use crate::time::parse_exif_datetime;

/// The EXIF fields the gallery cares about.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ExifInfo {
    pub taken_at_ms: Option<i64>,
    /// EXIF orientation 1..=8 (1 = upright).
    pub orientation: Option<u16>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub camera_make: Option<String>,
    pub camera_model: Option<String>,
}

/// Read EXIF from a JPEG, HEIF, PNG, WebP or TIFF container. Returns `None`
/// when the file has no readable EXIF (screenshots, videos, broken files).
pub fn read_exif<R: BufRead + Seek>(reader: &mut R) -> Option<ExifInfo> {
    let exif = exif::Reader::new().read_from_container(reader).ok()?;
    let ascii = |tag: Tag| -> Option<String> {
        match &exif.get_field(tag, In::PRIMARY)?.value {
            Value::Ascii(parts) => parts
                .first()
                .map(|p| String::from_utf8_lossy(p).trim().trim_end_matches('\0').to_string())
                .filter(|s| !s.is_empty()),
            _ => None,
        }
    };
    let uint = |tag: Tag| exif.get_field(tag, In::PRIMARY).and_then(|f| f.value.get_uint(0));

    let taken_at_ms = [
        (Tag::DateTimeOriginal, Tag::OffsetTimeOriginal),
        (Tag::DateTimeDigitized, Tag::OffsetTimeDigitized),
        (Tag::DateTime, Tag::OffsetTime),
    ]
    .iter()
    .find_map(|&(dt, off)| parse_exif_datetime(&ascii(dt)?, ascii(off).as_deref()));

    Some(ExifInfo {
        taken_at_ms,
        orientation: uint(Tag::Orientation).and_then(|o| u16::try_from(o).ok()),
        width: uint(Tag::PixelXDimension),
        height: uint(Tag::PixelYDimension),
        camera_make: ascii(Tag::Make),
        camera_model: ascii(Tag::Model),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn non_image_bytes_give_none() {
        assert_eq!(read_exif(&mut Cursor::new(b"not an image at all".to_vec())), None);
    }
}
