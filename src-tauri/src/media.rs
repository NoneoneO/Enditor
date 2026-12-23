use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs;
use std::path::Path;
use tauri::http::{Request, Response, StatusCode};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingImageItem {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOutlineItem {
    pub title: String,
    pub page: u32,
    pub level: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOutlineInfo {
    pub page_count: u32,
    pub items: Vec<PdfOutlineItem>,
}

pub fn is_image_ext(path: &Path) -> bool {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "ico" | "avif"
    )
}

pub fn guess_mime(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn query_param(query: &str, key: &str) -> Option<String> {
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next()?;
        let v = it.next().unwrap_or("");
        if k == key {
            return Some(percent_decode(v));
        }
    }
    None
}

fn build_response(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("Access-Control-Allow-Origin", "*")
        .header("Cache-Control", "private, max-age=60")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_protocol(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let uri = request.uri();
    let route = uri.path().trim_start_matches('/');
    let query = uri.query().unwrap_or("");

    let Some(raw_path) = query_param(query, "path") else {
        return build_response(
            StatusCode::BAD_REQUEST,
            "text/plain; charset=utf-8",
            b"missing path".to_vec(),
        );
    };

    let path = Path::new(&raw_path);
    if !path.is_file() {
        return build_response(
            StatusCode::NOT_FOUND,
            "text/plain; charset=utf-8",
            b"file not found".to_vec(),
        );
    }

    if route == "thumb" {
        let size = query_param(query, "size")
            .and_then(|s| s.parse::<i32>().ok())
            .unwrap_or(280)
            .clamp(64, 512);

        // SVG is tiny vector XML; render directly without rasterizing via Shell
        let is_svg = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| e.eq_ignore_ascii_case("svg"))
            .unwrap_or(false);

        if !is_svg {
            if let Some(bmp_bytes) = generate_windows_thumbnail_bmp(path, size) {
                return build_response(StatusCode::OK, "image/bmp", bmp_bytes);
            }
        }
    }

    match fs::read(path) {
        Ok(bytes) => build_response(StatusCode::OK, guess_mime(path), bytes),
        Err(e) => build_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "text/plain; charset=utf-8",
            e.to_string().into_bytes(),
        ),
    }
}

fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();
    loop {
        match (ai.peek(), bi.peek()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(&ac), Some(&bc)) => {
                if ac.is_ascii_digit() && bc.is_ascii_digit() {
                    let mut an: u128 = 0;
                    let mut alen = 0usize;
                    while let Some(&c) = ai.peek() {
                        if c.is_ascii_digit() {
                            an = an.saturating_mul(10).saturating_add((c as u8 - b'0') as u128);
                            alen += 1;
                            ai.next();
                        } else {
                            break;
                        }
                    }
                    let mut bn: u128 = 0;
                    let mut blen = 0usize;
                    while let Some(&c) = bi.peek() {
                        if c.is_ascii_digit() {
                            bn = bn.saturating_mul(10).saturating_add((c as u8 - b'0') as u128);
                            blen += 1;
                            bi.next();
                        } else {
                            break;
                        }
                    }
                    match an.cmp(&bn).then_with(|| alen.cmp(&blen)) {
                        Ordering::Equal => continue,
                        ord => return ord,
                    }
                } else {
                    let al = ac.to_ascii_lowercase();
                    let bl = bc.to_ascii_lowercase();
                    ai.next();
                    bi.next();
                    match al.cmp(&bl) {
                        Ordering::Equal => continue,
                        ord => return ord,
                    }
                }
            }
        }
    }
}

pub fn list_sibling_images(path: &str) -> Result<Vec<SiblingImageItem>, String> {
    let p = Path::new(path);
    let dir = if p.is_dir() {
        p
    } else {
        p.parent().ok_or_else(|| "无法获取图片所在目录".to_string())?
    };

    let entries = fs::read_dir(dir).map_err(|e| format!("读取目录失败: {}", e))?;
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let ep = entry.path();
        if !ep.is_file() || !is_image_ext(&ep) {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let meta = entry.metadata().ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let modified_ms = meta
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        items.push(SiblingImageItem {
            path: ep.to_string_lossy().to_string(),
            name,
            size,
            modified_ms,
        });
    }

    items.sort_by(|a, b| natural_cmp(&a.name, &b.name));
    Ok(items)
}

/// Lightweight PDF page-count & outline extractor (handles uncompressed PDF outlines and page counts).
pub fn extract_pdf_outline(path: &str) -> Result<PdfOutlineInfo, String> {
    let data = fs::read(path).map_err(|e| format!("读取 PDF 失败: {}", e))?;
    let text = String::from_utf8_lossy(&data);

    // Estimate page count: look for /Type /Pages ... /Count N (take maximum /Count found)
    let mut max_count: u32 = 0;
    let bytes = data.as_slice();
    let mut pos = 0;
    while let Some(idx) = find_subslice(&bytes[pos..], b"/Count") {
        let start = pos + idx + 6;
        let mut i = start;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let num_start = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i > num_start {
            if let Ok(n) = std::str::from_utf8(&bytes[num_start..i]).unwrap_or("").parse::<u32>() {
                if n > max_count && n < 50_000 {
                    max_count = n;
                }
            }
        }
        pos = start;
    }

    // Fallback: count individual /Type /Page occurrences (excluding /Type /Pages)
    if max_count == 0 {
        let mut pages = 0u32;
        let mut p = 0;
        while let Some(idx) = find_subslice(&bytes[p..], b"/Type") {
            let mut i = p + idx + 5;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if bytes[i..].starts_with(b"/Page") {
                let after = i + 5;
                if after >= bytes.len() || !bytes[after].is_ascii_alphabetic() {
                    pages += 1;
                }
            }
            p = i;
        }
        max_count = pages;
    }

    // Extract uncompressed /Title (...) or /Title <FEFF...> entries if present
    let mut items = Vec::new();
    let mut search_from = 0;
    let mut inferred_page = 1u32;
    while let Some(idx) = text[search_from..].find("/Title") {
        let start = search_from + idx + 6;
        let rest = text[start..].trim_start();
        if let Some(title) = parse_pdf_string(rest) {
            let trimmed = title.trim();
            if !trimmed.is_empty() && trimmed.len() <= 160 {
                items.push(PdfOutlineItem {
                    title: trimmed.to_string(),
                    page: inferred_page.min(max_count.max(1)),
                    level: 1,
                });
                if max_count > 1 && items.len() < max_count as usize {
                    inferred_page = ((items.len() as u32) + 1).min(max_count);
                }
            }
        }
        search_from = start;
        if items.len() >= 200 {
            break;
        }
    }

    Ok(PdfOutlineInfo {
        page_count: max_count,
        items,
    })
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn parse_pdf_string(s: &str) -> Option<String> {
    if let Some(rest) = s.strip_prefix('(') {
        let mut out = String::new();
        let mut chars = rest.chars();
        let mut depth = 1usize;
        while let Some(c) = chars.next() {
            if c == '\\' {
                if let Some(n) = chars.next() {
                    match n {
                        'n' => out.push('\n'),
                        'r' => out.push('\r'),
                        't' => out.push('\t'),
                        '(' | ')' | '\\' => out.push(n),
                        _ => out.push(n),
                    }
                }
            } else if c == '(' {
                depth += 1;
                out.push(c);
            } else if c == ')' {
                depth -= 1;
                if depth == 0 {
                    return Some(out);
                }
                out.push(c);
            } else {
                out.push(c);
            }
        }
        None
    } else if let Some(rest) = s.strip_prefix('<') {
        let end = rest.find('>')?;
        let hex: String = rest[..end].chars().filter(|c| !c.is_whitespace()).collect();
        if hex.len() < 4 || hex.len() % 2 != 0 {
            return None;
        }
        let mut bytes = Vec::with_capacity(hex.len() / 2);
        let hb = hex.as_bytes();
        for i in (0..hb.len()).step_by(2) {
            let hi = hex_val(hb[i])?;
            let lo = hex_val(hb[i + 1])?;
            bytes.push((hi << 4) | lo);
        }
        if bytes.starts_with(&[0xFE, 0xFF]) && bytes.len() >= 4 {
            let u16s: Vec<u16> = bytes[2..]
                .chunks_exact(2)
                .map(|c| u16::from_be_bytes([c[0], c[1]]))
                .collect();
            Some(String::from_utf16_lossy(&u16s))
        } else {
            Some(String::from_utf8_lossy(&bytes).into_owned())
        }
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
fn generate_windows_thumbnail_bmp(path: &Path, max_size: i32) -> Option<Vec<u8>> {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct GUID {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct SIZE {
        cx: i32,
        cy: i32,
    }

    #[repr(C)]
    struct BITMAP {
        bm_type: i32,
        bm_width: i32,
        bm_height: i32,
        bm_width_bytes: i32,
        bm_planes: u16,
        bm_bits_pixel: u16,
        bm_bits: *mut c_void,
    }

    #[repr(C)]
    struct BITMAPINFOHEADER {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct BITMAPINFO {
        bmi_header: BITMAPINFOHEADER,
        bmi_colors: [u32; 1],
    }

    #[repr(C)]
    struct IShellItemImageFactoryVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        get_image:
            unsafe extern "system" fn(*mut c_void, SIZE, u32, *mut *mut c_void) -> i32,
    }

    #[repr(C)]
    struct IShellItemImageFactory {
        vtbl: *const IShellItemImageFactoryVtbl,
    }

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const SIIGBF_BIGGERSIZEOK: u32 = 0x1;
    const BI_RGB: u32 = 0;
    const DIB_RGB_COLORS: u32 = 0;

    const IID_ISHELL_ITEM_IMAGE_FACTORY: GUID = GUID {
        data1: 0xbcc1_8b79,
        data2: 0xba16,
        data3: 0x442f,
        data4: [0x80, 0xc4, 0x8a, 0x59, 0xc3, 0x0c, 0x46, 0x3b],
    };

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pvReserved: *mut c_void, dwCoInit: u32) -> i32;
        fn CoUninitialize();
    }

    #[link(name = "shell32")]
    extern "system" {
        fn SHCreateItemFromParsingName(
            pszPath: *const u16,
            pbc: *mut c_void,
            riid: *const GUID,
            ppv: *mut *mut c_void,
        ) -> i32;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(hdc: *mut c_void) -> *mut c_void;
        fn DeleteDC(hdc: *mut c_void) -> i32;
        fn DeleteObject(ho: *mut c_void) -> i32;
        fn GetObjectW(h: *mut c_void, c: i32, pv: *mut c_void) -> i32;
        fn GetDIBits(
            hdc: *mut c_void,
            hbm: *mut c_void,
            start: u32,
            cLines: u32,
            lpvBits: *mut c_void,
            lpbmi: *mut BITMAPINFO,
            usage: u32,
        ) -> i32;
    }

    unsafe {
        let hr_init = CoInitializeEx(ptr::null_mut(), COINIT_APARTMENTTHREADED);
        let need_uninit = hr_init == 0 || hr_init == 1;

        let result = (|| -> Option<Vec<u8>> {
            let wide: Vec<u16> = path
                .to_string_lossy()
                .encode_utf16()
                .chain(std::iter::once(0))
                .collect();
            let mut factory_ptr: *mut c_void = ptr::null_mut();
            let hr = SHCreateItemFromParsingName(
                wide.as_ptr(),
                ptr::null_mut(),
                &IID_ISHELL_ITEM_IMAGE_FACTORY,
                &mut factory_ptr,
            );
            if hr < 0 || factory_ptr.is_null() {
                return None;
            }

            let factory = factory_ptr as *mut IShellItemImageFactory;
            let mut hbm: *mut c_void = ptr::null_mut();
            let hr_img = ((*(*factory).vtbl).get_image)(
                factory_ptr,
                SIZE {
                    cx: max_size,
                    cy: max_size,
                },
                SIIGBF_BIGGERSIZEOK,
                &mut hbm,
            );
            ((*(*factory).vtbl).release)(factory_ptr);

            if hr_img < 0 || hbm.is_null() {
                return None;
            }

            let mut bm: BITMAP = zeroed();
            let got_obj = GetObjectW(hbm, size_of::<BITMAP>() as i32, &mut bm as *mut _ as *mut c_void);
            if got_obj == 0 || bm.bm_width <= 0 || bm.bm_height <= 0 {
                DeleteObject(hbm);
                return None;
            }

            let w = bm.bm_width;
            let h = bm.bm_height;
            let pixel_bytes = (w as usize).checked_mul(h as usize)?.checked_mul(4)?;
            let mut pixels = vec![0u8; pixel_bytes];

            let mut bmi: BITMAPINFO = zeroed();
            bmi.bmi_header.bi_size = size_of::<BITMAPINFOHEADER>() as u32;
            bmi.bmi_header.bi_width = w;
            bmi.bmi_header.bi_height = h; // bottom-up DIB
            bmi.bmi_header.bi_planes = 1;
            bmi.bmi_header.bi_bit_count = 32;
            bmi.bmi_header.bi_compression = BI_RGB;
            bmi.bmi_header.bi_size_image = pixel_bytes as u32;

            let hdc = CreateCompatibleDC(ptr::null_mut());
            if hdc.is_null() {
                DeleteObject(hbm);
                return None;
            }
            let lines = GetDIBits(
                hdc,
                hbm,
                0,
                h as u32,
                pixels.as_mut_ptr() as *mut c_void,
                &mut bmi,
                DIB_RGB_COLORS,
            );
            DeleteDC(hdc);
            DeleteObject(hbm);

            if lines == 0 {
                return None;
            }

            // Build 54-byte BMP header + 32-bit BGRA pixel payload
            let file_size = (54 + pixel_bytes) as u32;
            let mut bmp = Vec::with_capacity(file_size as usize);
            bmp.extend_from_slice(b"BM");
            bmp.extend_from_slice(&file_size.to_le_bytes());
            bmp.extend_from_slice(&0u32.to_le_bytes());
            bmp.extend_from_slice(&54u32.to_le_bytes());
            bmp.extend_from_slice(&40u32.to_le_bytes());
            bmp.extend_from_slice(&w.to_le_bytes());
            bmp.extend_from_slice(&h.to_le_bytes());
            bmp.extend_from_slice(&1u16.to_le_bytes());
            bmp.extend_from_slice(&32u16.to_le_bytes());
            bmp.extend_from_slice(&0u32.to_le_bytes());
            bmp.extend_from_slice(&(pixel_bytes as u32).to_le_bytes());
            bmp.extend_from_slice(&2835i32.to_le_bytes());
            bmp.extend_from_slice(&2835i32.to_le_bytes());
            bmp.extend_from_slice(&0u32.to_le_bytes());
            bmp.extend_from_slice(&0u32.to_le_bytes());
            bmp.extend_from_slice(&pixels);

            Some(bmp)
        })();

        if need_uninit {
            CoUninitialize();
        }
        result
    }
}

#[cfg(not(target_os = "windows"))]
fn generate_windows_thumbnail_bmp(_path: &Path, _max_size: i32) -> Option<Vec<u8>> {
    None
}
