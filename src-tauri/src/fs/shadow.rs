use std::fs;
use std::path::Path;

pub fn write_shadow(shadow_dir: &Path, tab_id: &str, content: &str) -> Result<(), String> {
    let path = shadow_dir.join(format!("{}.buf", tab_id));
    fs::write(path, content.as_bytes()).map_err(|e| e.to_string())
}

pub fn read_shadow(shadow_dir: &Path, tab_id: &str) -> Option<String> {
    let path = shadow_dir.join(format!("{}.buf", tab_id));
    fs::read_to_string(path).ok()
}

pub fn delete_shadow(shadow_dir: &Path, tab_id: &str) {
    let path = shadow_dir.join(format!("{}.buf", tab_id));
    let _ = fs::remove_file(path);
}
