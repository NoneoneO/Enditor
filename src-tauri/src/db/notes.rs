use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteMeta {
    pub id: String,
    pub file_path: String,
    pub title: String,
    pub excerpt: String,
    pub pinned: bool,
    pub remind_at: Option<i64>,
    pub remind_status: String, // "none" | "scheduled" | "triggered" | "acknowledged"
    pub sort_order: i64,
    pub updated_at: i64,
}

pub fn list_notes(conn: &Connection) -> Result<Vec<NoteMeta>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, file_path, title, excerpt, pinned, remind_at, remind_status, sort_order, updated_at
             FROM notes_index
             ORDER BY
               CASE
                 WHEN remind_status = 'triggered' THEN 0
                 WHEN remind_status = 'scheduled' AND remind_at IS NOT NULL THEN 1
                 ELSE 2
               END ASC,
               CASE
                 WHEN remind_status IN ('triggered', 'scheduled') THEN COALESCE(remind_at, 9223372036854775807)
                 ELSE 0
               END ASC,
               pinned DESC,
               sort_order ASC,
               updated_at DESC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(NoteMeta {
                id: row.get(0)?,
                file_path: row.get(1)?,
                title: row.get(2)?,
                excerpt: row.get(3)?,
                pinned: row.get::<_, i64>(4)? != 0,
                remind_at: row.get(5)?,
                remind_status: row.get(6)?,
                sort_order: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn upsert_note_index(conn: &Connection, note: &NoteMeta) -> Result<(), String> {
    conn.execute(
        "INSERT INTO notes_index (
            id, file_path, title, excerpt, pinned, remind_at, remind_status, sort_order, updated_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
            file_path = excluded.file_path,
            title = excluded.title,
            excerpt = excluded.excerpt,
            pinned = excluded.pinned,
            remind_at = excluded.remind_at,
            remind_status = excluded.remind_status,
            sort_order = excluded.sort_order,
            updated_at = excluded.updated_at",
        params![
            note.id,
            note.file_path,
            note.title,
            note.excerpt,
            if note.pinned { 1 } else { 0 },
            note.remind_at,
            note.remind_status,
            note.sort_order,
            note.updated_at,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_note_index(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM notes_index WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn find_due_reminders(conn: &Connection, now_ts: i64) -> Result<Vec<NoteMeta>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, file_path, title, excerpt, pinned, remind_at, remind_status, sort_order, updated_at
             FROM notes_index
             WHERE remind_status = 'scheduled' AND remind_at IS NOT NULL AND remind_at <= ?1",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![now_ts], |row| {
            Ok(NoteMeta {
                id: row.get(0)?,
                file_path: row.get(1)?,
                title: row.get(2)?,
                excerpt: row.get(3)?,
                pinned: row.get::<_, i64>(4)? != 0,
                remind_at: row.get(5)?,
                remind_status: row.get(6)?,
                sort_order: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn find_triggered_reminders(conn: &Connection) -> Result<Vec<NoteMeta>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, file_path, title, excerpt, pinned, remind_at, remind_status, sort_order, updated_at
             FROM notes_index
             WHERE remind_status = 'triggered'",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(NoteMeta {
                id: row.get(0)?,
                file_path: row.get(1)?,
                title: row.get(2)?,
                excerpt: row.get(3)?,
                pinned: row.get::<_, i64>(4)? != 0,
                remind_at: row.get(5)?,
                remind_status: row.get(6)?,
                sort_order: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

