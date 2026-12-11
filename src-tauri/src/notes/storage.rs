use crate::db::notes::{delete_note_index, upsert_note_index, NoteMeta};
use crate::state::AppState;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDocument {
    pub id: String,
    pub title: String,
    pub content: String,
    pub pinned: bool,
    pub remind_at: Option<i64>,
    pub remind_status: String,
    pub sort_order: i64,
    pub updated_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertNotePayload {
    pub id: Option<String>,
    pub content: String,
    pub pinned: Option<bool>,
    pub remind_at: Option<i64>,
    pub remind_status: Option<String>,
    pub sort_order: Option<i64>,
}

fn extract_title_and_excerpt(content: &str) -> (String, String) {
    let mut title = String::new();
    let mut lines = Vec::new();
    for raw in content.lines() {
        let trimmed = raw
            .trim()
            .trim_start_matches('#')
            .trim_start_matches("- [ ]")
            .trim_start_matches("- [x]")
            .trim_start_matches("- [X]")
            .trim_start_matches('>')
            .trim();
        if !trimmed.is_empty() {
            if title.is_empty() {
                title = trimmed.chars().take(48).collect();
            }
            lines.push(trimmed);
            if lines.len() >= 4 {
                break;
            }
        }
    }
    if title.is_empty() {
        title = "未命名便签".to_string();
    }
    let excerpt = lines.join("\n");
    (title, excerpt)
}

fn serialize_note_file(doc: &NoteDocument) -> String {
    let remind_line = match doc.remind_at {
        Some(ts) => ts.to_string(),
        None => "null".to_string(),
    };
    format!(
        "---\nid: \"{}\"\npinned: {}\nremind_at: {}\nremind_status: \"{}\"\nsort_order: {}\nupdated_at: {}\n---\n{}",
        doc.id,
        doc.pinned,
        remind_line,
        doc.remind_status,
        doc.sort_order,
        doc.updated_at,
        doc.content
    )
}

fn parse_note_file(path: &Path, raw: &str) -> NoteDocument {
    let fallback_id = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("note")
        .to_string();

    let mut id = fallback_id;
    let mut pinned = false;
    let mut remind_at: Option<i64> = None;
    let mut remind_status = "none".to_string();
    let mut sort_order: i64 = 0;
    let mut updated_at: i64 = Utc::now().timestamp();
    let mut body = raw;

    if let Some(after_open) = raw.strip_prefix("---\n") {
        if let Some(end_idx) = after_open.find("\n---\n") {
            let header = &after_open[..end_idx];
            body = &after_open[end_idx + 5..];
            for line in header.lines() {
                if let Some((k, v)) = line.split_once(':') {
                    let key = k.trim();
                    let val = v.trim().trim_matches('"');
                    match key {
                        "id" if !val.is_empty() => id = val.to_string(),
                        "pinned" => pinned = val == "true",
                        "remind_at" => remind_at = val.parse::<i64>().ok(),
                        "remind_status" if !val.is_empty() => remind_status = val.to_string(),
                        "sort_order" => sort_order = val.parse::<i64>().unwrap_or(0),
                        "updated_at" => {
                            updated_at = val.parse::<i64>().unwrap_or_else(|_| Utc::now().timestamp())
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    let (title, _) = extract_title_and_excerpt(body);
    NoteDocument {
        id,
        title,
        content: body.to_string(),
        pinned,
        remind_at,
        remind_status,
        sort_order,
        updated_at,
    }
}

pub fn sync_notes_directory(state: &AppState) -> Result<(), String> {
    let rd = fs::read_dir(&state.paths.notes_dir).map_err(|e| e.to_string())?;
    let conn = state.db.lock().unwrap();
    for entry in rd.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        if let Ok(raw) = fs::read_to_string(&p) {
            let doc = parse_note_file(&p, &raw);
            let (title, excerpt) = extract_title_and_excerpt(&doc.content);
            let meta = NoteMeta {
                id: doc.id,
                file_path: p.to_string_lossy().to_string(),
                title,
                excerpt,
                pinned: doc.pinned,
                remind_at: doc.remind_at,
                remind_status: doc.remind_status,
                sort_order: doc.sort_order,
                updated_at: doc.updated_at,
            };
            let _ = upsert_note_index(&conn, &meta);
        }
    }
    Ok(())
}

pub fn read_note_doc(state: &AppState, id: &str) -> Result<NoteDocument, String> {
    let path = state.paths.notes_dir.join(format!("{}.md", id));
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取便签失败: {}", e))?;
    Ok(parse_note_file(&path, &raw))
}

pub fn upsert_note_doc(state: &AppState, payload: UpsertNotePayload) -> Result<NoteDocument, String> {
    let id = payload
        .id
        .unwrap_or_else(|| format!("note_{}", Uuid::new_v4().simple()));
    let path = state.paths.notes_dir.join(format!("{}.md", id));
    let existing = fs::read_to_string(&path)
        .ok()
        .map(|raw| parse_note_file(&path, &raw));

    let pinned = payload
        .pinned
        .unwrap_or_else(|| existing.as_ref().map(|e| e.pinned).unwrap_or(false));
    let sort_order = payload
        .sort_order
        .unwrap_or_else(|| existing.as_ref().map(|e| e.sort_order).unwrap_or(0));

    let remind_at = if payload.remind_status.as_deref() == Some("none") {
        None
    } else {
        payload
            .remind_at
            .or_else(|| existing.as_ref().and_then(|e| e.remind_at))
    };

    let remind_status = payload.remind_status.unwrap_or_else(|| {
        if remind_at.is_some() {
            existing
                .as_ref()
                .map(|e| e.remind_status.clone())
                .filter(|s| s != "none")
                .unwrap_or_else(|| "scheduled".to_string())
        } else {
            "none".to_string()
        }
    });

    let now = Utc::now().timestamp();
    let (title, excerpt) = extract_title_and_excerpt(&payload.content);
    let doc = NoteDocument {
        id: id.clone(),
        title: title.clone(),
        content: payload.content,
        pinned,
        remind_at,
        remind_status: remind_status.clone(),
        sort_order,
        updated_at: now,
    };

    let serialized = serialize_note_file(&doc);
    fs::write(&path, serialized).map_err(|e| format!("保存便签失败: {}", e))?;

    let meta = NoteMeta {
        id,
        file_path: path.to_string_lossy().to_string(),
        title,
        excerpt,
        pinned,
        remind_at,
        remind_status,
        sort_order,
        updated_at: now,
    };
    let conn = state.db.lock().unwrap();
    upsert_note_index(&conn, &meta)?;
    Ok(doc)
}

pub fn delete_note_doc(state: &AppState, id: &str) -> Result<(), String> {
    let path = state.paths.notes_dir.join(format!("{}.md", id));
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    let conn = state.db.lock().unwrap();
    delete_note_index(&conn, id)
}

pub fn ack_note_reminder(
    state: &AppState,
    id: &str,
    snooze_minutes: Option<i64>,
) -> Result<NoteDocument, String> {
    let mut doc = read_note_doc(state, id)?;
    if let Some(mins) = snooze_minutes {
        doc.remind_at = Some(Utc::now().timestamp() + mins * 60);
        doc.remind_status = "scheduled".to_string();
    } else {
        doc.remind_status = "acknowledged".to_string();
    }
    doc.updated_at = Utc::now().timestamp();

    let path = state.paths.notes_dir.join(format!("{}.md", id));
    fs::write(&path, serialize_note_file(&doc)).map_err(|e| e.to_string())?;

    let conn = state.db.lock().unwrap();
    crate::db::notes::update_reminder_status(&conn, id, doc.remind_at, &doc.remind_status)?;
    Ok(doc)
}
