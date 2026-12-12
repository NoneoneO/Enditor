use crate::db::notes::{find_due_reminders, find_triggered_reminders};
use crate::notes::storage::{finalize_note_reminder, mark_note_triggered, read_note_doc};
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

                // 1. Trigger due scheduled reminders
                let due = {
                    let conn = state.db.lock().unwrap();
                    find_due_reminders(&conn, now).unwrap_or_default()
                };
                for note in &due {
                    let _ = mark_note_triggered(&state, &note.id, now);
                }

                // 2. Auto-finalize triggered reminders whose duration has elapsed
                let triggered = {
                    let conn = state.db.lock().unwrap();
                    find_triggered_reminders(&conn).unwrap_or_default()
                };
                let mut any_expired = false;
                for meta in triggered {
                    if let Ok(doc) = read_note_doc(&state, &meta.id) {
                        if doc.remind_duration_mins > 0 {
                            let start_ts = doc.remind_triggered_at.or(doc.remind_at).unwrap_or(now);
                            if now >= start_ts + doc.remind_duration_mins * 60 {
                                let _ = finalize_note_reminder(&state, &doc.id);
                                any_expired = true;
                            }
                        }
                    }
                }

                (due, any_expired, toast)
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
