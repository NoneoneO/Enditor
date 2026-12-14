import { create } from "zustand";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import type { NoteDocument, NoteRemindAfterAction, NoteRemindRepeat } from "@/types";

const noteSaveTimers = new Map<string, number>();

function noteReminderRank(n: NoteDocument): number {
  if (n.remindStatus === "triggered") return 0;
  if (n.remindStatus === "scheduled" && n.remindAt !== null) return 1;
  return 2;
}

function sortNotes(list: NoteDocument[]): NoteDocument[] {
  return [...list].sort((a, b) => {
    const rankDiff = noteReminderRank(a) - noteReminderRank(b);
    if (rankDiff !== 0) return rankDiff;
    if (noteReminderRank(a) < 2) {
      const aAt = a.remindAt ?? Number.MAX_SAFE_INTEGER;
      const bAt = b.remindAt ?? Number.MAX_SAFE_INTEGER;
      if (aAt !== bAt) return aAt - bAt;
    }
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return b.updatedAt - a.updatedAt;
  });
}

interface NotesState {
  notes: NoteDocument[];
  filterMode: "all" | "reminders";
  loading: boolean;

  loadNotes: () => Promise<void>;
  createNote: () => Promise<NoteDocument | null>;
  updateNoteContent: (id: string, content: string, immediate?: boolean) => Promise<void>;
  toggleNoteCheckboxLine: (id: string, lineIndex: number) => Promise<NoteDocument | null>;
  setNoteReminder: (id: string, remindAt: number | null) => Promise<void>;
  updateNoteReminderConfig: (
    id: string,
    patch: {
      remindAt?: number | null;
      remindEnabled?: boolean;
      remindRepeat?: NoteRemindRepeat;
      remindInterval?: number;
      remindDurationMins?: number;
      remindAfterAction?: NoteRemindAfterAction;
      remindCompleteOnAllChecked?: boolean;
      clearReminder?: boolean;
    }
  ) => Promise<void>;
  toggleNotePinned: (id: string) => Promise<void>;
  ackReminder: (id: string, snoozeMinutes?: number) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  setFilterMode: (mode: "all" | "reminders") => void;
  markRemindersTriggered: (ids: string[]) => void;
}

export const useNotesStore = create<NotesState>((set, get) => ({
  notes: [],
  filterMode: "all",
  loading: false,

  loadNotes: async () => {
    if (!isTauriRuntime()) {
      set({
        notes: [
          {
            id: "demo_1",
            title: "今日待办",
            content: "# 今日待办\n- [ ] 检查 YAML 配置文件\n- [x] 测试 GB18030 编码保存",
            pinned: true,
            remindAt: null,
            remindStatus: "none",
            remindEnabled: false,
            remindRepeat: "none",
            remindInterval: 1,
            remindDurationMins: 0,
            remindAfterAction: "none",
            remindCompleteOnAllChecked: false,
            sortOrder: 0,
            updatedAt: Math.floor(Date.now() / 1000),
          },
        ],
      });
      return;
    }
    set({ loading: true });
    try {
      const metas = await tauriApi.listNotes();
      const docs = await Promise.all(
        metas.map((m) =>
          tauriApi.readNote(m.id).catch(() => ({
            id: m.id,
            title: m.title,
            content: m.excerpt,
            pinned: m.pinned,
            remindAt: m.remindAt,
            remindStatus: m.remindStatus,
            remindEnabled: m.remindAt !== null && m.remindStatus !== "disabled" && m.remindStatus !== "none",
            remindRepeat: "none" as const,
            remindInterval: 1,
            remindDurationMins: 0,
            remindAfterAction: "none" as const,
            remindCompleteOnAllChecked: false,
            sortOrder: m.sortOrder,
            updatedAt: m.updatedAt,
          }))
        )
      );
      set({ notes: sortNotes(docs), loading: false });
    } catch {
      set({ loading: false });
    }
  },

  createNote: async () => {
    const initialContent = "- [ ] 新便签\n";
    if (!isTauriRuntime()) {
      const doc: NoteDocument = {
        id: `note_${Date.now().toString(36)}`,
        title: "新便签",
        content: initialContent,
        pinned: false,
        remindAt: null,
        remindStatus: "none",
        remindEnabled: false,
        remindRepeat: "none",
        remindInterval: 1,
        remindDurationMins: 0,
        remindAfterAction: "none",
        remindCompleteOnAllChecked: false,
        sortOrder: 0,
        updatedAt: Math.floor(Date.now() / 1000),
      };
      set({ notes: [doc, ...get().notes] });
      return doc;
    }
    const created = await tauriApi.upsertNote({ content: initialContent });
    await get().loadNotes();
    return created;
  },

  updateNoteContent: async (id, content, immediate = false) => {
    const firstLine =
      content
        .split("\n")
        .map((l) => l.replace(/^[#>\-\s\[\]xX]+/, "").trim())
        .find((l) => l.length > 0) || "未命名便签";

    set({
      notes: get().notes.map((n) =>
        n.id === id
          ? { ...n, content, title: firstLine.slice(0, 48), updatedAt: Math.floor(Date.now() / 1000) }
          : n
      ),
    });

    if (!isTauriRuntime()) return;

    const persist = async () => {
      try {
        const saved = await tauriApi.upsertNote({ id, content });
        if (saved.remindStatus === "deleted") {
          set({ notes: get().notes.filter((n) => n.id !== id) });
        } else {
          set({
            notes: sortNotes(get().notes.map((n) => (n.id === id ? saved : n))),
          });
        }
      } catch {
        // ignore transient save errors
      }
    };

    const prev = noteSaveTimers.get(id);
    if (prev) {
      window.clearTimeout(prev);
      noteSaveTimers.delete(id);
    }

    if (immediate) {
      await persist();
      return;
    }
    noteSaveTimers.set(
      id,
      window.setTimeout(() => {
        noteSaveTimers.delete(id);
        void persist();
      }, 250)
    );
  },

  toggleNoteCheckboxLine: async (id, lineIndex) => {
    const target = get().notes.find((n) => n.id === id);
    if (!target) return null;
    const lines = target.content.split("\n");
    if (lineIndex < 0 || lineIndex >= lines.length) return null;

    const line = lines[lineIndex];
    if (/^(\s*[-*+]\s+)\[ \]/.test(line)) {
      lines[lineIndex] = line.replace(/^(\s*[-*+]\s+)\[ \]/, "$1[x]");
    } else if (/^(\s*[-*+]\s+)\[[xX]\]/.test(line)) {
      lines[lineIndex] = line.replace(/^(\s*[-*+]\s+)\[[xX]\]/, "$1[ ]");
    } else {
      return null;
    }

    const nextContent = lines.join("\n");
    await get().updateNoteContent(id, nextContent, true);
    return get().notes.find((n) => n.id === id) ?? null;
  },

  setNoteReminder: async (id, remindAt) => {
    await get().updateNoteReminderConfig(id, {
      remindAt,
      remindEnabled: Boolean(remindAt),
      clearReminder: !remindAt,
    });
  },

  updateNoteReminderConfig: async (id, patch) => {
    const target = get().notes.find((n) => n.id === id);
    if (!target) return;

    const nextRemindAt = patch.clearReminder
      ? null
      : patch.remindAt !== undefined
        ? patch.remindAt
        : target.remindAt;
    const nextEnabled = patch.clearReminder
      ? false
      : patch.remindEnabled !== undefined
        ? patch.remindEnabled
        : target.remindEnabled;
    const nextRepeat = patch.remindRepeat ?? target.remindRepeat ?? "none";
    const nextInterval = Math.max(1, Math.floor(patch.remindInterval ?? target.remindInterval ?? 1));
    const nextDuration = patch.remindDurationMins ?? target.remindDurationMins ?? 0;
    const nextAfterAction = patch.remindAfterAction ?? target.remindAfterAction ?? "none";
    const nextCompleteOnAllChecked =
      patch.remindCompleteOnAllChecked ?? target.remindCompleteOnAllChecked ?? false;

    const scheduleEdited =
      patch.clearReminder ||
      patch.remindAt !== undefined ||
      patch.remindEnabled !== undefined ||
      patch.remindRepeat !== undefined ||
      patch.remindInterval !== undefined;
    const nextStatus =
      patch.clearReminder || !nextRemindAt
        ? "none"
        : !nextEnabled
          ? "disabled"
          : !scheduleEdited && target.remindStatus === "triggered"
            ? "triggered"
            : "scheduled";

    set({
      notes: sortNotes(
        get().notes.map((n) =>
          n.id === id
            ? {
                ...n,
                remindAt: nextRemindAt,
                remindEnabled: nextEnabled,
                remindRepeat: nextRepeat,
                remindInterval: nextInterval,
                remindDurationMins: nextDuration,
                remindAfterAction: nextAfterAction,
                remindCompleteOnAllChecked: nextCompleteOnAllChecked,
                remindStatus: nextStatus,
              }
            : n
        )
      ),
    });

    if (isTauriRuntime()) {
      await tauriApi.upsertNote({
        id,
        content: target.content,
        remindAt: nextRemindAt,
        remindStatus: nextStatus,
        remindEnabled: nextEnabled,
        remindRepeat: nextRepeat,
        remindInterval: nextInterval,
        remindDurationMins: nextDuration,
        remindAfterAction: nextAfterAction,
        remindCompleteOnAllChecked: nextCompleteOnAllChecked,
      });
      await get().loadNotes();
    }
  },

  toggleNotePinned: async (id) => {
    const target = get().notes.find((n) => n.id === id);
    if (!target) return;
    const nextPinned = !target.pinned;
    set({
      notes: sortNotes(
        get().notes.map((n) => (n.id === id ? { ...n, pinned: nextPinned } : n))
      ),
    });
    if (isTauriRuntime()) {
      await tauriApi.upsertNote({
        id,
        content: target.content,
        pinned: nextPinned,
      });
      await get().loadNotes();
    }
  },

  ackReminder: async (id, snoozeMinutes) => {
    const pendingTimer = noteSaveTimers.get(id);
    if (pendingTimer) {
      window.clearTimeout(pendingTimer);
      noteSaveTimers.delete(id);
    }
    if (!isTauriRuntime()) {
      set({
        notes: get().notes.map((n) =>
          n.id === id
            ? {
                ...n,
                remindStatus: snoozeMinutes ? "scheduled" : "acknowledged",
                remindAt: snoozeMinutes
                  ? Math.floor(Date.now() / 1000) + snoozeMinutes * 60
                  : n.remindAt,
              }
            : n
        ),
      });
      return;
    }
    await tauriApi.ackNoteReminder(id, snoozeMinutes);
    await get().loadNotes();
  },

  deleteNote: async (id) => {
    set({ notes: get().notes.filter((n) => n.id !== id) });
    if (isTauriRuntime()) {
      await tauriApi.deleteNote(id).catch(() => {});
    }
  },

  setFilterMode: (mode) => set({ filterMode: mode }),

  markRemindersTriggered: (ids) => {
    const idSet = new Set(ids);
    set({
      notes: sortNotes(
        get().notes.map((n) =>
          idSet.has(n.id) ? { ...n, remindStatus: "triggered" as const } : n
        )
      ),
    });
  },
}));
