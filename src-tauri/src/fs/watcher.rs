use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;
use tauri::{AppHandle, Emitter};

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
