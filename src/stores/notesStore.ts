import { create } from "zustand";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import type { NoteDocument } from "@/types";

const noteSaveTimers = new Map<string, number>();

interface NotesState {
  notes: NoteDocument[];
  filterMode: "all" | "reminders";
  loading: boolean;

  loadNotes: () => Promise<void>;
  createNote: () => Promise<NoteDocument | null>;
  updateNoteContent: (id: string, content: string, immediate?: boolean) => Promise<void>;
  toggleNoteCheckboxLine: (id: string, lineIndex: number) => Promise<NoteDocument | null>;
  setNoteReminder: (id: string, remindAt: number | null) => Promise<void>;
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
            sortOrder: m.sortOrder,
            updatedAt: m.updatedAt,
          }))
        )
      );
      set({ notes: docs, loading: false });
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

    const persist = () => {
      tauriApi.upsertNote({ id, content }).catch(() => {});
    };

    if (immediate) {
      persist();
      return;
    }
    const prev = noteSaveTimers.get(id);
    if (prev) window.clearTimeout(prev);
    noteSaveTimers.set(id, window.setTimeout(persist, 250));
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
    const target = get().notes.find((n) => n.id === id);
    if (!target) return;
    const remindStatus = remindAt ? "scheduled" : "none";
    set({
      notes: get().notes.map((n) =>
        n.id === id ? { ...n, remindAt, remindStatus } : n
      ),
    });
    if (isTauriRuntime()) {
      await tauriApi.upsertNote({
        id,
        content: target.content,
        remindAt,
        remindStatus,
      });
      await get().loadNotes();
    }
  },

  toggleNotePinned: async (id) => {
    const target = get().notes.find((n) => n.id === id);
    if (!target) return;
    const nextPinned = !target.pinned;
    set({
      notes: get().notes.map((n) => (n.id === id ? { ...n, pinned: nextPinned } : n)),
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
      notes: get().notes
        .map((n) => (idSet.has(n.id) ? { ...n, remindStatus: "triggered" as const } : n))
        .sort((a, b) => {
          const at = a.remindStatus === "triggered" ? 0 : 1;
          const bt = b.remindStatus === "triggered" ? 0 : 1;
          return at - bt;
        }),
    });
  },
}));
