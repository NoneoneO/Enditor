use crate::fs::watcher::OpenFileWatcher;
use crate::lsp::manager::LspManager;
use crate::paths::AppPaths;
use notify::RecommendedWatcher;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::AtomicBool;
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
    pub minimize_to_tray: bool,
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
            minimize_to_tray: true,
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

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupTimings {
    pub profile_enabled: bool,
    pub profile_exit: bool,
    pub profile_out: Option<String>,
    pub boot_epoch_ms: i64,
    pub paths_ms: f64,
    pub db_init_ms: f64,
    pub settings_load_ms: f64,
    pub notes_sync_ms: f64,
    pub rust_setup_done_ms: f64,
}

pub struct AppState {
    pub paths: AppPaths,
    pub db: Mutex<Connection>,
    pub lsp: Arc<LspManager>,
    pub settings: RwLock<AppSettings>,
    pub watcher: Mutex<Option<RecommendedWatcher>>,
    pub file_watcher: Mutex<Option<OpenFileWatcher>>,
    pub pending_open_files: Mutex<Vec<String>>,
    pub startup_timings: Mutex<StartupTimings>,
    pub is_quitting: AtomicBool,
    pub tray_minimize_item: Mutex<Option<tauri::menu::CheckMenuItem<tauri::Wry>>>,
}

impl AppState {
    pub fn new(
        paths: AppPaths,
        conn: Connection,
        lsp: Arc<LspManager>,
        settings: AppSettings,
        startup_timings: StartupTimings,
    ) -> Self {
        Self {
            paths,
            db: Mutex::new(conn),
            lsp,
            settings: RwLock::new(settings),
            watcher: Mutex::new(None),
            file_watcher: Mutex::new(None),
            pending_open_files: Mutex::new(Vec::new()),
            startup_timings: Mutex::new(startup_timings),
            is_quitting: AtomicBool::new(false),
            tray_minimize_item: Mutex::new(None),
        }
    }
}
