use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

fn normalize_path_key(p: &Path) -> String {
    let s = p.to_string_lossy();
    let trimmed = s.trim();
    let stripped = trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed);
    stripped.replace('/', "\\").to_lowercase()
}

pub fn start_workspace_watcher(
    app: AppHandle,
    root_dir: &str,
) -> Result<RecommendedWatcher, String> {
    let mut watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
        if let Ok(event) = res {
            let paths: Vec<String> = event
                .paths
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect();
            if !paths.is_empty() {
                let _ = app.emit("fs://workspace-changed", paths);
            }
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(Path::new(root_dir), RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    Ok(watcher)
}

pub struct OpenFileWatcher {
    watcher: RecommendedWatcher,
    watched_dirs: HashSet<PathBuf>,
    watched_files: Arc<Mutex<HashSet<String>>>,
}

impl OpenFileWatcher {
    pub fn new(app: AppHandle) -> Result<Self, String> {
        let watched_files = Arc::new(Mutex::new(HashSet::<String>::new()));
        let files_ref = Arc::clone(&watched_files);

        let watcher = notify::recommended_watcher(move |res: Result<Event, notify::Error>| {
            if let Ok(event) = res {
                if matches!(event.kind, EventKind::Access(_)) {
                    return;
                }
                let tracked = files_ref.lock().unwrap();
                let matched: Vec<String> = event
                    .paths
                    .iter()
                    .filter(|p| tracked.contains(&normalize_path_key(p)))
                    .map(|p| p.to_string_lossy().to_string())
                    .collect();
                drop(tracked);
                if !matched.is_empty() {
                    let _ = app.emit("fs://files-changed", matched);
                }
            }
        })
        .map_err(|e| e.to_string())?;

        Ok(Self {
            watcher,
            watched_dirs: HashSet::new(),
            watched_files,
        })
    }

    pub fn sync_paths(&mut self, paths: &[String]) {
        let mut next_files = HashSet::new();
        let mut next_dirs = HashSet::new();

        for raw in paths {
            let p = Path::new(raw);
            let key = normalize_path_key(p);
            if !key.is_empty() {
                next_files.insert(key);
            }
            if let Some(parent) = p.parent() {
                if !parent.as_os_str().is_empty() && parent.exists() {
                    next_dirs.insert(parent.to_path_buf());
                }
            }
        }

        {
            let mut tracked = self.watched_files.lock().unwrap();
            *tracked = next_files;
        }

        let to_remove: Vec<PathBuf> = self
            .watched_dirs
            .difference(&next_dirs)
            .cloned()
            .collect();
        for dir in to_remove {
            let _ = self.watcher.unwatch(&dir);
            self.watched_dirs.remove(&dir);
        }

        let to_add: Vec<PathBuf> = next_dirs
            .difference(&self.watched_dirs)
            .cloned()
            .collect();
        for dir in to_add {
            if self.watcher.watch(&dir, RecursiveMode::NonRecursive).is_ok() {
                self.watched_dirs.insert(dir);
            }
        }
    }
}
