use crate::db::explorer::{
    clear_recent_files as db_clear_recent, list_file_aliases as db_list_aliases,
    list_pinned_items as db_list_pins, list_recent_files as db_list_recent, record_recent_file,
    remove_recent_file as db_remove_recent, reorder_pinned_items as db_reorder_pins,
    set_file_alias as db_set_alias, toggle_pin_item as db_toggle_pin, PinnedItem, RecentFile,
};
use crate::db::notes::{list_notes as db_list_notes, NoteMeta};
use crate::db::session::{
    delete_tab, get_all_workspace_state, get_workspace_state as db_get_ws_state, list_tabs,
    reorder_tabs as db_reorder_tabs, set_workspace_state as db_set_ws_state, upsert_tab, TabMeta,
};
use crate::diff::{compute_text_diff, DiffSummary};
use crate::fs::io::{
    check_disk_file as fs_check_disk, create_fs_entry as fs_create, delete_fs_entry as fs_delete,
    read_dir_entries as fs_read_dir, read_file_with_meta, rename_fs_entry as fs_rename,
    write_file_atomic, DirEntryItem, DiskFileCheck, OpenedFilePayload,
};
use crate::fs::shadow::{delete_shadow, read_shadow, write_shadow};
use crate::fs::watcher::{start_workspace_watcher, OpenFileWatcher};
use crate::lsp::manager::LspStatusItem;
use crate::notes::storage::{
    ack_note_reminder as notes_ack, delete_note_doc, read_note_doc, upsert_note_doc, NoteDocument,
    UpsertNotePayload,
};
use crate::state::{AppSettings, AppState, StartupTimings};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub is_portable: bool,
    pub data_dir: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredTab {
    pub meta: TabMeta,
    pub content: String,
    pub external_changed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredSession {
    pub tabs: Vec<RestoredTab>,
    pub workspace_state: HashMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFileResult {
    pub disk_mtime: i64,
    pub disk_blake3: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeybindingItem {
    pub key: String,
    pub command: String,
}

#[tauri::command]
pub fn get_app_info(state: State<AppState>) -> AppInfo {
    AppInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        is_portable: state.paths.is_portable,
        data_dir: state.paths.data_dir.to_string_lossy().to_string(),
    }
}

#[tauri::command]
pub fn get_startup_timings(state: State<AppState>) -> StartupTimings {
    state.startup_timings.lock().unwrap().clone()
}

#[tauri::command]
pub fn report_startup_profile(
    app: AppHandle,
    state: State<AppState>,
    report: Value,
) -> Result<(), String> {
    let timings = state.startup_timings.lock().unwrap().clone();
    if !timings.profile_enabled {
        return Ok(());
    }

    let out_path = timings
        .profile_out
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| state.paths.data_dir.join("startup-profile.jsonl"));

    if let Some(parent) = out_path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&out_path)
        .map_err(|e| format!("写入启动分析日志失败: {}", e))?;

    use std::io::Write;
    let line = serde_json::to_string(&report).map_err(|e| e.to_string())?;
    writeln!(file, "{}", line).map_err(|e| e.to_string())?;

    if timings.profile_exit {
        app.exit(0);
    }
    Ok(())
}

#[tauri::command]
pub fn take_pending_open_files(state: State<AppState>) -> Vec<String> {
    let mut guard = state.pending_open_files.lock().unwrap();
    std::mem::take(&mut *guard)
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> AppSettings {
    state.settings.read().unwrap().clone()
}

#[tauri::command]
pub fn save_settings(state: State<AppState>, settings: AppSettings) -> Result<(), String> {
    settings.save(&state.paths.settings_path)?;
    let minimize_to_tray = settings.minimize_to_tray;
    *state.settings.write().unwrap() = settings;
    if let Some(item) = state.tray_minimize_item.lock().unwrap().as_ref() {
        let _ = item.set_checked(minimize_to_tray);
    }
    Ok(())
}

#[tauri::command]
pub fn get_keybindings(state: State<AppState>) -> Vec<KeybindingItem> {
    std::fs::read_to_string(&state.paths.keybindings_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn save_keybindings(
    state: State<AppState>,
    items: Vec<KeybindingItem>,
) -> Result<(), String> {
    let json = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
    std::fs::write(&state.paths.keybindings_path, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_file(
    state: State<AppState>,
    path: String,
    force_encoding: Option<String>,
) -> Result<OpenedFilePayload, String> {
    let settings = state.settings.read().unwrap().clone();
    let payload = read_file_with_meta(
        &path,
        force_encoding.as_deref(),
        settings.large_file_threshold_mb,
    )?;

    if settings.recent_files_enabled {
        let conn = state.db.lock().unwrap();
        let _ = record_recent_file(&conn, &path, &payload.encoding, settings.recent_files_limit);
    }

    Ok(payload)
}

#[tauri::command]
pub fn read_binary_file(
    state: State<AppState>,
    path: String,
) -> Result<tauri::ipc::Response, String> {
    let bytes = std::fs::read(&path).map_err(|e| format!("读取文件失败: {}", e))?;
    let settings = state.settings.read().unwrap().clone();
    if settings.recent_files_enabled {
        let conn = state.db.lock().unwrap();
        let _ = record_recent_file(&conn, &path, "BINARY", settings.recent_files_limit);
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn save_file(
    state: State<AppState>,
    tab_id: String,
    path: String,
    content: String,
    encoding: String,
    line_ending: String,
) -> Result<SaveFileResult, String> {
    let (disk_mtime, disk_blake3) = write_file_atomic(&path, &content, &encoding, &line_ending)?;
    delete_shadow(&state.paths.shadow_dir, &tab_id);
    Ok(SaveFileResult {
        disk_mtime,
        disk_blake3,
    })
}

#[tauri::command]
pub fn check_disk_file(path: String) -> Result<DiskFileCheck, String> {
    fs_check_disk(&path)
}

#[tauri::command]
pub fn read_dir_entries(path: String) -> Result<Vec<DirEntryItem>, String> {
    fs_read_dir(&path)
}

#[tauri::command]
pub fn create_fs_entry(parent_dir: String, name: String, is_dir: bool) -> Result<String, String> {
    fs_create(&parent_dir, &name, is_dir)
}

#[tauri::command]
pub fn rename_fs_entry(old_path: String, new_name: String) -> Result<String, String> {
    fs_rename(&old_path, &new_name)
}

#[tauri::command]
pub fn delete_fs_entry(path: String) -> Result<(), String> {
    fs_delete(&path)
}

#[tauri::command]
pub fn reveal_in_explorer(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let p = std::path::Path::new(&path);
        let mut cmd = std::process::Command::new("explorer");
        if p.is_dir() {
            cmd.arg(&path);
        } else {
            cmd.arg("/select,").arg(&path);
        }
        cmd.spawn().map_err(|e| format!("无法打开资源管理器: {}", e))?;
        return Ok(());
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = path;
        Ok(())
    }
}

#[tauri::command]
pub fn watch_workspace(
    app: AppHandle,
    state: State<AppState>,
    root_dir: String,
) -> Result<(), String> {
    let watcher = start_workspace_watcher(app, &root_dir)?;
    *state.watcher.lock().unwrap() = Some(watcher);
    let conn = state.db.lock().unwrap();
    db_set_ws_state(&conn, "root_dir", &root_dir)?;
    Ok(())
}

#[tauri::command]
pub fn watch_open_files(
    app: AppHandle,
    state: State<AppState>,
    paths: Vec<String>,
) -> Result<(), String> {
    let mut guard = state.file_watcher.lock().unwrap();
    if guard.is_none() {
        *guard = Some(OpenFileWatcher::new(app)?);
    }
    if let Some(ref mut watcher) = *guard {
        watcher.sync_paths(&paths);
    }
    Ok(())
}

#[tauri::command]
pub fn restore_session(state: State<AppState>) -> Result<RestoredSession, String> {
    let threshold = state.settings.read().unwrap().large_file_threshold_mb;
    let shadow_dir = state.paths.shadow_dir.clone();
    let (tabs_meta, ws_state) = {
        let conn = state.db.lock().unwrap();
        (list_tabs(&conn)?, get_all_workspace_state(&conn)?)
    };

    let restored: Vec<RestoredTab> = std::thread::scope(|s| {
        let handles: Vec<_> = tabs_meta
            .into_iter()
            .map(|meta| {
                let state_ref = &state;
                let shadow_dir_ref = &shadow_dir;
                s.spawn(move || {
                    let mut external_changed = false;
                    let content = if meta.kind == "image" || meta.kind == "pdf" {
                        String::new()
                    } else if meta.kind == "note" {
                        let note_id = meta.file_path.as_deref().unwrap_or(&meta.id);
                        read_note_doc(state_ref, note_id)
                            .map(|d| d.content)
                            .unwrap_or_default()
                    } else if meta.is_dirty {
                        if let Some(ref p) = meta.file_path {
                            if let Ok(check) = fs_check_disk(p) {
                                if check.disk_blake3.as_deref() != meta.disk_blake3.as_deref() {
                                    external_changed = true;
                                }
                            }
                        }
                        read_shadow(shadow_dir_ref, &meta.id).unwrap_or_default()
                    } else if let Some(ref p) = meta.file_path {
                        match read_file_with_meta(p, Some(&meta.encoding), threshold) {
                            Ok(opened) => opened.content,
                            Err(_) => read_shadow(shadow_dir_ref, &meta.id).unwrap_or_default(),
                        }
                    } else {
                        read_shadow(shadow_dir_ref, &meta.id).unwrap_or_default()
                    };

                    RestoredTab {
                        meta,
                        content,
                        external_changed,
                    }
                })
            })
            .collect();

        handles
            .into_iter()
            .filter_map(|h| h.join().ok())
            .collect()
    });

    Ok(RestoredSession {
        tabs: restored,
        workspace_state: ws_state,
    })
}

#[tauri::command]
pub fn save_tab_meta(state: State<AppState>, tab: TabMeta) -> Result<(), String> {
    let conn = state.db.lock().unwrap();
    upsert_tab(&conn, &tab)
}

#[tauri::command]
pub fn delete_tab_meta(state: State<AppState>, id: String) -> Result<(), String> {
    delete_shadow(&state.paths.shadow_dir, &id);
    let conn = state.db.lock().unwrap();
    delete_tab(&conn, &id)
}

#[tauri::command]
pub fn reorder_tabs(state: State<AppState>, ids: Vec<String>) -> Result<(), String> {
    let conn = state.db.lock().unwrap();
    db_reorder_tabs(&conn, &ids)
}

#[tauri::command]
pub fn save_shadow_buffer(
    state: State<AppState>,
    tab_id: String,
    content: String,
) -> Result<(), String> {
    write_shadow(&state.paths.shadow_dir, &tab_id, &content)
}

#[tauri::command]
pub fn get_workspace_state(state: State<AppState>, key: String) -> Result<Option<String>, String> {
    let conn = state.db.lock().unwrap();
    db_get_ws_state(&conn, &key)
}

#[tauri::command]
pub fn set_workspace_state(
    state: State<AppState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let conn = state.db.lock().unwrap();
    db_set_ws_state(&conn, &key, &value)
}

#[tauri::command]
pub fn list_pinned_items(state: State<AppState>) -> Result<Vec<PinnedItem>, String> {
    let conn = state.db.lock().unwrap();
    db_list_pins(&conn)
}

#[tauri::command]
pub fn toggle_pin_item(
    state: State<AppState>,
    path: String,
    item_type: String,
) -> Result<Vec<PinnedItem>, String> {
    let conn = state.db.lock().unwrap();
    db_toggle_pin(&conn, &path, &item_type)
}

#[tauri::command]
pub fn reorder_pinned_items(state: State<AppState>, ids: Vec<String>) -> Result<(), String> {
    let conn = state.db.lock().unwrap();
    db_reorder_pins(&conn, &ids)
}

#[tauri::command]
pub fn list_recent_files(state: State<AppState>) -> Result<Vec<RecentFile>, String> {
    let limit = state.settings.read().unwrap().recent_files_limit;
    let conn = state.db.lock().unwrap();
    db_list_recent(&conn, limit)
}

#[tauri::command]
pub fn remove_recent_file(state: State<AppState>, path: String) -> Result<(), String> {
    let conn = state.db.lock().unwrap();
    db_remove_recent(&conn, &path)
}

#[tauri::command]
pub fn clear_recent_files(state: State<AppState>) -> Result<(), String> {
    let conn = state.db.lock().unwrap();
    db_clear_recent(&conn)
}

#[tauri::command]
pub fn list_file_aliases(state: State<AppState>) -> Result<HashMap<String, String>, String> {
    let conn = state.db.lock().unwrap();
    db_list_aliases(&conn)
}

#[tauri::command]
pub fn set_file_alias(
    state: State<AppState>,
    path: String,
    alias: String,
) -> Result<HashMap<String, String>, String> {
    let conn = state.db.lock().unwrap();
    db_set_alias(&conn, &path, &alias)
}

#[tauri::command]
pub fn list_notes(state: State<AppState>) -> Result<Vec<NoteMeta>, String> {
    let conn = state.db.lock().unwrap();
    db_list_notes(&conn)
}

#[tauri::command]
pub fn read_note(state: State<AppState>, id: String) -> Result<NoteDocument, String> {
    read_note_doc(&state, &id)
}

#[tauri::command]
pub fn upsert_note(
    app: AppHandle,
    state: State<AppState>,
    payload: UpsertNotePayload,
) -> Result<NoteDocument, String> {
    let (doc, auto_finalized) = upsert_note_doc(&state, payload)?;
    if auto_finalized {
        let _ = app.emit("notes://updated", true);
    }
    Ok(doc)
}

#[tauri::command]
pub fn delete_note(state: State<AppState>, id: String) -> Result<(), String> {
    delete_note_doc(&state, &id)
}

#[tauri::command]
pub fn ack_note_reminder(
    state: State<AppState>,
    id: String,
    snooze_minutes: Option<i64>,
) -> Result<NoteDocument, String> {
    notes_ack(&state, &id, snooze_minutes)
}

#[tauri::command]
pub fn compute_diff(left: String, right: String) -> DiffSummary {
    compute_text_diff(&left, &right)
}

#[tauri::command]
pub async fn lsp_open_document(
    app: AppHandle,
    state: State<'_, AppState>,
    language: String,
    uri: String,
    text: String,
    version: i64,
) -> Result<(), String> {
    state.lsp.ensure_server(&app, &language).await?;
    state
        .lsp
        .send_notification(
            &language,
            "textDocument/didOpen",
            json!({
                "textDocument": {
                    "uri": uri,
                    "languageId": language,
                    "version": version,
                    "text": text
                }
            }),
        )
        .await
}

#[tauri::command]
pub async fn lsp_change_document(
    state: State<'_, AppState>,
    language: String,
    uri: String,
    text: String,
    version: i64,
) -> Result<(), String> {
    state
        .lsp
        .send_notification(
            &language,
            "textDocument/didChange",
            json!({
                "textDocument": { "uri": uri, "version": version },
                "contentChanges": [{ "text": text }]
            }),
        )
        .await
}

#[tauri::command]
pub async fn lsp_close_document(
    state: State<'_, AppState>,
    language: String,
    uri: String,
) -> Result<(), String> {
    state
        .lsp
        .send_notification(
            &language,
            "textDocument/didClose",
            json!({
                "textDocument": { "uri": uri }
            }),
        )
        .await
}

#[tauri::command]
pub async fn lsp_request(
    state: State<'_, AppState>,
    language: String,
    method: String,
    params: Value,
) -> Result<Value, String> {
    state.lsp.send_request(&language, &method, params).await
}

#[tauri::command]
pub async fn lsp_status(state: State<'_, AppState>) -> Result<Vec<LspStatusItem>, String> {
    Ok(state.lsp.status().await)
}

#[tauri::command]
pub async fn lsp_restart(
    app: AppHandle,
    state: State<'_, AppState>,
    language: String,
) -> Result<(), String> {
    state.lsp.restart(&app, &language).await
}

#[tauri::command]
pub fn list_sibling_images(path: String) -> Result<Vec<crate::media::SiblingImageItem>, String> {
    crate::media::list_sibling_images(&path)
}

#[tauri::command]
pub fn get_pdf_outline(path: String) -> Result<crate::media::PdfOutlineInfo, String> {
    crate::media::extract_pdf_outline(&path)
}
