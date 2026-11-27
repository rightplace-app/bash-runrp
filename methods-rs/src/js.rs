//! JavaScript semantics the TypeScript relied on: `String.prototype.trim`
//! and `\s`, UTF-16 lengths and slices, own-key order of plain objects,
//! `node:path` (posix) `normalize`/`join`/`isAbsolute`, and
//! `Date.prototype.toISOString`.

use serde_json::{Map, Value};

/// ECMAScript WhiteSpace and LineTerminator (`\s`, `trim`).
pub fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

pub fn trim(text: &str) -> &str {
    text.trim_matches(is_js_space)
}

/// `.length` of a JS string.
pub fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// `text.slice(0, units)` in UTF-16 code units. A surrogate pair cut in the
/// middle is left out (Rust strings cannot hold a lone surrogate).
pub fn utf16_head(text: &str, units: usize) -> &str {
    let mut used = 0;
    for (index, c) in text.char_indices() {
        let next = used + c.len_utf16();
        if next > units {
            return &text[..index];
        }
        used = next;
    }
    text
}

/// An array index key (`"0"`, `"17"`, below 2^32 - 1): JavaScript lists
/// these first, ascending, then the other keys in insertion order.
fn array_index(key: &str) -> Option<u64> {
    if key.is_empty() || key.len() > 10 || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    key.parse::<u64>().ok().filter(|n| *n < u32::MAX as u64)
}

/// Re-order a map's keys as a JavaScript object would enumerate them.
pub fn js_order(map: Map<String, Value>) -> Map<String, Value> {
    let mut indexed: Vec<(u64, String, Value)> = Vec::new();
    let mut named: Vec<(String, Value)> = Vec::new();
    for (key, value) in map {
        match array_index(&key) {
            Some(n) => indexed.push((n, key, value)),
            None => named.push((key, value)),
        }
    }
    indexed.sort_by_key(|(n, _, _)| *n);
    indexed.into_iter().map(|(_, k, v)| (k, v)).chain(named).collect()
}

// ── node:path (posix) ────────────────────────────────────────────────

pub fn is_absolute(path: &str) -> bool {
    path.starts_with('/')
}

fn normalize_string(path: &str, allow_above_root: bool) -> String {
    let mut res = String::new();
    let mut last_segment_length: isize = 0;
    let mut last_slash: isize = -1;
    let mut dots: isize = 0;
    let bytes = path.as_bytes();
    let mut i: isize = 0;
    while i <= bytes.len() as isize {
        let code = if (i as usize) < bytes.len() { bytes[i as usize] } else { b'/' };
        if code == b'/' {
            if last_slash == i - 1 || dots == 1 {
                // NOOP
            } else if dots == 2 {
                if res.len() < 2 || last_segment_length != 2 || !res.ends_with("..") {
                    if res.len() > 2 {
                        match res.rfind('/') {
                            None => {
                                res.clear();
                                last_segment_length = 0;
                            }
                            Some(index) => {
                                res.truncate(index);
                                last_segment_length = res.len() as isize - 1 - res.rfind('/').map(|x| x as isize).unwrap_or(-1);
                            }
                        }
                        last_slash = i;
                        dots = 0;
                        i += 1;
                        continue;
                    } else if !res.is_empty() {
                        res.clear();
                        last_segment_length = 0;
                        last_slash = i;
                        dots = 0;
                        i += 1;
                        continue;
                    }
                }
                if allow_above_root {
                    res.push_str(if res.is_empty() { ".." } else { "/.." });
                    last_segment_length = 2;
                }
            } else {
                let segment = &path[(last_slash + 1) as usize..i as usize];
                if res.is_empty() {
                    res.push_str(segment);
                } else {
                    res.push('/');
                    res.push_str(segment);
                }
                last_segment_length = i - last_slash - 1;
            }
            last_slash = i;
            dots = 0;
        } else if code == b'.' && dots != -1 {
            dots += 1;
        } else {
            dots = -1;
        }
        i += 1;
    }
    res
}

/// `path.posix.normalize`.
pub fn normalize(path: &str) -> String {
    if path.is_empty() {
        return ".".to_owned();
    }
    let absolute = path.starts_with('/');
    let trailing = path.ends_with('/');
    let mut out = normalize_string(path, !absolute);
    if out.is_empty() {
        if absolute {
            return "/".to_owned();
        }
        return if trailing { "./".to_owned() } else { ".".to_owned() };
    }
    if trailing {
        out.push('/');
    }
    if absolute {
        format!("/{out}")
    } else {
        out
    }
}

/// `path.posix.join`.
pub fn join(parts: &[&str]) -> String {
    let joined = parts.iter().filter(|part| !part.is_empty()).copied().collect::<Vec<_>>().join("/");
    if joined.is_empty() {
        return ".".to_owned();
    }
    normalize(&joined)
}

/// `path.posix.dirname`.
pub fn dirname(path: &str) -> String {
    if path.is_empty() {
        return ".".to_owned();
    }
    let bytes = path.as_bytes();
    let has_root = bytes[0] == b'/';
    let mut end: isize = -1;
    let mut matched_slash = true;
    let mut i = bytes.len() as isize - 1;
    while i >= 1 {
        if bytes[i as usize] == b'/' {
            if !matched_slash {
                end = i;
                break;
            }
        } else {
            matched_slash = false;
        }
        i -= 1;
    }
    if end == -1 {
        return if has_root { "/".to_owned() } else { ".".to_owned() };
    }
    if has_root && end == 1 {
        return "//".to_owned();
    }
    path[..end as usize].to_owned()
}

// ── Date ─────────────────────────────────────────────────────────────

/// `new Date(ms).toISOString()`; `None` where JavaScript throws
/// `RangeError: Invalid time value`.
pub fn iso_string(ms: f64) -> Option<String> {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        return None;
    }
    let ms = ms.trunc() as i64;
    let days = ms.div_euclid(86_400_000);
    let rem = ms.rem_euclid(86_400_000);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    if month <= 2 {
        year += 1;
    }
    let (h, m, s, milli) = (rem / 3_600_000, rem / 60_000 % 60, rem / 1000 % 60, rem % 1000);
    let year_text = if (0..=9999).contains(&year) {
        format!("{year:04}")
    } else if year < 0 {
        format!("-{:06}", -year)
    } else {
        format!("+{year:06}")
    };
    Some(format!("{year_text}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}.{milli:03}Z"))
}

/// `String(n)` for a JSON number.
pub fn number_text(value: &Value) -> String {
    if let Some(n) = value.as_i64() {
        return n.to_string();
    }
    if let Some(n) = value.as_u64() {
        return n.to_string();
    }
    match value.as_f64() {
        Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i128),
        Some(f) => f.to_string(),
        None => "null".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn posix_paths_match_node() {
        assert_eq!(normalize("/a//b/../c/./d/"), "/a/c/d/");
        assert_eq!(normalize("a/../../b"), "../b");
        assert_eq!(normalize(""), ".");
        assert_eq!(join(&["/proj", "scripts/../bin"]), "/proj/bin");
        assert_eq!(join(&["", "rel"]), "rel");
        assert_eq!(join(&["/p", ""]), "/p");
        assert_eq!(dirname("/a/b/c"), "/a/b");
        assert_eq!(dirname("/a"), "/");
        assert_eq!(dirname("rel"), ".");
    }

    #[test]
    fn iso_and_order() {
        assert_eq!(iso_string(1_700_000_000_000.0).unwrap(), "2023-11-14T22:13:20.000Z");
        assert_eq!(iso_string(0.0).unwrap(), "1970-01-01T00:00:00.000Z");
        let map: Map<String, Value> = serde_json::from_str(r#"{"b":1,"10":2,"a":3,"2":4}"#).unwrap();
        assert_eq!(js_order(map).keys().cloned().collect::<Vec<_>>(), ["2", "10", "b", "a"]);
        assert_eq!(utf16_head("a😀b", 2), "a");
        assert_eq!(utf16_len("a😀b"), 4);
        assert_eq!(trim("\u{FEFF} x \n"), "x");
    }
}
