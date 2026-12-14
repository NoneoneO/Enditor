use crate::db::notes::{find_due_reminders, find_triggered_reminders};
use crate::notes::storage::{
    all_markdown_checkboxes_checked, finalize_note_reminder, mark_note_triggered, read_note_doc,
};
use crate::state::AppState;
use chrono::Utc;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

pub fn spawn_reminder_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
        loop {
            interval.tick().await;
            let now = Utc::now().timestamp();

            let (due_notes, expired_any, toast_enabled) = {
                let state = app.state::<AppState>();
                let toast = state.settings.read().unwrap().reminder_toast_enabled;

                // 1. Trigger due scheduled reminders (or skip & advance if all checkboxes are already checked)
                let due = {
                    let conn = state.db.lock().unwrap();
                    find_due_reminders(&conn, now).unwrap_or_default()
                };
                let mut actually_due = Vec::new();
                let mut any_updated = false;
                for note in due {
                    let should_skip = read_note_doc(&state, &note.id)
                        .map(|doc| {
                            doc.remind_complete_on_all_checked
                                && all_markdown_checkboxes_checked(&doc.content)
                        })
                        .unwrap_or(false);
                    if should_skip {
                        let _ = finalize_note_reminder(&state, &note.id);
                        any_updated = true;
                    } else if mark_note_triggered(&state, &note.id, now).is_ok() {
                        actually_due.push(note);
                    }
                }

                // 2. Auto-finalize triggered reminders whose duration has elapsed or all tasks are checked
                let triggered = {
                    let conn = state.db.lock().unwrap();
                    find_triggered_reminders(&conn).unwrap_or_default()
                };
                for meta in triggered {
                    if let Ok(doc) = read_note_doc(&state, &meta.id) {
                        let all_checked = doc.remind_complete_on_all_checked
                            && all_markdown_checkboxes_checked(&doc.content);
                        let duration_elapsed = if doc.remind_duration_mins > 0 {
                            let start_ts = doc.remind_triggered_at.or(doc.remind_at).unwrap_or(now);
                            now >= start_ts + doc.remind_duration_mins * 60
                        } else {
                            false
                        };
                        if all_checked || duration_elapsed {
                            let _ = finalize_note_reminder(&state, &doc.id);
                            any_updated = true;
                        }
                    }
                }

                (actually_due, any_updated, toast)
            };

            if !due_notes.is_empty() {
                let ids: Vec<String> = due_notes.iter().map(|n| n.id.clone()).collect();
                let _ = app.emit("notes://reminder-triggered", ids);

                if toast_enabled {
                    for note in due_notes {
                        let _ = app
                            .notification()
                            .builder()
                            .title(format!("ENDITOR 便签提醒 // {}", note.title))
                            .body(&note.excerpt)
                            .show();
                    }
                }
            }

            if expired_any {
                let _ = app.emit("notes://updated", true);
            }
        }
    });
}
