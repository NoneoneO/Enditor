use crate::fs::encoding::{decode_bytes, encode_text};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFilePayload {
    pub path: String,
    pub title: String,
    pub content: String,
    pub encoding: String,
    pub line_ending: String,
    pub is_large_file: bool,
    pub size_bytes: u64,
    pub disk_mtime: i64,
    pub disk_blake3: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskFileCheck {
    pub exists: bool,
    pub disk_mtime: Option<i64>,
    pub disk_blake3: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryItem {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
}

fn file_mtime_secs(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn read_file_with_meta(
    path: &str,
    force_encoding: Option<&str>,
    large_threshold_mb: u64,
) -> Result<OpenedFilePayload, String> {
    let p = Path::new(path);
    let meta = fs::metadata(p).map_err(|e| format!("无法读取文件信息: {}", e))?;
    let size_bytes = meta.len();
    let is_large_file = size_bytes > large_threshold_mb.saturating_mul(1024 * 1024);

    let bytes = fs::read(p).map_err(|e| format!("读取文件失败: {}", e))?;
    let hash = blake3::hash(&bytes).to_hex().to_string();
    let decoded = decode_bytes(&bytes, force_encoding);

    let title = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(path)
        .to_string();

    Ok(OpenedFilePayload {
        path: path.to_string(),
        title,
        content: decoded.text,
        encoding: decoded.encoding,
        line_ending: decoded.line_ending,
        is_large_file,
        size_bytes,
        disk_mtime: file_mtime_secs(&meta),
        disk_blake3: hash,
    })
}

pub fn write_file_atomic(
    path: &str,
    content: &str,
    encoding: &str,
    line_ending: &str,
) -> Result<(i64, String), String> {
    let target = Path::new(path);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let bytes = encode_text(content, encoding, line_ending);
    let hash = blake3::hash(&bytes).to_hex().to_string();

    let tmp_path = target.with_extension(format!(
        "{}.enditor_tmp",
        target
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("file")
    ));

    fs::write(&tmp_path, &bytes).map_err(|e| format!("写入临时文件失败: {}", e))?;
    if let Err(err) = fs::rename(&tmp_path, target) {
        // Fallback if rename across volumes or locked handle on Windows
        fs::write(target, &bytes).map_err(|e| format!("保存文件失败 ({}): {}", err, e))?;
        let _ = fs::remove_file(&tmp_path);
    }

    let meta = fs::metadata(target).map_err(|e| e.to_string())?;
    Ok((file_mtime_secs(&meta), hash))
}

pub fn check_disk_file(path: &str) -> Result<DiskFileCheck, String> {
    let p = Path::new(path);
    if !p.exists() {
        return Ok(DiskFileCheck {
            exists: false,
            disk_mtime: None,
            disk_blake3: None,
        });
    }
    let meta = fs::metadata(p).map_err(|e| e.to_string())?;
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    let hash = blake3::hash(&bytes).to_hex().to_string();
    Ok(DiskFileCheck {
        exists: true,
        disk_mtime: Some(file_mtime_secs(&meta)),
        disk_blake3: Some(hash),
    })
}

pub fn read_dir_entries(dir_path: &str) -> Result<Vec<DirEntryItem>, String> {
    let mut entries = Vec::new();
    let rd = fs::read_dir(dir_path).map_err(|e| format!("无法读取目录: {}", e))?;

    for item in rd.flatten() {
        let name = item.file_name().to_string_lossy().to_string();
        if name == ".git" || name == "node_modules" || name == "target" {
            continue;
        }
        let path = item.path().to_string_lossy().to_string();
        let meta = item.metadata().ok();
        let is_dir = meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size_bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        entries.push(DirEntryItem {
            name,
            path,
            is_dir,
            size_bytes,
        });
    }

    // Directories first, then case-insensitive alphabetical
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub fn create_fs_entry(parent_dir: &str, name: &str, is_dir: bool) -> Result<String, String> {
    let target = Path::new(parent_dir).join(name);
    if target.exists() {
        return Err("目标已存在".to_string());
    }
    if is_dir {
        fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    } else {
        fs::write(&target, "").map_err(|e| e.to_string())?;
    }
    Ok(target.to_string_lossy().to_string())
}

pub fn rename_fs_entry(old_path: &str, new_name: &str) -> Result<String, String> {
    let src = Path::new(old_path);
    let parent = src.parent().ok_or("无效路径")?;
    let dst = parent.join(new_name);
    if dst.exists() {
        return Err("同名目标已存在".to_string());
    }
    fs::rename(src, &dst).map_err(|e| e.to_string())?;
    Ok(dst.to_string_lossy().to_string())
}

pub fn delete_fs_entry(path: &str) -> Result<(), String> {
    trash::delete(path).map_err(|e| format!("移入回收站失败: {}", e))
}
