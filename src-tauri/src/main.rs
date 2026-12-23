#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod db;
mod diff;
mod fs;
mod lsp;
mod media;
mod notes;
mod paths;
mod state;
mod win_integration;

use serde::{Deserialize, Serialize};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WindowEvent};

const WINDOW_STATE_KEY: &str = "window_state";

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct SavedWindowState {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

fn is_position_on_any_monitor(win: &tauri::WebviewWindow, x: i32, y: i32, w: u32, h: u32) -> bool {
    let Ok(monitors) = win.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    let win_right = x.saturating_add(w as i32);
    let win_bottom = y.saturating_add(h as i32);
    monitors.into_iter().any(|m| {
        let pos = m.position();
        let size = m.size();
        let mon_right = pos.x.saturating_add(size.width as i32);
        let mon_bottom = pos.y.saturating_add(size.height as i32);
        // Require at least 80px overlap so titlebar/controls remain reachable
        win_right > pos.x + 80
            && x < mon_right - 80
            && win_bottom > pos.y + 40
            && y < mon_bottom - 40
    })
}

fn restore_window_state(app: &tauri::App) -> Option<SavedWindowState> {
    let win = app.get_webview_window("main")?;
    let state = app.state::<state::AppState>();
    let raw = {
        let conn = state.db.lock().unwrap();
        db::session::get_workspace_state(&conn, WINDOW_STATE_KEY)
            .ok()
            .flatten()
    }?;
    let saved = serde_json::from_str::<SavedWindowState>(&raw).ok()?;

    if saved.width >= 900 && saved.height >= 560 {
        let _ = win.set_size(PhysicalSize::new(saved.width, saved.height));
        if is_position_on_any_monitor(&win, saved.x, saved.y, saved.width, saved.height) {
            let _ = win.set_position(PhysicalPosition::new(saved.x, saved.y));
        }
    }
    if saved.maximized {
        let _ = win.maximize();
    }
    Some(saved)
}

fn capture_window_state(
    win: &tauri::Window,
    prev: Option<&SavedWindowState>,
) -> Option<SavedWindowState> {
    if win.is_minimized().unwrap_or(false) {
        return None;
    }
    let maximized = win.is_maximized().unwrap_or(false);
    if maximized {
        return Some(SavedWindowState {
            x: prev.map(|p| p.x).unwrap_or(100),
            y: prev.map(|p| p.y).unwrap_or(100),
            width: prev.map(|p| p.width).unwrap_or(1360),
            height: prev.map(|p| p.height).unwrap_or(860),
            maximized: true,
        });
    }
    let size = win.inner_size().ok()?;
    let pos = win.outer_position().ok()?;
    if size.width < 400 || size.height < 300 {
        return None;
    }
    Some(SavedWindowState {
        x: pos.x,
        y: pos.y,
        width: size.width,
        height: size.height,
        maximized: false,
    })
}

fn main() {
    let boot_instant = Instant::now();
    let boot_epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let cli_args: Vec<String> = std::env::args().skip(1).collect();
    let profile_enabled = std::env::var("ENDITOR_PROFILE")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || cli_args.iter().any(|a| a == "--profile");
    let profile_exit = std::env::var("ENDITOR_PROFILE_EXIT")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || cli_args.iter().any(|a| a == "--profile-exit");
    let profile_out = std::env::var("ENDITOR_PROFILE_OUT")
        .ok()
        .filter(|s| !s.trim().is_empty());

    let t0 = Instant::now();
    let app_paths = paths::AppPaths::resolve().expect("failed to resolve Enditor data paths");
    let paths_ms = t0.elapsed().as_secs_f64() * 1000.0;

    let t1 = Instant::now();
    let conn = db::init_db(&app_paths.db_path).expect("failed to initialize SQLite database");
    let db_init_ms = t1.elapsed().as_secs_f64() * 1000.0;

    let t2 = Instant::now();
    let settings = state::AppSettings::load(&app_paths.settings_path);
    let settings_load_ms = t2.elapsed().as_secs_f64() * 1000.0;

    let lsp_manager = Arc::new(lsp::manager::LspManager::new(app_paths.lsp_config_path.clone()));

    let startup_timings = state::StartupTimings {
        profile_enabled,
        profile_exit,
        profile_out,
        boot_epoch_ms,
        paths_ms,
        db_init_ms,
        settings_load_ms,
        notes_sync_ms: 0.0,
        rust_setup_done_ms: 0.0,
    };

    let app_state = state::AppState::new(
        app_paths.clone(),
        conn,
        lsp_manager,
        settings,
        startup_timings,
    );

    // Collect CLI file arguments passed at initial launch
    let initial_files: Vec<String> = cli_args
        .into_iter()
        .filter(|a| !a.starts_with("--"))
        .collect();
    if !initial_files.is_empty() {
        *app_state.pending_open_files.lock().unwrap() = initial_files;
    }

    let window_state_cache: Arc<Mutex<(Option<SavedWindowState>, Instant)>> =
        Arc::new(Mutex::new((None, Instant::now() - Duration::from_secs(10))));
    let window_state_setup = Arc::clone(&window_state_cache);
    let window_state_event = Arc::clone(&window_state_cache);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol("enditor-media", |_ctx, request, responder| {
            tauri::async_runtime::spawn_blocking(move || {
                let resp = media::handle_protocol(&request);
                responder.respond(resp);
            });
        })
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

            // Sync local notes directory into SQLite index on startup
            {
                let state = app.state::<state::AppState>();
                let t_notes = Instant::now();
                let _ = notes::storage::sync_notes_directory(&state);
                let notes_sync_ms = t_notes.elapsed().as_secs_f64() * 1000.0;
                let mut timings = state.startup_timings.lock().unwrap();
                timings.notes_sync_ms = notes_sync_ms;
                timings.rust_setup_done_ms = boot_instant.elapsed().as_secs_f64() * 1000.0;
            }

            // Restore previous window size/position/maximized state
            if let Some(restored) = restore_window_state(app) {
                let mut guard = window_state_setup.lock().unwrap();
                guard.0 = Some(restored);
                guard.1 = Instant::now();
            }

            // Start background reminder scheduler
            notes::scheduler::spawn_reminder_scheduler(handle.clone());

            // Build system tray icon for close-to-tray warm standby & Windows integration toggles
            let initial_minimize = app
                .state::<state::AppState>()
                .settings
                .read()
                .unwrap()
                .minimize_to_tray;
            let initial_ctx_menu = win_integration::is_context_menu_registered();
            let initial_default_app = win_integration::is_default_app_registered();

            let show_item = MenuItem::with_id(app, "tray_show", "显示 Enditor", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let minimize_item = CheckMenuItem::with_id(
                app,
                "tray_minimize_to_tray",
                "常驻后台（关闭时最小化到托盘）",
                true,
                initial_minimize,
                None::<&str>,
            )?;
            let ctx_menu_item = CheckMenuItem::with_id(
                app,
                "tray_context_menu",
                "注册系统右键菜单",
                true,
                initial_ctx_menu,
                None::<&str>,
            )?;
            let default_app_item = CheckMenuItem::with_id(
                app,
                "tray_default_app",
                "注册为默认程序",
                true,
                initial_default_app,
                None::<&str>,
            )?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let quit_item = MenuItem::with_id(app, "tray_quit", "退出 Enditor", true, None::<&str>)?;

            let tray_menu = Menu::with_items(
                app,
                &[
                    &show_item,
                    &sep1,
                    &minimize_item,
                    &ctx_menu_item,
                    &default_app_item,
                    &sep2,
                    &quit_item,
                ],
            )?;

            *app.state::<state::AppState>()
                .tray_minimize_item
                .lock()
                .unwrap() = Some(minimize_item.clone());

            let minimize_item_evt = minimize_item.clone();
            let ctx_menu_item_evt = ctx_menu_item.clone();
            let default_app_item_evt = default_app_item.clone();

            let mut tray_builder = TrayIconBuilder::with_id("enditor-tray")
                .tooltip("ENDITOR")
                .menu(&tray_menu)
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "tray_show" => show_main_window(app),
                    "tray_minimize_to_tray" => {
                        let state = app.state::<state::AppState>();
                        let updated = {
                            let mut guard = state.settings.write().unwrap();
                            guard.minimize_to_tray = !guard.minimize_to_tray;
                            let _ = guard.save(&state.paths.settings_path);
                            guard.clone()
                        };
                        let _ = minimize_item_evt.set_checked(updated.minimize_to_tray);
                        let _ = app.emit("settings://updated", updated);
                    }
                    "tray_context_menu" => {
                        let next = !win_integration::is_context_menu_registered();
                        let _ = win_integration::set_context_menu_registered(next);
                        let _ = ctx_menu_item_evt
                            .set_checked(win_integration::is_context_menu_registered());
                    }
                    "tray_default_app" => {
                        let next = !win_integration::is_default_app_registered();
                        let _ = win_integration::set_default_app_registered(next);
                        let _ = default_app_item_evt
                            .set_checked(win_integration::is_default_app_registered());
                    }
                    "tray_quit" => {
                        app.state::<state::AppState>()
                            .is_quitting
                            .store(true, Ordering::SeqCst);
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } | TrayIconEvent::DoubleClick {
                            button: MouseButton::Left,
                            ..
                        }
                    ) {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(move |window, event| {
            if window.label() != "main" {
                return;
            }
            let is_closing = matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed);
            let is_geometry = matches!(event, WindowEvent::Resized(_) | WindowEvent::Moved(_));
            if !is_closing && !is_geometry {
                return;
            }
            let mut guard = window_state_event.lock().unwrap();
            if !is_closing && guard.1.elapsed() < Duration::from_millis(600) {
                return;
            }
            if let Some(next) = capture_window_state(window, guard.0.as_ref()) {
                if guard.0.as_ref() != Some(&next) || is_closing {
                    if let Ok(json_str) = serde_json::to_string(&next) {
                        let app_state = window.app_handle().state::<state::AppState>();
                        let conn = app_state.db.lock().unwrap();
                        let _ = db::session::set_workspace_state(&conn, WINDOW_STATE_KEY, &json_str);
                    }
                    guard.0 = Some(next);
                    guard.1 = Instant::now();
                }
            }

            if let WindowEvent::CloseRequested { api, .. } = event {
                let app_state = window.app_handle().state::<state::AppState>();
                let is_quitting = app_state.is_quitting.load(Ordering::SeqCst);
                let minimize_to_tray = app_state.settings.read().unwrap().minimize_to_tray;
                if !is_quitting && minimize_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::get_startup_timings,
            commands::report_startup_profile,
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
            commands::watch_open_files,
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
            commands::list_file_aliases,
            commands::set_file_alias,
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
            commands::list_sibling_images,
            commands::get_pdf_outline,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Enditor");
}
