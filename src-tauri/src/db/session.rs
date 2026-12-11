use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabMeta {
    pub id: String,
    pub kind: String,
    pub file_path: Option<String>,
    pub title: String,
    pub encoding: String,
    pub line_ending: String,
    pub is_dirty: bool,
    pub is_large_file: bool,
    pub disk_mtime: Option<i64>,
    pub disk_blake3: Option<String>,
    pub cursor_offset: i64,
    pub scroll_top: f64,
    pub view_mode: String,
    pub sort_order: i64,
}

pub fn list_tabs(conn: &Connection) -> Result<Vec<TabMeta>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, kind, file_path, title, encoding, line_ending, is_dirty, is_large_file,
                    disk_mtime, disk_blake3, cursor_offset, scroll_top, view_mode, sort_order
             FROM tabs ORDER BY sort_order ASC",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(TabMeta {
                id: row.get(0)?,
                kind: row.get(1)?,
                file_path: row.get(2)?,
                title: row.get(3)?,
                encoding: row.get(4)?,
                line_ending: row.get(5)?,
                is_dirty: row.get::<_, i64>(6)? != 0,
                is_large_file: row.get::<_, i64>(7)? != 0,
                disk_mtime: row.get(8)?,
                disk_blake3: row.get(9)?,
                cursor_offset: row.get(10)?,
                scroll_top: row.get(11)?,
                view_mode: row.get(12)?,
                sort_order: row.get(13)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn upsert_tab(conn: &Connection, tab: &TabMeta) -> Result<(), String> {
    conn.execute(
        "INSERT INTO tabs (
            id, kind, file_path, title, encoding, line_ending, is_dirty, is_large_file,
            disk_mtime, disk_blake3, cursor_offset, scroll_top, view_mode, sort_order
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(id) DO UPDATE SET
            kind = excluded.kind,
            file_path = excluded.file_path,
            title = excluded.title,
            encoding = excluded.encoding,
            line_ending = excluded.line_ending,
            is_dirty = excluded.is_dirty,
            is_large_file = excluded.is_large_file,
            disk_mtime = excluded.disk_mtime,
            disk_blake3 = excluded.disk_blake3,
            cursor_offset = excluded.cursor_offset,
            scroll_top = excluded.scroll_top,
            view_mode = excluded.view_mode,
            sort_order = excluded.sort_order",
        params![
            tab.id,
            tab.kind,
            tab.file_path,
            tab.title,
            tab.encoding,
            tab.line_ending,
            if tab.is_dirty { 1 } else { 0 },
            if tab.is_large_file { 1 } else { 0 },
            tab.disk_mtime,
            tab.disk_blake3,
            tab.cursor_offset,
            tab.scroll_top,
            tab.view_mode,
            tab.sort_order,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_tab(conn: &Connection, id: &str) -> Result<(), String> {
    conn.execute("DELETE FROM tabs WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn reorder_tabs(conn: &Connection, ids: &[String]) -> Result<(), String> {
    for (idx, id) in ids.iter().enumerate() {
        conn.execute(
            "UPDATE tabs SET sort_order = ?1 WHERE id = ?2",
            params![idx as i64, id],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn get_workspace_state(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    conn.query_row(
        "SELECT value FROM workspace_state WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(|e| e.to_string())
}

pub fn get_all_workspace_state(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM workspace_state")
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

pub fn set_workspace_state(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO workspace_state (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}
