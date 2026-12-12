use crate::db::notes::{delete_note_index, upsert_note_index, NoteMeta};
use crate::state::AppState;
use chrono::{DateTime, Days, Local, Months, NaiveTime, TimeZone, Utc};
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
    pub remind_enabled: bool,
    pub remind_repeat: String,       // "none" | "hourly" | "daily" | "weekly" | "monthly"
    pub remind_interval: i64,        // >= 1 (e.g. every N hours/days/weeks/months)
    pub remind_times: Vec<String>,   // optional daily HH:MM slots (e.g. ["09:00", "14:00", "21:00"])
    pub remind_duration_mins: i64,   // 0 = until manually dismissed
    pub remind_after_action: String, // "none" | "delete" | "clear_checks"
    pub remind_triggered_at: Option<i64>,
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
    pub remind_enabled: Option<bool>,
    pub remind_repeat: Option<String>,
    pub remind_interval: Option<i64>,
    pub remind_times: Option<Vec<String>>,
    pub remind_duration_mins: Option<i64>,
    pub remind_after_action: Option<String>,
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

fn normalize_remind_times(times: &[String]) -> Vec<String> {
    let mut parsed: Vec<(u32, u32)> = times
        .iter()
        .filter_map(|s| {
            let trimmed = s.trim();
            let (h_str, m_str) = trimmed.split_once(':')?;
            let h = h_str.parse::<u32>().ok()?;
            let m = m_str.parse::<u32>().ok()?;
            if h < 24 && m < 60 {
                Some((h, m))
            } else {
                None
            }
        })
        .collect();
    parsed.sort_unstable();
    parsed.dedup();
    parsed
        .into_iter()
        .map(|(h, m)| format!("{:02}:{:02}", h, m))
        .collect()
}

fn serialize_note_file(doc: &NoteDocument) -> String {
    let remind_line = match doc.remind_at {
        Some(ts) => ts.to_string(),
        None => "null".to_string(),
    };
    let triggered_line = match doc.remind_triggered_at {
        Some(ts) => ts.to_string(),
        None => "null".to_string(),
    };
    let times_line = doc.remind_times.join(",");
    format!(
        "---\nid: \"{}\"\npinned: {}\nremind_at: {}\nremind_status: \"{}\"\nremind_enabled: {}\nremind_repeat: \"{}\"\nremind_interval: {}\nremind_times: \"{}\"\nremind_duration_mins: {}\nremind_after_action: \"{}\"\nremind_triggered_at: {}\nsort_order: {}\nupdated_at: {}\n---\n{}",
        doc.id,
        doc.pinned,
        remind_line,
        doc.remind_status,
        doc.remind_enabled,
        doc.remind_repeat,
        doc.remind_interval.max(1),
        times_line,
        doc.remind_duration_mins,
        doc.remind_after_action,
        triggered_line,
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
    let mut remind_enabled: Option<bool> = None;
    let mut remind_repeat = "none".to_string();
    let mut remind_interval: i64 = 1;
    let mut remind_times: Vec<String> = Vec::new();
    let mut remind_duration_mins: i64 = 0;
    let mut remind_after_action = "none".to_string();
    let mut remind_triggered_at: Option<i64> = None;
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
                        "remind_enabled" => remind_enabled = Some(val == "true"),
                        "remind_repeat" if !val.is_empty() => remind_repeat = val.to_string(),
                        "remind_interval" => {
                            remind_interval = val.parse::<i64>().unwrap_or(1).max(1)
                        }
                        "remind_times" => {
                            if !val.is_empty() {
                                let raw_list: Vec<String> = val
                                    .split(',')
                                    .map(|s| s.trim().to_string())
                                    .filter(|s| !s.is_empty())
                                    .collect();
                                remind_times = normalize_remind_times(&raw_list);
                            }
                        }
                        "remind_duration_mins" => {
                            remind_duration_mins = val.parse::<i64>().unwrap_or(0)
                        }
                        "remind_after_action" if !val.is_empty() => {
                            remind_after_action = val.to_string()
                        }
                        "remind_triggered_at" => remind_triggered_at = val.parse::<i64>().ok(),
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

    let enabled = remind_enabled.unwrap_or_else(|| {
        remind_at.is_some() && remind_status != "disabled" && remind_status != "none"
    });
    let (title, _) = extract_title_and_excerpt(body);
    NoteDocument {
        id,
        title,
        content: body.to_string(),
        pinned,
        remind_at,
        remind_status,
        remind_enabled: enabled,
        remind_repeat,
        remind_interval,
        remind_times,
        remind_duration_mins,
        remind_after_action,
        remind_triggered_at,
        sort_order,
        updated_at,
    }
}

fn clear_markdown_checkboxes(content: &str) -> String {
    content
        .lines()
        .map(|line| {
            let trimmed_start = line.trim_start();
            let indent_len = line.len() - trimmed_start.len();
            let indent = &line[..indent_len];
            for prefix in ["- [x]", "- [X]", "* [x]", "* [X]", "+ [x]", "+ [X]"] {
                if let Some(rest) = trimmed_start.strip_prefix(prefix) {
                    let bullet = &prefix[..1];
                    return format!("{}{} [ ]{}", indent, bullet, rest);
                }
            }
            line.to_string()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn next_repeat_timestamp(
    base: i64,
    repeat: &str,
    interval: i64,
    times: &[String],
    now: i64,
) -> Option<i64> {
    let step_n = interval.max(1);

    if repeat == "daily" && !times.is_empty() {
        let mut parsed_times: Vec<NaiveTime> = times
            .iter()
            .filter_map(|s| NaiveTime::parse_from_str(s.trim(), "%H:%M").ok())
            .collect();
        parsed_times.sort_unstable();
        parsed_times.dedup();
        if !parsed_times.is_empty() {
            let now_local = DateTime::<Utc>::from_timestamp(now, 0)?.with_timezone(&Local);
            let base_local = DateTime::<Utc>::from_timestamp(base, 0)?.with_timezone(&Local);
            let now_date = now_local.date_naive();
            let base_date = base_local.date_naive();

            let mut day = if step_n == 1 {
                now_date
            } else if base_date >= now_date {
                base_date
            } else {
                let diff = (now_date - base_date).num_days();
                let steps = diff / step_n;
                base_date.checked_add_days(Days::new((steps * step_n) as u64))?
            };

            for _ in 0..16 {
                for t in &parsed_times {
                    let naive_dt = day.and_time(*t);
                    let candidate = Local
                        .from_local_datetime(&naive_dt)
                        .earliest()
                        .or_else(|| Local.from_local_datetime(&naive_dt).latest());
                    if let Some(dt) = candidate {
                        if dt.timestamp() > now {
                            return Some(dt.timestamp());
                        }
                    }
                }
                day = day.checked_add_days(Days::new(step_n as u64))?;
            }
            return None;
        }
    }

    if repeat == "monthly" {
        let mut dt = DateTime::<Utc>::from_timestamp(base, 0)?.with_timezone(&Local);
        let step_u32 = u32::try_from(step_n).unwrap_or(1).max(1);
        while dt.timestamp() <= now {
            dt = dt.checked_add_months(Months::new(step_u32))?;
        }
        return Some(dt.timestamp());
    }

    if repeat == "daily" || repeat == "weekly" {
        let days_step = if repeat == "weekly" {
            step_n * 7
        } else {
            step_n
        };
        let mut dt = DateTime::<Utc>::from_timestamp(base, 0)?.with_timezone(&Local);
        while dt.timestamp() <= now {
            dt = dt.checked_add_days(Days::new(days_step as u64))?;
        }
        return Some(dt.timestamp());
    }

    if repeat == "hourly" {
        let step = 3_600 * step_n;
        let mut next = base;
        while next <= now {
            next += step;
        }
        return Some(next);
    }

    None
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

fn persist_note_doc(state: &AppState, doc: &NoteDocument) -> Result<(), String> {
    let path = state.paths.notes_dir.join(format!("{}.md", doc.id));
    fs::write(&path, serialize_note_file(doc)).map_err(|e| format!("保存便签失败: {}", e))?;
    let (title, excerpt) = extract_title_and_excerpt(&doc.content);
    let meta = NoteMeta {
        id: doc.id.clone(),
        file_path: path.to_string_lossy().to_string(),
        title,
        excerpt,
        pinned: doc.pinned,
        remind_at: doc.remind_at,
        remind_status: doc.remind_status.clone(),
        sort_order: doc.sort_order,
        updated_at: doc.updated_at,
    };
    let conn = state.db.lock().unwrap();
    upsert_note_index(&conn, &meta)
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
    let remind_repeat = payload
        .remind_repeat
        .clone()
        .unwrap_or_else(|| existing.as_ref().map(|e| e.remind_repeat.clone()).unwrap_or_else(|| "none".into()));
    let remind_interval = payload
        .remind_interval
        .unwrap_or_else(|| existing.as_ref().map(|e| e.remind_interval).unwrap_or(1))
        .max(1);
    let remind_times = payload
        .remind_times
        .as_ref()
        .map(|list| normalize_remind_times(list))
        .unwrap_or_else(|| existing.as_ref().map(|e| e.remind_times.clone()).unwrap_or_default());
    let remind_duration_mins = payload
        .remind_duration_mins
        .unwrap_or_else(|| existing.as_ref().map(|e| e.remind_duration_mins).unwrap_or(0));
    let remind_after_action = payload
        .remind_after_action
        .unwrap_or_else(|| existing.as_ref().map(|e| e.remind_after_action.clone()).unwrap_or_else(|| "none".into()));

    let mut remind_at = if payload.remind_status.as_deref() == Some("none") {
        None
    } else {
        payload
            .remind_at
            .or_else(|| existing.as_ref().and_then(|e| e.remind_at))
    };

    let remind_enabled = payload.remind_enabled.unwrap_or_else(|| {
        if payload.remind_status.as_deref() == Some("none") || payload.remind_status.as_deref() == Some("disabled") {
            false
        } else if payload.remind_at.is_some() {
            true
        } else {
            existing.as_ref().map(|e| e.remind_enabled).unwrap_or(false)
        }
    });

    let now = Utc::now().timestamp();
    let schedule_config_changed = payload.remind_times.is_some()
        || payload.remind_interval.is_some()
        || payload.remind_repeat.is_some();
    if remind_enabled {
        if remind_repeat == "daily"
            && !remind_times.is_empty()
            && (schedule_config_changed || remind_at.is_none() || remind_at.unwrap_or(0) <= now)
        {
            let base = remind_at.unwrap_or(now);
            if let Some(next_ts) =
                next_repeat_timestamp(base, &remind_repeat, remind_interval, &remind_times, now)
            {
                remind_at = Some(next_ts);
            }
        } else if let Some(ts) = remind_at {
            if ts <= now {
                if let Some(next_ts) =
                    next_repeat_timestamp(ts, &remind_repeat, remind_interval, &remind_times, now)
                {
                    remind_at = Some(next_ts);
                }
            }
        }
    }

    let remind_status = if let Some(explicit) = payload.remind_status {
        explicit
    } else if remind_at.is_none() {
        "none".to_string()
    } else if !remind_enabled {
        "disabled".to_string()
    } else {
        let prev_status = existing
            .as_ref()
            .map(|e| e.remind_status.as_str())
            .unwrap_or("none");
        if payload.remind_at.is_some()
            || payload.remind_enabled == Some(true)
            || schedule_config_changed
        {
            "scheduled".to_string()
        } else if prev_status == "triggered" || prev_status == "scheduled" || prev_status == "acknowledged" {
            prev_status.to_string()
        } else {
            "scheduled".to_string()
        }
    };

    let remind_triggered_at = if remind_status == "triggered" {
        existing.as_ref().and_then(|e| e.remind_triggered_at)
    } else {
        None
    };

    let (title, _) = extract_title_and_excerpt(&payload.content);
    let doc = NoteDocument {
        id,
        title,
        content: payload.content,
        pinned,
        remind_at,
        remind_status,
        remind_enabled,
        remind_repeat,
        remind_interval,
        remind_times,
        remind_duration_mins,
        remind_after_action,
        remind_triggered_at,
        sort_order,
        updated_at: now,
    };

    persist_note_doc(state, &doc)?;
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

pub fn mark_note_triggered(state: &AppState, id: &str, now: i64) -> Result<NoteDocument, String> {
    let mut doc = read_note_doc(state, id)?;
    doc.remind_status = "triggered".to_string();
    doc.remind_triggered_at = Some(now);
    persist_note_doc(state, &doc)?;
    Ok(doc)
}

/// Completes/dismisses a triggered reminder, applying repeat & after-action rules.
/// Returns Ok(None) if the note was deleted by `remind_after_action == "delete"`.
pub fn finalize_note_reminder(state: &AppState, id: &str) -> Result<Option<NoteDocument>, String> {
    let mut doc = read_note_doc(state, id)?;
    let now = Utc::now().timestamp();

    if doc.remind_after_action == "delete" {
        delete_note_doc(state, id)?;
        return Ok(None);
    }

    if doc.remind_after_action == "clear_checks" {
        doc.content = clear_markdown_checkboxes(&doc.content);
        let (title, _) = extract_title_and_excerpt(&doc.content);
        doc.title = title;
    }

    doc.remind_triggered_at = None;
    if doc.remind_enabled {
        if let Some(base) = doc.remind_at {
            if let Some(next_ts) = next_repeat_timestamp(
                base,
                &doc.remind_repeat,
                doc.remind_interval,
                &doc.remind_times,
                now,
            ) {
                doc.remind_at = Some(next_ts);
                doc.remind_status = "scheduled".to_string();
            } else {
                doc.remind_status = "acknowledged".to_string();
            }
        } else {
            doc.remind_status = "acknowledged".to_string();
        }
    } else {
        doc.remind_status = if doc.remind_at.is_some() {
            "disabled".to_string()
        } else {
            "none".to_string()
        };
    }

    doc.updated_at = now;
    persist_note_doc(state, &doc)?;
    Ok(Some(doc))
}

pub fn ack_note_reminder(
    state: &AppState,
    id: &str,
    snooze_minutes: Option<i64>,
) -> Result<NoteDocument, String> {
    if let Some(mins) = snooze_minutes {
        let mut doc = read_note_doc(state, id)?;
        doc.remind_at = Some(Utc::now().timestamp() + mins * 60);
        doc.remind_status = "scheduled".to_string();
        doc.remind_enabled = true;
        doc.remind_triggered_at = None;
        doc.updated_at = Utc::now().timestamp();
        persist_note_doc(state, &doc)?;
        return Ok(doc);
    }

    match finalize_note_reminder(state, id)? {
        Some(doc) => Ok(doc),
        None => {
            // Note was deleted per after-action rule; return a minimal tombstoned doc
            Ok(NoteDocument {
                id: id.to_string(),
                title: String::new(),
                content: String::new(),
                pinned: false,
                remind_at: None,
                remind_status: "deleted".to_string(),
                remind_enabled: false,
                remind_repeat: "none".to_string(),
                remind_interval: 1,
                remind_times: Vec::new(),
                remind_duration_mins: 0,
                remind_after_action: "delete".to_string(),
                remind_triggered_at: None,
                sort_order: 0,
                updated_at: Utc::now().timestamp(),
            })
        }
    }
}
