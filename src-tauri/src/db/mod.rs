pub mod explorer;
pub mod notes;
pub mod session;

use rusqlite::{Connection, Result};
use std::path::Path;

pub fn init_db(db_path: &Path) -> Result<Connection> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS tabs (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL,
            file_path TEXT,
            title TEXT NOT NULL,
            encoding TEXT NOT NULL DEFAULT 'UTF-8',
            line_ending TEXT NOT NULL DEFAULT 'CRLF',
            is_dirty INTEGER NOT NULL DEFAULT 0,
            is_large_file INTEGER NOT NULL DEFAULT 0,
            disk_mtime INTEGER,
            disk_blake3 TEXT,
            cursor_offset INTEGER NOT NULL DEFAULT 0,
            scroll_top REAL NOT NULL DEFAULT 0,
            view_mode TEXT NOT NULL DEFAULT 'wysiwyg',
            sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS pinned_items (
            id TEXT PRIMARY KEY,
            path TEXT NOT NULL UNIQUE,
            item_type TEXT NOT NULL,
            label TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS recent_files (
            path TEXT PRIMARY KEY,
            file_name TEXT NOT NULL,
            last_opened_at INTEGER NOT NULL,
            last_encoding TEXT
        );

        CREATE TABLE IF NOT EXISTS notes_index (
            id TEXT PRIMARY KEY,
            file_path TEXT NOT NULL UNIQUE,
            title TEXT NOT NULL,
            excerpt TEXT NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            remind_at INTEGER,
            remind_status TEXT NOT NULL DEFAULT 'none',
            sort_order INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workspace_state (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS file_aliases (
            path_key TEXT PRIMARY KEY,
            alias TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );
        "#,
    )?;
    Ok(conn)
}
