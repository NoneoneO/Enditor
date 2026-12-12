use crate::lsp::manager::LspManager;
use crate::paths::AppPaths;
use notify::RecommendedWatcher;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme: String,
    pub font_size: u32,
    pub font_family: String,
    pub tab_size: u32,
    pub word_wrap: bool,
    pub large_file_threshold_mb: u64,
    pub recent_files_enabled: bool,
    pub recent_files_limit: usize,
    pub show_toolbar: bool,
    pub reminder_toast_enabled: bool,
    pub explorer_extensions: String,
    pub weather_bg_mode: String,
    pub weather_city: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "light".into(),
            font_size: 14,
            font_family: "ui".into(),
            tab_size: 2,
            word_wrap: true,
            large_file_threshold_mb: 10,
            recent_files_enabled: true,
            recent_files_limit: 30,
            show_toolbar: true,
            reminder_toast_enabled: true,
            explorer_extensions: ".md,.txt,.yaml,.yml,.json,.toml,.ini,.conf,.log,.xml,.csv,.rs,.ts,.tsx,.js,.py,.pdf,.png,.jpg,.jpeg,.webp,.gif,.svg".into(),
            weather_bg_mode: "auto".into(),
            weather_city: "".into(),
        }
    }
}

impl AppSettings {
    pub fn load(path: &Path) -> Self {
        std::fs::read_to_string(path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let json = serde_json::to_string_pretty(self).map_err(|e| e.to_string())?;
        std::fs::write(path, json).map_err(|e| e.to_string())
    }
}

pub struct AppState {
    pub paths: AppPaths,
    pub db: Mutex<Connection>,
    pub lsp: Arc<LspManager>,
    pub settings: RwLock<AppSettings>,
    pub watcher: Mutex<Option<RecommendedWatcher>>,
    pub pending_open_files: Mutex<Vec<String>>,
}

impl AppState {
    pub fn new(
        paths: AppPaths,
        conn: Connection,
        lsp: Arc<LspManager>,
        settings: AppSettings,
    ) -> Self {
        Self {
            paths,
            db: Mutex::new(conn),
            lsp,
            settings: RwLock::new(settings),
            watcher: Mutex::new(None),
            pending_open_files: Mutex::new(Vec::new()),
        }
    }
}
