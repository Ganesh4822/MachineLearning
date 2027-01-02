//! Minimal date handling for EXIF timestamps, to avoid a full date library.

/// Days since 1970-01-01 for a proleptic Gregorian date
/// (Howard Hinnant's `days_from_civil`).
pub(crate) fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = m as i64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Parse an EXIF date like `2024:07:15 18:30:05` into milliseconds since the
/// epoch. EXIF dates carry no time zone; `offset` (`+05:30`, from the
/// `OffsetTime*` tags) is applied when present, otherwise the time is taken
/// as UTC, which matches how Android's MediaStore treats it.
pub(crate) fn parse_exif_datetime(s: &str, offset: Option<&str>) -> Option<i64> {
    let s = s.trim().trim_end_matches('\0');
    let b = s.as_bytes();
    if b.len() < 19 {
        return None;
    }
    let num = |r: std::ops::Range<usize>| -> Option<i64> { s.get(r)?.trim().parse().ok() };
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, se) = (num(11..13)?, num(14..16)?, num(17..19)?);
    if y < 1900 || !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None; // also rejects the common "0000:00:00 00:00:00" placeholder
    }
    let days = days_from_civil(y, mo as u32, d as u32);
    let mut secs = days * 86_400 + h * 3600 + mi * 60 + se;
    if let Some(off) = offset.and_then(parse_offset) {
        secs -= off;
    }
    Some(secs * 1000)
}

/// `+05:30` -> 19800 seconds.
fn parse_offset(s: &str) -> Option<i64> {
    let s = s.trim().trim_end_matches('\0');
    let (sign, rest) = match s.as_bytes().first()? {
        b'+' => (1, &s[1..]),
        b'-' => (-1, &s[1..]),
        _ => return None,
    };
    let (h, m) = rest.split_once(':')?;
    let (h, m): (i64, i64) = (h.parse().ok()?, m.parse().ok()?);
    if h > 14 || m > 59 {
        return None;
    }
    Some(sign * (h * 3600 + m * 60))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_and_known_dates() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2000, 3, 1), 11_017);
        assert_eq!(parse_exif_datetime("1970:01:01 00:00:00", None), Some(0));
        // 2024-07-15T18:30:05Z
        assert_eq!(parse_exif_datetime("2024:07:15 18:30:05", None), Some(1_721_068_205_000));
    }

    #[test]
    fn offset_is_applied() {
        // 18:30 in India (+05:30) is 13:00 UTC.
        assert_eq!(
            parse_exif_datetime("2024:07:15 18:30:05", Some("+05:30")),
            parse_exif_datetime("2024:07:15 13:00:05", None)
        );
    }

    #[test]
    fn rejects_placeholders_and_garbage() {
        assert_eq!(parse_exif_datetime("0000:00:00 00:00:00", None), None);
        assert_eq!(parse_exif_datetime("    :  :     :  :  ", None), None);
        assert_eq!(parse_exif_datetime("2024", None), None);
    }
}
