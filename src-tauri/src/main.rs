#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod db;
mod diff;
mod fs;
mod lsp;
mod notes;
mod paths;
mod state;
mod tray;

use std::sync::Arc;
use tauri::{Emitter, Manager};

fn main() {
    let app_paths = paths::AppPaths::resolve().expect("failed to resolve Enditor data paths");
    let conn = db::init_db(&app_paths.db_path).expect("failed to initialize SQLite database");
    let settings = state::AppSettings::load(&app_paths.settings_path);
    let lsp_manager = Arc::new(lsp::manager::LspManager::new(app_paths.lsp_config_path.clone()));

    let app_state = state::AppState::new(app_paths.clone(), conn, lsp_manager, settings);

    // Collect CLI file arguments passed at initial launch
    let initial_files: Vec<String> = std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with("--"))
        .collect();
    if !initial_files.is_empty() {
        *app_state.pending_open_files.lock().unwrap() = initial_files;
    }

    let start_minimized = std::env::args().any(|a| a == "--minimized");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let files: Vec<String> = args
                .into_iter()
                .skip(1)
                .filter(|a| !a.starts_with("--"))
                .collect();
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.unminimize();
                let _ = win.set_focus();
                if !files.is_empty() {
                    let _ = win.emit("app://open-files", files);
                }
            }
        }))
        .manage(app_state)
        .setup(move |app| {
            let handle = app.handle().clone();
            tray::setup_tray(&handle)?;

            if start_minimized {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }

            // Sync local notes directory into SQLite index on startup
            {
                let state = app.state::<state::AppState>();
                let _ = notes::storage::sync_notes_directory(&state);
            }

            // Start background reminder scheduler
            notes::scheduler::spawn_reminder_scheduler(handle.clone());

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<state::AppState>();
                let minimize_to_tray = state.settings.read().unwrap().minimize_to_tray;
                if minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::take_pending_open_files,
            commands::get_settings,
            commands::save_settings,
            commands::get_keybindings,
            commands::save_keybindings,
            commands::open_file,
            commands::read_binary_file,
            commands::save_file,
            commands::check_disk_file,
            commands::read_dir_entries,
            commands::create_fs_entry,
            commands::rename_fs_entry,
            commands::delete_fs_entry,
            commands::reveal_in_explorer,
            commands::watch_workspace,
            commands::restore_session,
            commands::save_tab_meta,
            commands::delete_tab_meta,
            commands::reorder_tabs,
            commands::save_shadow_buffer,
            commands::get_workspace_state,
            commands::set_workspace_state,
            commands::list_pinned_items,
            commands::toggle_pin_item,
            commands::reorder_pinned_items,
            commands::list_recent_files,
            commands::remove_recent_file,
            commands::clear_recent_files,
            commands::list_notes,
            commands::read_note,
            commands::upsert_note,
            commands::delete_note,
            commands::ack_note_reminder,
            commands::compute_diff,
            commands::lsp_open_document,
            commands::lsp_change_document,
            commands::lsp_close_document,
            commands::lsp_request,
            commands::lsp_status,
            commands::lsp_restart,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Enditor");
}
