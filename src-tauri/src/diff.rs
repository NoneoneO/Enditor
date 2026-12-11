use serde::Serialize;
use similar::{ChangeTag, TextDiff};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub tag: String, // "equal" | "insert" | "delete"
    pub old_line: Option<usize>,
    pub new_line: Option<usize>,
    pub text: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSummary {
    pub added: usize,
    pub removed: usize,
    pub lines: Vec<DiffLine>,
}

pub fn compute_text_diff(left: &str, right: &str) -> DiffSummary {
    let diff = TextDiff::from_lines(left, right);
    let mut added = 0usize;
    let mut removed = 0usize;
    let mut lines = Vec::new();

    for change in diff.iter_all_changes() {
        let tag = match change.tag() {
            ChangeTag::Equal => "equal",
            ChangeTag::Insert => {
                added += 1;
                "insert"
            }
            ChangeTag::Delete => {
                removed += 1;
                "delete"
            }
        };
        lines.push(DiffLine {
            tag: tag.to_string(),
            old_line: change.old_index().map(|i| i + 1),
            new_line: change.new_index().map(|i| i + 1),
            text: change.value().to_string(),
        });
    }

    DiffSummary {
        added,
        removed,
        lines,
    }
}
