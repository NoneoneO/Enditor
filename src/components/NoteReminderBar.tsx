import { Bell, BellOff, BellRing, Trash2 } from "lucide-react";
import { useNotesStore } from "@/stores/notesStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { NoteRemindAfterAction, NoteRemindRepeat } from "@/types";

const REPEAT_UNIT_LABEL: Record<Exclude<NoteRemindRepeat, "none">, string> = {
  hourly: "小时",
  daily: "天",
  weekly: "周",
  monthly: "月",
};

interface NoteReminderBarProps {
  noteId: string;
}

function toDatetimeLocalValue(tsSec: number | null): string {
  if (!tsSec) return "";
  const d = new Date(tsSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function NoteReminderBar({ noteId }: NoteReminderBarProps) {
  const { notes, updateNoteReminderConfig, ackReminder } = useNotesStore();
  const { tabs, closeTab, syncNoteTabContent } = useWorkspaceStore();

  const note = notes.find((n) => n.id === noteId);
  if (!note) return null;

  const isTriggered = note.remindStatus === "triggered";
  const isEnabled = Boolean(note.remindEnabled && note.remindAt);
  const repeat = note.remindRepeat || "none";
  const interval = Math.max(1, note.remindInterval || 1);

  const handleDismiss = async () => {
    await ackReminder(note.id);
    const refreshed = useNotesStore.getState().notes.find((n) => n.id === note.id);
    const openTab = tabs.find((t) => t.kind === "note" && t.filePath === note.id);
    if (!refreshed) {
      if (openTab) closeTab(openTab.id);
    } else if (openTab) {
      syncNoteTabContent(refreshed.id, refreshed.title, refreshed.content);
    }
  };

  const handleToggleEnabled = () => {
    if (!note.remindAt) {
      // Default to 15 minutes from now when enabling without a time set
      const defaultTs = Math.floor(Date.now() / 1000) + 15 * 60;
      void updateNoteReminderConfig(note.id, {
        remindAt: defaultTs,
        remindEnabled: true,
      });
      return;
    }
    void updateNoteReminderConfig(note.id, { remindEnabled: !note.remindEnabled });
  };

  return (
    <div className={`note-reminder-bar ${isTriggered ? "is-triggered" : ""}`}>
      <div className="note-reminder-group">
        {isTriggered ? (
          <span className="note-reminder-badge">
            <BellRing size={12} /> 提醒中
          </span>
        ) : (
          <span className="note-reminder-title">
            <Bell size={12} /> 提醒设置
          </span>
        )}

        <button
          type="button"
          className={`ghost-btn note-rem-btn ${isEnabled ? "is-on" : ""}`}
          onClick={handleToggleEnabled}
          title={isEnabled ? "点击停用此便签提醒" : "点击启用此便签提醒"}
        >
          {isEnabled ? <Bell size={11} /> : <BellOff size={11} />}
          {isEnabled ? "已启用" : "已停用"}
        </button>

        <input
          type="datetime-local"
          className="note-rem-input"
          value={toDatetimeLocalValue(note.remindAt)}
          onChange={(e) => {
            if (!e.target.value) {
              void updateNoteReminderConfig(note.id, { clearReminder: true });
              return;
            }
            const ts = Math.floor(new Date(e.target.value).getTime() / 1000);
            if (!Number.isNaN(ts)) {
              void updateNoteReminderConfig(note.id, {
                remindAt: ts,
                remindEnabled: true,
              });
            }
          }}
        />

        <label className="note-rem-field">
          <span>周期</span>
          <select
            className="note-rem-select"
            value={repeat}
            onChange={(e) =>
              void updateNoteReminderConfig(note.id, {
                remindRepeat: e.target.value as NoteRemindRepeat,
              })
            }
          >
            <option value="none">单次</option>
            <option value="hourly">按小时</option>
            <option value="daily">按天</option>
            <option value="weekly">按周</option>
            <option value="monthly">按月</option>
          </select>
        </label>

        {repeat !== "none" && (
          <label className="note-rem-field" title="重复间隔">
            <span>每</span>
            <input
              type="number"
              min={1}
              max={99}
              className="note-rem-interval"
              value={interval}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(parsed) && parsed >= 1) {
                  void updateNoteReminderConfig(note.id, {
                    remindInterval: Math.min(99, parsed),
                  });
                }
              }}
            />
            <span>{REPEAT_UNIT_LABEL[repeat]}</span>
          </label>
        )}

        <label className="note-rem-field">
          <span>持续</span>
          <select
            className="note-rem-select"
            value={String(note.remindDurationMins ?? 0)}
            onChange={(e) =>
              void updateNoteReminderConfig(note.id, {
                remindDurationMins: Number(e.target.value),
              })
            }
          >
            <option value="0">直到手动消除</option>
            <option value="5">5 分钟</option>
            <option value="15">15 分钟</option>
            <option value="30">30 分钟</option>
            <option value="60">60 分钟</option>
          </select>
        </label>

        <label className="note-rem-field">
          <span>提醒后</span>
          <select
            className="note-rem-select"
            value={note.remindAfterAction || "none"}
            onChange={(e) =>
              void updateNoteReminderConfig(note.id, {
                remindAfterAction: e.target.value as NoteRemindAfterAction,
              })
            }
          >
            <option value="none">保持不变</option>
            <option value="clear_checks">清空勾选项</option>
            <option value="delete">便签消失</option>
          </select>
        </label>

        <label
          className="note-rem-field note-rem-check"
          title="提醒到达前全部复选框已勾选则跳过提醒并按周期推进；提醒触发中勾选完最后一项自动消除"
        >
          <input
            type="checkbox"
            checked={Boolean(note.remindCompleteOnAllChecked)}
            onChange={(e) =>
              void updateNoteReminderConfig(note.id, {
                remindCompleteOnAllChecked: e.target.checked,
              })
            }
          />
          <span>所有任务完成时自动消除提醒</span>
        </label>
      </div>

      <div className="note-reminder-group">
        {isTriggered && (
          <button
            type="button"
            className="solid-btn note-rem-btn"
            onClick={() => void handleDismiss()}
          >
            消除当前提醒
          </button>
        )}
        {note.remindAt && !isTriggered && (
          <button
            type="button"
            className="ghost-btn note-rem-btn"
            onClick={() => void updateNoteReminderConfig(note.id, { clearReminder: true })}
            title="清除提醒时间"
          >
            <Trash2 size={11} /> 清除
          </button>
        )}
      </div>
    </div>
  );
}
