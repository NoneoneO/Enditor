use crate::db::notes::{find_due_reminders, update_reminder_status};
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

            let (due_notes, toast_enabled) = {
                let state = app.state::<AppState>();
                let toast = state.settings.read().unwrap().reminder_toast_enabled;
                let conn = state.db.lock().unwrap();
                let due = find_due_reminders(&conn, now).unwrap_or_default();
                for note in &due {
                    let _ = update_reminder_status(&conn, &note.id, note.remind_at, "triggered");
                }
                (due, toast)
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
        }
    });
}
