use chardetng::EncodingDetector;
use encoding_rs::{Encoding, GB18030, GBK, UTF_16BE, UTF_16LE, UTF_8};

pub struct DecodedText {
    pub text: String,
    pub encoding: String,
    pub line_ending: String,
}

fn detect_line_ending(text: &str) -> String {
    if text.contains("\r\n") {
        "CRLF".to_string()
    } else if text.contains('\n') {
        "LF".to_string()
    } else {
        "CRLF".to_string()
    }
}

fn normalize_newlines_to_lf(text: &str) -> String {
    text.replace("\r\n", "\n")
}

fn resolve_encoding_label(label: &str) -> (&'static Encoding, &'static str, bool) {
    match label.to_uppercase().as_str() {
        "UTF-8-BOM" | "UTF-8 WITH BOM" => (UTF_8, "UTF-8-BOM", true),
        "UTF-8" | "UTF8" => (UTF_8, "UTF-8", false),
        "GB18030" => (GB18030, "GB18030", false),
        "GBK" | "GB2312" => (GBK, "GBK", false),
        "UTF-16LE" => (UTF_16LE, "UTF-16LE", true),
        "UTF-16BE" => (UTF_16BE, "UTF-16BE", true),
        other => {
            if let Some(enc) = Encoding::for_label(other.as_bytes()) {
                (enc, enc.name(), false)
            } else {
                (UTF_8, "UTF-8", false)
            }
        }
    }
}

pub fn decode_bytes(bytes: &[u8], force_encoding: Option<&str>) -> DecodedText {
    if let Some(label) = force_encoding {
        let (enc, canonical, has_bom) = resolve_encoding_label(label);
        let slice = if has_bom && enc == UTF_8 && bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
            &bytes[3..]
        } else if enc == UTF_16LE && bytes.starts_with(&[0xFF, 0xFE]) {
            &bytes[2..]
        } else if enc == UTF_16BE && bytes.starts_with(&[0xFE, 0xFF]) {
            &bytes[2..]
        } else {
            bytes
        };
        let (cow, _, _) = enc.decode(slice);
        let le = detect_line_ending(&cow);
        return DecodedText {
            text: normalize_newlines_to_lf(&cow),
            encoding: canonical.to_string(),
            line_ending: le,
        };
    }

    // 1. BOM checks
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (cow, _, _) = UTF_8.decode(&bytes[3..]);
        let le = detect_line_ending(&cow);
        return DecodedText {
            text: normalize_newlines_to_lf(&cow),
            encoding: "UTF-8-BOM".to_string(),
            line_ending: le,
        };
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (cow, _, _) = UTF_16LE.decode(&bytes[2..]);
        let le = detect_line_ending(&cow);
        return DecodedText {
            text: normalize_newlines_to_lf(&cow),
            encoding: "UTF-16LE".to_string(),
            line_ending: le,
        };
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (cow, _, _) = UTF_16BE.decode(&bytes[2..]);
        let le = detect_line_ending(&cow);
        return DecodedText {
            text: normalize_newlines_to_lf(&cow),
            encoding: "UTF-16BE".to_string(),
            line_ending: le,
        };
    }

    // 2. Strict UTF-8 check first (prevents short Chinese text false positives)
    if let Ok(utf8_str) = std::str::from_utf8(bytes) {
        let le = detect_line_ending(utf8_str);
        return DecodedText {
            text: normalize_newlines_to_lf(utf8_str),
            encoding: "UTF-8".to_string(),
            line_ending: le,
        };
    }

    // 3. Fallback to chardetng with Chinese/GB18030 preference
    let mut detector = EncodingDetector::new();
    let sample_len = bytes.len().min(65536);
    detector.feed(&bytes[..sample_len], sample_len == bytes.len());
    let detected = detector.guess(None, true);

    let (enc, label) = if detected == GBK || detected == GB18030 {
        (GB18030, "GB18030")
    } else {
        (detected, detected.name())
    };

    let (cow, _, _) = enc.decode(bytes);
    let le = detect_line_ending(&cow);
    DecodedText {
        text: normalize_newlines_to_lf(&cow),
        encoding: label.to_string(),
        line_ending: le,
    }
}

pub fn encode_text(text: &str, encoding: &str, line_ending: &str) -> Vec<u8> {
    let normalized = normalize_newlines_to_lf(text);
    let with_le = if line_ending.eq_ignore_ascii_case("CRLF") {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    };

    let (enc, canonical, _) = resolve_encoding_label(encoding);
    match canonical {
        "UTF-8-BOM" => {
            let mut out = Vec::with_capacity(with_le.len() + 3);
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(with_le.as_bytes());
            out
        }
        "UTF-16LE" => {
            let mut out = Vec::with_capacity(with_le.len() * 2 + 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for unit in with_le.encode_utf16() {
                out.extend_from_slice(&unit.to_le_bytes());
            }
            out
        }
        "UTF-16BE" => {
            let mut out = Vec::with_capacity(with_le.len() * 2 + 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for unit in with_le.encode_utf16() {
                out.extend_from_slice(&unit.to_be_bytes());
            }
            out
        }
        _ => {
            let (cow, _, _) = enc.encode(&with_le);
            cow.into_owned()
        }
    }
}
