use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinnedItem {
    pub id: String,
    pub path: String,
    pub item_type: String, // "file" | "folder"
    pub label: String,
    pub sort_order: i64,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentFile {
    pub path: String,
    pub file_name: String,
    pub last_opened_at: i64,
    pub last_encoding: Option<String>,
}

pub fn list_pinned_items(conn: &Connection) -> Result<Vec<PinnedItem>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, path, item_type, label, sort_order, created_at
             FROM pinned_items ORDER BY sort_order ASC, created_at ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(PinnedItem {
                id: row.get(0)?,
                path: row.get(1)?,
                item_type: row.get(2)?,
                label: row.get(3)?,
                sort_order: row.get(4)?,
                created_at: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn toggle_pin_item(
    conn: &Connection,
    path: &str,
    item_type: &str,
) -> Result<Vec<PinnedItem>, String> {
    let existing: Option<String> = conn
        .query_row(
            "SELECT id FROM pinned_items WHERE path = ?1",
            params![path],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if let Some(id) = existing {
        conn.execute("DELETE FROM pinned_items WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
    } else {
        let label = Path::new(path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(path)
            .to_string();
        let next_order: i64 = conn
            .query_row(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM pinned_items",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);
        conn.execute(
            "INSERT INTO pinned_items (id, path, item_type, label, sort_order, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                Uuid::new_v4().to_string(),
                path,
                item_type,
                label,
                next_order,
                Utc::now().timestamp(),
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    list_pinned_items(conn)
}

pub fn reorder_pinned_items(conn: &Connection, ids: &[String]) -> Result<(), String> {
    for (idx, id) in ids.iter().enumerate() {
        conn.execute(
            "UPDATE pinned_items SET sort_order = ?1 WHERE id = ?2",
            params![idx as i64, id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn list_recent_files(conn: &Connection, limit: usize) -> Result<Vec<RecentFile>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT path, file_name, last_opened_at, last_encoding
             FROM recent_files ORDER BY last_opened_at DESC LIMIT ?1",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(params![limit as i64], |row| {
            Ok(RecentFile {
                path: row.get(0)?,
                file_name: row.get(1)?,
                last_opened_at: row.get(2)?,
                last_encoding: row.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn record_recent_file(
    conn: &Connection,
    path: &str,
    encoding: &str,
    limit: usize,
) -> Result<(), String> {
    let file_name = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(path)
        .to_string();

    conn.execute(
        "INSERT INTO recent_files (path, file_name, last_opened_at, last_encoding)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(path) DO UPDATE SET
            file_name = excluded.file_name,
            last_opened_at = excluded.last_opened_at,
            last_encoding = excluded.last_encoding",
        params![path, file_name, Utc::now().timestamp(), encoding],
    )
    .map_err(|e| e.to_string())?;

    // Prune older entries beyond limit
    conn.execute(
        "DELETE FROM recent_files WHERE path NOT IN (
            SELECT path FROM recent_files ORDER BY last_opened_at DESC LIMIT ?1
         )",
        params![limit as i64],
    )
    .map_err(|e| e.to_string())?;

    Ok(())
}

pub fn remove_recent_file(conn: &Connection, path: &str) -> Result<(), String> {
    conn.execute("DELETE FROM recent_files WHERE path = ?1", params![path])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn clear_recent_files(conn: &Connection) -> Result<(), String> {
    conn.execute("DELETE FROM recent_files", [])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn normalize_alias_key(path: &str) -> String {
    let mut s = path
        .trim()
        .trim_start_matches(r"\\?\")
        .replace('/', "\\");
    while s.len() > 3 && s.ends_with('\\') {
        s.pop();
    }
    s.to_lowercase()
}

pub fn list_file_aliases(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT path_key, alias FROM file_aliases")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut map = HashMap::new();
    for r in rows {
        let (k, v) = r.map_err(|e| e.to_string())?;
        map.insert(k, v);
    }
    Ok(map)
}

pub fn set_file_alias(
    conn: &Connection,
    path: &str,
    alias: &str,
) -> Result<HashMap<String, String>, String> {
    let key = normalize_alias_key(path);
    if key.is_empty() {
        return list_file_aliases(conn);
    }
    let trimmed = alias.trim();
    if trimmed.is_empty() {
        conn.execute("DELETE FROM file_aliases WHERE path_key = ?1", params![key])
            .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO file_aliases (path_key, alias, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(path_key) DO UPDATE SET
                alias = excluded.alias,
                updated_at = excluded.updated_at",
            params![key, trimmed, Utc::now().timestamp()],
        )
        .map_err(|e| e.to_string())?;
    }
    list_file_aliases(conn)
}
