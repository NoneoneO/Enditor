import { useState } from "react";
import { Bell, BellRing, Pin, Plus, Trash2 } from "lucide-react";
import { useNotesStore } from "@/stores/notesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { NoteDocument } from "@/types";

interface NotesPanelProps {
  width: number;
}

function formatTs(ts: number): string {
  const d = new Date(ts * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}.${dd} ${hh}:${mi}`;
}

export function NotesPanel({ width }: NotesPanelProps) {
  const {
    notes,
    filterMode,
    createNote,
    toggleNoteCheckboxLine,
    setNoteReminder,
    toggleNotePinned,
    ackReminder,
    deleteNote,
    setFilterMode,
  } = useNotesStore();

  const { tabs, activeTabId, openNoteTab, syncNoteTabContent, closeTab } = useWorkspaceStore();
  const [editingReminderId, setEditingReminderId] = useState<string | null>(null);
  const [customDateTime, setCustomDateTime] = useState("");

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const visibleNotes =
    filterMode === "reminders"
      ? notes.filter((n) => n.remindStatus === "scheduled" || n.remindStatus === "triggered")
      : notes;

  const handleCreate = async () => {
    const doc = await createNote();
    if (doc) {
      openNoteTab(doc.id, doc.title, doc.content);
    }
  };

  const handleToggleCheck = async (note: NoteDocument, lineIdx: number) => {
    const updated = await toggleNoteCheckboxLine(note.id, lineIdx);
    const openTab = useWorkspaceStore
      .getState()
      .tabs.find((t) => t.kind === "note" && t.filePath === note.id);
    if (!updated) {
      if (openTab) closeTab(openTab.id);
    } else if (openTab) {
      syncNoteTabContent(updated.id, updated.title, updated.content);
    }
  };

  const handleDismissReminder = async (noteId: string) => {
    await ackReminder(noteId);
    const refreshed = useNotesStore.getState().notes.find((n) => n.id === noteId);
    const openTab = useWorkspaceStore
      .getState()
      .tabs.find((t) => t.kind === "note" && t.filePath === noteId);
    if (!refreshed) {
      if (openTab) closeTab(openTab.id);
    } else if (openTab) {
      syncNoteTabContent(refreshed.id, refreshed.title, refreshed.content);
    }
  };

  const applyQuickReminder = async (noteId: string, minutesFromNow: number) => {
    const ts = Math.floor(Date.now() / 1000) + minutesFromNow * 60;
    await setNoteReminder(noteId, ts);
    setEditingReminderId(null);
  };

  const applyCustomReminder = async (noteId: string) => {
    if (!customDateTime) return;
    const ms = Date.parse(customDateTime);
    if (!Number.isNaN(ms)) {
      await setNoteReminder(noteId, Math.floor(ms / 1000));
      setEditingReminderId(null);
      setCustomDateTime("");
    }
  };

  const renderNoteLines = (note: NoteDocument) => {
    const lines = note.content.split("\n");
    return lines.map((line, idx) => {
      const checkMatch = /^(\s*[-*+]\s+)\[([ xX])\]\s*(.*)$/.exec(line);
      if (checkMatch) {
        const checked = checkMatch[2].toLowerCase() === "x";
        return (
          <div
            key={idx}
            className={`note-line-check ${checked ? "done" : ""}`}
          >
            <label
              className="note-line-check-label"
              onClick={(e) => e.stopPropagation()}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => void handleToggleCheck(note, idx)}
              />
              <span>{checkMatch[3] || "待办项"}</span>
            </label>
          </div>
        );
      }
      if (/^#{1,3}\s+/.test(line)) {
        return (
          <div key={idx} className="note-heading">
            {line.replace(/^#{1,3}\s+/, "")}
          </div>
        );
      }
      if (!line.trim()) return <div key={idx} style={{ height: 4 }} />;
      return <div key={idx}>{line}</div>;
    });
  };

  return (
    <aside className="side-panel right" style={{ width }}>
      <div className="panel-header">
        <span>■ NOTES // {visibleNotes.length}</span>
        <div className="panel-header-actions">
          <button
            className={`icon-btn ${filterMode === "reminders" ? "active" : ""}`}
            onClick={() => setFilterMode(filterMode === "all" ? "reminders" : "all")}
            title="仅看带提醒的便签"
          >
            <Bell size={12} />
          </button>
          <button className="icon-btn" onClick={() => void handleCreate()} title="新建便签 (Ctrl+Alt+N)">
            <Plus size={14} />
          </button>
        </div>
      </div>

      <div className="notes-stream">
        {visibleNotes.length === 0 ? (
          <div className="empty-hint">
            <button className="solid-btn" onClick={() => void handleCreate()}>
              + 新建第一条便签
            </button>
          </div>
        ) : (
          visibleNotes.map((note, index) => {
            const isActive = activeTab?.kind === "note" && activeTab.filePath === note.id;
            const isTriggered = note.remindStatus === "triggered";
            const isScheduled = note.remindStatus === "scheduled" && note.remindAt;

            return (
              <div
                key={note.id}
                className={`note-entry ${isActive ? "active" : ""} ${
                  isTriggered ? "triggered" : ""
                }`}
                onClick={() => openNoteTab(note.id, note.title, note.content)}
              >
                <div className="note-meta-bar">
                  <span>
                    {String(index + 1).padStart(2, "0")} // {formatTs(note.updatedAt)}
                  </span>
                  <div
                    className="panel-header-actions"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isTriggered && note.remindAt && (
                      <span
                        className="note-reminder-tag triggered"
                        onClick={() => void handleDismissReminder(note.id)}
                        title="点击确认并消音"
                      >
                        ▲ REMIND {formatTs(note.remindAt).slice(6)}
                      </span>
                    )}
                    {isScheduled && note.remindAt && (
                      <span
                        className="note-reminder-tag"
                        onClick={() =>
                          setEditingReminderId(
                            editingReminderId === note.id ? null : note.id
                          )
                        }
                        title="修改提醒时间"
                      >
                        <BellRing size={10} />
                        {formatTs(note.remindAt)}
                      </span>
                    )}
                    <button
                      className={`icon-btn ${note.pinned ? "active" : ""}`}
                      onClick={() => void toggleNotePinned(note.id)}
                      title="置顶便签"
                    >
                      <Pin size={11} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() =>
                        setEditingReminderId(
                          editingReminderId === note.id ? null : note.id
                        )
                      }
                      title="设定提醒时间"
                    >
                      <Bell size={11} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => void deleteNote(note.id)}
                      title="删除便签"
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                <div className="note-body-preview">{renderNoteLines(note)}</div>

                {isTriggered && (
                  <div
                    className="reminder-quick-row"
                    style={{ marginTop: 8 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      className="solid-btn"
                      onClick={() => void handleDismissReminder(note.id)}
                    >
                      确认提醒
                    </button>
                    <button
                      className="ghost-btn"
                      onClick={() => void ackReminder(note.id, 10)}
                    >
                      推迟 10m
                    </button>
                  </div>
                )}

                {editingReminderId === note.id && (
                  <div
                    className="reminder-popover"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="reminder-quick-row">
                      <button
                        className="ghost-btn"
                        onClick={() => void applyQuickReminder(note.id, 15)}
                      >
                        +15m
                      </button>
                      <button
                        className="ghost-btn"
                        onClick={() => void applyQuickReminder(note.id, 60)}
                      >
                        +1h
                      </button>
                      <button
                        className="ghost-btn"
                        onClick={() => {
                          void setNoteReminder(note.id, null);
                          setEditingReminderId(null);
                        }}
                      >
                        清除提醒
                      </button>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <input
                        type="datetime-local"
                        value={customDateTime}
                        onChange={(e) => setCustomDateTime(e.target.value)}
                        style={{ flex: 1, fontSize: 11 }}
                      />
                      <button
                        className="solid-btn"
                        onClick={() => void applyCustomReminder(note.id)}
                      >
                        设定
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
