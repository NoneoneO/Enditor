import { create } from "zustand";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import type { DiffTabPayload, EditorTab, LineEnding, TabMeta, ViewMode } from "@/types";

const shadowTimers = new Map<string, number>();
const inflightOpens = new Map<string, Promise<void>>();

function normalizePathKey(p: string | null | undefined): string {
  if (!p) return "";
  return p
    .trim()
    .replace(/^\\\\\?\\/, "")
    .replace(/\//g, "\\")
    .toLowerCase();
}

function toTabMeta(tab: EditorTab): TabMeta {
  return {
    id: tab.id,
    kind: tab.kind,
    filePath: tab.filePath,
    title: tab.title,
    encoding: tab.encoding,
    lineEnding: tab.lineEnding,
    isDirty: tab.isDirty,
    isLargeFile: tab.isLargeFile,
    diskMtime: tab.diskMtime,
    diskBlake3: tab.diskBlake3,
    cursorOffset: tab.cursorOffset,
    scrollTop: tab.scrollTop,
    viewMode: tab.viewMode,
    sortOrder: tab.sortOrder,
  };
}

function makeId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function getDefaultSaveTarget(tab: EditorTab): { defaultPath: string; preferExt: string } {
  if (tab.kind === "file" && tab.filePath) {
    const fileName = tab.filePath.split(/[\\/]/).pop() || "";
    const dotIdx = fileName.lastIndexOf(".");
    const ext = dotIdx > 0 && dotIdx < fileName.length - 1 ? fileName.slice(dotIdx + 1) : "*";
    return { defaultPath: tab.filePath, preferExt: ext };
  }

  if (tab.kind === "note") {
    const safeTitle =
      (tab.title || "Note").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "Note";
    const baseName = safeTitle.replace(/\.(txt|md|markdown)$/i, "");
    return { defaultPath: `${baseName}.md`, preferExt: "md" };
  }

  const hasMd =
    /^#{1,6}\s+\S/m.test(tab.content) ||
    /^\s*[-*+]\s+\[[ xX]\]\s/m.test(tab.content) ||
    /^```/m.test(tab.content) ||
    /^>\s+\S/m.test(tab.content) ||
    /^\|.+\|\s*\r?\n\|[\s:-]+\|/m.test(tab.content) ||
    /\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]]+\]\([^)]+\)/.test(tab.content);
  const preferExt: "md" | "txt" = hasMd ? "md" : "txt";
  const baseName = tab.title.replace(/\.(txt|md|markdown)$/i, "");
  return { defaultPath: `${baseName}.${preferExt}`, preferExt };
}

interface WorkspaceState {
  tabs: EditorTab[];
  activeTabId: string | null;
  leftPanelOpen: boolean;
  rightPanelOpen: boolean;
  leftWidth: number;
  rightWidth: number;
  cursorInfo: { line: number; col: number; chars: number };
  commandPaletteOpen: boolean;
  pendingCloseTabId: string | null;

  initSession: () => Promise<Record<string, string>>;
  setActiveTab: (id: string) => void;
  createUntitledTab: () => void;
  openFilePath: (path: string, forceEncoding?: string) => Promise<void>;
  replaceActiveImagePath: (path: string) => void;
  openNoteTab: (noteId: string, title: string, content: string) => void;
  openDiffTab: (title: string, payload: DiffTabPayload) => void;
  toggleDiffUnified: (tabId: string) => void;
  updateDiffSide: (tabId: string, side: "left" | "right", content: string) => void;
  saveDiffSide: (tabId: string, side: "left" | "right") => Promise<void>;
  updateTabContent: (tabId: string, content: string) => void;
  syncNoteTabContent: (noteId: string, title: string, content: string) => void;
  saveTabById: (tabId: string) => Promise<boolean>;
  saveTabAs: (tabId: string) => Promise<boolean>;
  saveActiveTab: () => Promise<void>;
  saveActiveTabAs: () => Promise<void>;
  requestCloseTab: (tabId: string) => void;
  cancelCloseTab: () => void;
  closeTab: (tabId: string) => void;
  closeOtherTabs: (keepTabId: string) => void;
  closeAllTabs: () => void;
  reopenActiveWithEncoding: (encoding: string) => Promise<void>;
  convertActiveEncoding: (encoding: string) => void;
  setActiveLineEnding: (le: LineEnding) => void;
  toggleActiveViewMode: () => void;
  resolveExternalConflict: (tabId: string, action: "keep" | "reload" | "diff") => Promise<void>;
  checkExternalChanges: (paths?: string[]) => Promise<void>;
  toggleLeftPanel: () => void;
  toggleRightPanel: () => void;
  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  setCursorInfo: (line: number, col: number, chars: number) => void;
  setCommandPaletteOpen: (open: boolean) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  tabs: [],
  activeTabId: null,
  leftPanelOpen: true,
  rightPanelOpen: true,
  leftWidth: 240,
  rightWidth: 268,
  cursorInfo: { line: 1, col: 1, chars: 0 },
  commandPaletteOpen: false,
  pendingCloseTabId: null,

  initSession: async () => {
    if (!isTauriRuntime()) {
      const demo: EditorTab = {
        id: makeId("tab"),
        kind: "untitled",
        filePath: null,
        title: "Welcome.md",
        encoding: "UTF-8",
        lineEnding: "CRLF",
        isDirty: false,
        isLargeFile: false,
        diskMtime: null,
        diskBlake3: null,
        cursorOffset: 0,
        scrollTop: 0,
        viewMode: "wysiwyg",
        sortOrder: 0,
        content: "# ENDITOR\n\n- [ ] 开始编辑 Markdown\n- [x] 已启用所见即所得实时预览\n\n> 简洁、极速、工业极简风格文本编辑器。\n",
      };
      set({ tabs: [demo], activeTabId: demo.id });
      return {};
    }

    try {
      const [session, pending] = await Promise.all([
        tauriApi.restoreSession(),
        tauriApi.takePendingOpenFiles().catch(() => [] as string[]),
      ]);
      const ws = session.workspaceState || {};
      const seenKeys = new Set<string>();
      const restoredTabs: EditorTab[] = [];
      for (const t of session.tabs) {
        if (t.meta.filePath && (t.meta.kind === "file" || t.meta.kind === "image" || t.meta.kind === "pdf")) {
          const key = `${t.meta.kind}:${normalizePathKey(t.meta.filePath)}`;
          if (seenKeys.has(key)) {
            tauriApi.deleteTabMeta(t.meta.id).catch(() => {});
            continue;
          }
          seenKeys.add(key);
        }
        restoredTabs.push({
          ...t.meta,
          content: t.content,
          externalChanged: t.externalChanged,
        });
      }

      const leftPanelOpen = ws.left_panel_open !== "false";
      const rightPanelOpen = ws.right_panel_open !== "false";
      const leftWidth = Number(ws.left_width) || 240;
      const rightWidth = Number(ws.right_width) || 268;
      const activeTabId =
        ws.active_tab_id && restoredTabs.some((t) => t.id === ws.active_tab_id)
          ? ws.active_tab_id
          : restoredTabs[0]?.id ?? null;

      set({
        tabs: restoredTabs,
        activeTabId,
        leftPanelOpen,
        rightPanelOpen,
        leftWidth,
        rightWidth,
      });

      for (const p of pending) {
        await get().openFilePath(p);
      }

      if (get().tabs.length === 0) {
        get().createUntitledTab();
      }
      return ws;
    } catch {
      get().createUntitledTab();
      return {};
    }
  },

  setActiveTab: (id) => {
    set({ activeTabId: id });
    if (isTauriRuntime()) {
      tauriApi.setWorkspaceState("active_tab_id", id).catch(() => {});
    }
  },

  createUntitledTab: () => {
    const tabs = get().tabs;
    const untitledCount = tabs.filter((t) => t.kind === "untitled").length + 1;
    const tab: EditorTab = {
      id: makeId("tab"),
      kind: "untitled",
      filePath: null,
      title: `Untitled-${untitledCount}.txt`,
      encoding: "UTF-8",
      lineEnding: "CRLF",
      isDirty: false,
      isLargeFile: false,
      diskMtime: null,
      diskBlake3: null,
      cursorOffset: 0,
      scrollTop: 0,
      viewMode: "wysiwyg",
      sortOrder: tabs.length,
      content: "",
    };
    set({ tabs: [...tabs, tab], activeTabId: tab.id });
    if (isTauriRuntime()) {
      tauriApi.saveTabMeta(toTabMeta(tab)).catch(() => {});
      tauriApi.setWorkspaceState("active_tab_id", tab.id).catch(() => {});
    }
  },

  openFilePath: async (path, forceEncoding) => {
    const reqKey = normalizePathKey(path);
    const inflightKey = `${reqKey}|${forceEncoding ?? ""}`;
    const running = inflightOpens.get(inflightKey);
    if (running) {
      return running;
    }

    const task = (async () => {
      const isImage = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(path);
      const isPdf = /\.pdf$/i.test(path);
      if (isImage || isPdf) {
        const kind = isPdf ? "pdf" : "image";
        const existingMedia = get().tabs.find(
          (t) => t.kind === kind && normalizePathKey(t.filePath) === reqKey
        );
        if (existingMedia) {
          get().setActiveTab(existingMedia.id);
          return;
        }
        const tabs = get().tabs;
        const title = path.split(/[\\/]/).pop() || path;
        const mediaTab: EditorTab = {
          id: makeId(kind),
          kind,
          filePath: path,
          title,
          encoding: "BINARY",
          lineEnding: "LF",
          isDirty: false,
          isLargeFile: false,
          diskMtime: null,
          diskBlake3: null,
          cursorOffset: 0,
          scrollTop: 0,
          viewMode: "source",
          sortOrder: tabs.length,
          content: "",
        };
        set({ tabs: [...tabs, mediaTab], activeTabId: mediaTab.id });
        if (isTauriRuntime()) {
          tauriApi.saveTabMeta(toTabMeta(mediaTab)).catch(() => {});
          tauriApi.setWorkspaceState("active_tab_id", mediaTab.id).catch(() => {});
        }
        return;
      }

      const existingBefore = get().tabs.find(
        (t) => t.kind === "file" && normalizePathKey(t.filePath) === reqKey
      );
      if (existingBefore && !forceEncoding) {
        get().setActiveTab(existingBefore.id);
        return;
      }

      const opened = await tauriApi.openFile(path, forceEncoding);
      const openedKey = normalizePathKey(opened.path);
      const isMd = /\.(md|markdown|mdx)$/i.test(opened.path);
      const viewMode: ViewMode = isMd && !opened.isLargeFile ? "wysiwyg" : "source";

      // Re-check after async open in case canonical path differs or another open finished concurrently
      const existing = get().tabs.find(
        (t) =>
          t.kind === "file" &&
          (normalizePathKey(t.filePath) === openedKey || normalizePathKey(t.filePath) === reqKey)
      );

      if (existing) {
        if (!forceEncoding) {
          get().setActiveTab(existing.id);
          return;
        }
        const updated: EditorTab = {
          ...existing,
          filePath: opened.path,
          content: opened.content,
          encoding: opened.encoding,
          lineEnding: opened.lineEnding,
          isLargeFile: opened.isLargeFile,
          diskMtime: opened.diskMtime,
          diskBlake3: opened.diskBlake3,
          isDirty: false,
          externalChanged: false,
          viewMode,
        };
        set({
          tabs: get().tabs.map((t) => (t.id === existing.id ? updated : t)),
          activeTabId: existing.id,
        });
        tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
        return;
      }

      const tabs = get().tabs;
      const newTab: EditorTab = {
        id: makeId("tab"),
        kind: "file",
        filePath: opened.path,
        title: opened.title,
        encoding: opened.encoding,
        lineEnding: opened.lineEnding,
        isDirty: false,
        isLargeFile: opened.isLargeFile,
        diskMtime: opened.diskMtime,
        diskBlake3: opened.diskBlake3,
        cursorOffset: 0,
        scrollTop: 0,
        viewMode,
        sortOrder: tabs.length,
        content: opened.content,
      };

      set({ tabs: [...tabs, newTab], activeTabId: newTab.id });
      tauriApi.saveTabMeta(toTabMeta(newTab)).catch(() => {});
      tauriApi.setWorkspaceState("active_tab_id", newTab.id).catch(() => {});
    })();

    inflightOpens.set(inflightKey, task);
    try {
      await task;
    } finally {
      inflightOpens.delete(inflightKey);
    }
  },

  replaceActiveImagePath: (path: string) => {
    const { tabs, activeTabId } = get();
    const active = tabs.find((t) => t.id === activeTabId);
    if (!active || active.kind !== "image") {
      void get().openFilePath(path);
      return;
    }
    const targetKey = normalizePathKey(path);
    if (normalizePathKey(active.filePath) === targetKey) return;

    const title = path.split(/[\\/]/).pop() || path;
    const updated: EditorTab = {
      ...active,
      filePath: path,
      title,
    };
    set({
      tabs: tabs.map((t) => (t.id === active.id ? updated : t)),
    });
    if (isTauriRuntime()) {
      tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
    }
  },

  openNoteTab: (noteId, title, content) => {
    const existing = get().tabs.find((t) => t.kind === "note" && t.filePath === noteId);
    if (existing) {
      set({
        tabs: get().tabs.map((t) =>
          t.id === existing.id ? { ...t, title, content } : t
        ),
        activeTabId: existing.id,
      });
      return;
    }
    const tabs = get().tabs;
    const noteTab: EditorTab = {
      id: `note_tab_${noteId}`,
      kind: "note",
      filePath: noteId,
      title,
      encoding: "UTF-8",
      lineEnding: "LF",
      isDirty: false,
      isLargeFile: false,
      diskMtime: null,
      diskBlake3: null,
      cursorOffset: 0,
      scrollTop: 0,
      viewMode: "wysiwyg",
      sortOrder: tabs.length,
      content,
    };
    set({ tabs: [...tabs, noteTab], activeTabId: noteTab.id });
    if (isTauriRuntime()) {
      tauriApi.saveTabMeta(toTabMeta(noteTab)).catch(() => {});
      tauriApi.setWorkspaceState("active_tab_id", noteTab.id).catch(() => {});
    }
  },

  openDiffTab: (title, payload) => {
    const tabs = get().tabs;
    const diffTab: EditorTab = {
      id: makeId("diff"),
      kind: "diff",
      filePath: null,
      title,
      encoding: "UTF-8",
      lineEnding: "CRLF",
      isDirty: false,
      isLargeFile: false,
      diskMtime: null,
      diskBlake3: null,
      cursorOffset: 0,
      scrollTop: 0,
      viewMode: "source",
      sortOrder: tabs.length,
      content: "",
      diff: payload,
    };
    set({ tabs: [...tabs, diffTab], activeTabId: diffTab.id });
  },

  toggleDiffUnified: (tabId) => {
    set({
      tabs: get().tabs.map((t) =>
        t.id === tabId && t.diff
          ? { ...t, diff: { ...t.diff, unified: !t.diff.unified } }
          : t
      ),
    });
  },

  updateDiffSide: (tabId, side, content) => {
    set({
      tabs: get().tabs.map((t) => {
        if (t.id !== tabId || !t.diff) return t;
        const nextDiff =
          side === "left"
            ? { ...t.diff, leftContent: content, leftDirty: true }
            : { ...t.diff, rightContent: content, rightDirty: true };
        return {
          ...t,
          isDirty: !!(nextDiff.leftDirty || nextDiff.rightDirty),
          diff: nextDiff,
        };
      }),
    });
  },

  saveDiffSide: async (tabId, side) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab?.diff) return;
    const d = tab.diff;
    let targetPath = side === "left" ? d.leftPath : d.rightPath;
    const content = side === "left" ? d.leftContent : d.rightContent;
    const encoding = (side === "left" ? d.leftEncoding : d.rightEncoding) || "UTF-8";
    const lineEnding = (side === "left" ? d.leftLineEnding : d.rightLineEnding) || "CRLF";

    if (!targetPath) {
      targetPath = await tauriApi.pickSavePath(
        side === "left" ? d.leftTitle : d.rightTitle
      );
      if (!targetPath) return;
    }

    const res = await tauriApi.saveFile(tab.id, targetPath, content, encoding, lineEnding);
    const savedName = targetPath.split(/[\\/]/).pop() || targetPath;

    set({
      tabs: get().tabs.map((t) => {
        if (t.id === tabId && t.diff) {
          const nextDiff: DiffTabPayload =
            side === "left"
              ? {
                  ...t.diff,
                  leftPath: targetPath,
                  leftTitle: savedName,
                  leftDirty: false,
                }
              : {
                  ...t.diff,
                  rightPath: targetPath,
                  rightTitle: savedName,
                  rightDirty: false,
                };
          return {
            ...t,
            isDirty: !!(nextDiff.leftDirty || nextDiff.rightDirty),
            diff: nextDiff,
          };
        }
        // Sync back to any open editor tab for the same file
        if (t.kind === "file" && t.filePath === targetPath) {
          return {
            ...t,
            content,
            isDirty: false,
            diskMtime: res.diskMtime,
            diskBlake3: res.diskBlake3,
          };
        }
        return t;
      }),
    });
  },

  updateTabContent: (tabId, content) => {
    const tabs = get().tabs;
    const target = tabs.find((t) => t.id === tabId);
    if (!target) return;

    const isNote = target.kind === "note";
    const updated: EditorTab = {
      ...target,
      content,
      isDirty: isNote ? false : true,
    };

    set({
      tabs: tabs.map((t) => (t.id === tabId ? updated : t)),
    });

    if (isTauriRuntime() && !isNote && target.kind !== "diff") {
      const prev = shadowTimers.get(tabId);
      if (prev) window.clearTimeout(prev);
      const timer = window.setTimeout(() => {
        tauriApi.saveShadowBuffer(tabId, content).catch(() => {});
        tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
      }, 300);
      shadowTimers.set(tabId, timer);
    }
  },

  syncNoteTabContent: (noteId, title, content) => {
    set({
      tabs: get().tabs.map((t) =>
        t.kind === "note" && t.filePath === noteId ? { ...t, title, content } : t
      ),
    });
  },

  saveTabById: async (tabId) => {
    const active = get().tabs.find((t) => t.id === tabId);
    if (
      !active ||
      active.kind === "diff" ||
      active.kind === "note" ||
      active.kind === "image" ||
      active.kind === "pdf"
    ) {
      return true;
    }

    let targetPath = active.filePath;
    if (!targetPath) {
      const { defaultPath, preferExt } = getDefaultSaveTarget(active);
      targetPath = await tauriApi.pickSavePath(defaultPath, preferExt);
      if (!targetPath) return false;
    }

    const pendingShadow = shadowTimers.get(active.id);
    if (pendingShadow) {
      window.clearTimeout(pendingShadow);
      shadowTimers.delete(active.id);
    }

    const res = await tauriApi.saveFile(
      active.id,
      targetPath,
      active.content,
      active.encoding,
      active.lineEnding
    );
    const fileName = targetPath.split(/[\\/]/).pop() || active.title;
    const targetKey = normalizePathKey(targetPath);
    const updated: EditorTab = {
      ...active,
      kind: "file",
      filePath: targetPath,
      title: fileName,
      isDirty: false,
      externalChanged: false,
      diskMtime: res.diskMtime,
      diskBlake3: res.diskBlake3,
    };

    const duplicateIds = get()
      .tabs.filter(
        (t) =>
          t.id !== active.id &&
          t.kind === "file" &&
          normalizePathKey(t.filePath) === targetKey
      )
      .map((t) => t.id);

    set({
      tabs: get()
        .tabs.filter((t) => !duplicateIds.includes(t.id))
        .map((t) => (t.id === active.id ? updated : t)),
    });
    if (isTauriRuntime()) {
      for (const dupId of duplicateIds) {
        tauriApi.deleteTabMeta(dupId).catch(() => {});
      }
      tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
    }
    return true;
  },

  saveTabAs: async (tabId) => {
    const active = get().tabs.find((t) => t.id === tabId);
    if (
      !active ||
      active.kind === "diff" ||
      active.kind === "image" ||
      active.kind === "pdf"
    ) {
      return false;
    }

    const { defaultPath, preferExt } = getDefaultSaveTarget(active);
    const targetPath = await tauriApi.pickSavePath(defaultPath, preferExt);
    if (!targetPath) return false;

    if (active.kind === "note") {
      await tauriApi.saveFile(
        active.id,
        targetPath,
        active.content,
        active.encoding,
        active.lineEnding
      );
      return true;
    }

    const pendingShadow = shadowTimers.get(active.id);
    if (pendingShadow) {
      window.clearTimeout(pendingShadow);
      shadowTimers.delete(active.id);
    }

    const res = await tauriApi.saveFile(
      active.id,
      targetPath,
      active.content,
      active.encoding,
      active.lineEnding
    );
    const fileName = targetPath.split(/[\\/]/).pop() || active.title;
    const targetKey = normalizePathKey(targetPath);
    const updated: EditorTab = {
      ...active,
      kind: "file",
      filePath: targetPath,
      title: fileName,
      isDirty: false,
      externalChanged: false,
      diskMtime: res.diskMtime,
      diskBlake3: res.diskBlake3,
    };

    const duplicateIds = get()
      .tabs.filter(
        (t) =>
          t.id !== active.id &&
          t.kind === "file" &&
          normalizePathKey(t.filePath) === targetKey
      )
      .map((t) => t.id);

    set({
      tabs: get()
        .tabs.filter((t) => !duplicateIds.includes(t.id))
        .map((t) => (t.id === active.id ? updated : t)),
    });
    if (isTauriRuntime()) {
      for (const dupId of duplicateIds) {
        tauriApi.deleteTabMeta(dupId).catch(() => {});
      }
      tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
    }
    return true;
  },

  saveActiveTab: async () => {
    const activeId = get().activeTabId;
    if (!activeId) return;
    const active = get().tabs.find((t) => t.id === activeId);
    if (active?.kind === "diff" && active.diff) {
      if (active.diff.leftDirty) await get().saveDiffSide(active.id, "left");
      if (active.diff.rightDirty) await get().saveDiffSide(active.id, "right");
      return;
    }
    await get().saveTabById(activeId);
  },

  saveActiveTabAs: async () => {
    const activeId = get().activeTabId;
    if (!activeId) return;
    await get().saveTabAs(activeId);
  },

  requestCloseTab: (tabId) => {
    const target = get().tabs.find((t) => t.id === tabId);
    if (!target) return;
    if (target.isDirty && target.kind !== "note" && target.kind !== "diff") {
      set({ pendingCloseTabId: tabId });
      return;
    }
    get().closeTab(tabId);
  },

  cancelCloseTab: () => set({ pendingCloseTabId: null }),

  closeTab: (tabId) => {
    const { tabs, activeTabId } = get();
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx === -1) return;

    const nextTabs = tabs.filter((t) => t.id !== tabId);
    let nextActive = activeTabId;
    if (activeTabId === tabId) {
      nextActive = nextTabs[Math.max(0, idx - 1)]?.id ?? null;
    }

    set({ tabs: nextTabs, activeTabId: nextActive, pendingCloseTabId: null });
    if (isTauriRuntime()) {
      tauriApi.deleteTabMeta(tabId).catch(() => {});
      if (nextActive) {
        tauriApi.setWorkspaceState("active_tab_id", nextActive).catch(() => {});
      }
    }
    if (nextTabs.length === 0) {
      get().createUntitledTab();
    }
  },

  closeOtherTabs: (keepTabId) => {
    const { tabs } = get();
    const others = tabs.filter((t) => t.id !== keepTabId);
    if (others.length === 0) return;

    const cleanIds = new Set(
      others
        .filter((t) => !(t.isDirty && t.kind !== "note" && t.kind !== "diff"))
        .map((t) => t.id)
    );
    const firstDirty = others.find((t) => !cleanIds.has(t.id));

    const nextTabs = tabs.filter((t) => !cleanIds.has(t.id));
    const nextActive = firstDirty ? firstDirty.id : keepTabId;

    set({
      tabs: nextTabs,
      activeTabId: nextActive,
      pendingCloseTabId: firstDirty ? firstDirty.id : null,
    });

    if (isTauriRuntime()) {
      for (const id of cleanIds) {
        tauriApi.deleteTabMeta(id).catch(() => {});
      }
      if (nextActive) {
        tauriApi.setWorkspaceState("active_tab_id", nextActive).catch(() => {});
      }
    }
  },

  closeAllTabs: () => {
    const { tabs } = get();
    if (tabs.length === 0) return;

    const cleanIds = new Set(
      tabs
        .filter((t) => !(t.isDirty && t.kind !== "note" && t.kind !== "diff"))
        .map((t) => t.id)
    );
    const firstDirty = tabs.find((t) => !cleanIds.has(t.id));

    const nextTabs = tabs.filter((t) => !cleanIds.has(t.id));
    const nextActive = firstDirty ? firstDirty.id : null;

    set({
      tabs: nextTabs,
      activeTabId: nextActive,
      pendingCloseTabId: firstDirty ? firstDirty.id : null,
    });

    if (isTauriRuntime()) {
      for (const id of cleanIds) {
        tauriApi.deleteTabMeta(id).catch(() => {});
      }
      if (nextActive) {
        tauriApi.setWorkspaceState("active_tab_id", nextActive).catch(() => {});
      }
    }

    if (nextTabs.length === 0) {
      get().createUntitledTab();
    }
  },

  reopenActiveWithEncoding: async (encoding) => {
    const active = get().tabs.find((t) => t.id === get().activeTabId);
    if (!active || !active.filePath || active.kind !== "file") return;
    await get().openFilePath(active.filePath, encoding);
  },

  convertActiveEncoding: (encoding) => {
    const active = get().tabs.find((t) => t.id === get().activeTabId);
    if (!active) return;
    const updated: EditorTab = { ...active, encoding, isDirty: true };
    set({
      tabs: get().tabs.map((t) => (t.id === active.id ? updated : t)),
    });
    if (isTauriRuntime()) {
      tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
    }
  },

  setActiveLineEnding: (le) => {
    const active = get().tabs.find((t) => t.id === get().activeTabId);
    if (!active) return;
    const updated: EditorTab = { ...active, lineEnding: le, isDirty: true };
    set({
      tabs: get().tabs.map((t) => (t.id === active.id ? updated : t)),
    });
    if (isTauriRuntime()) {
      tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
    }
  },

  toggleActiveViewMode: () => {
    const active = get().tabs.find((t) => t.id === get().activeTabId);
    if (!active || active.isLargeFile || active.kind === "diff") return;
    const nextMode: ViewMode = active.viewMode === "wysiwyg" ? "source" : "wysiwyg";
    const updated: EditorTab = { ...active, viewMode: nextMode };
    set({
      tabs: get().tabs.map((t) => (t.id === active.id ? updated : t)),
    });
    if (isTauriRuntime()) {
      tauriApi.saveTabMeta(toTabMeta(updated)).catch(() => {});
    }
  },

  resolveExternalConflict: async (tabId, action) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab || !tab.filePath) return;

    if (action === "keep") {
      let nextMtime = tab.diskMtime;
      let nextBlake3 = tab.diskBlake3;
      if (isTauriRuntime()) {
        const disk = await tauriApi.checkDiskFile(tab.filePath).catch(() => null);
        if (disk?.exists) {
          nextMtime = disk.diskMtime;
          nextBlake3 = disk.diskBlake3;
        }
      }
      set({
        tabs: get().tabs.map((t) =>
          t.id === tabId
            ? { ...t, externalChanged: false, diskMtime: nextMtime, diskBlake3: nextBlake3 }
            : t
        ),
      });
    } else if (action === "reload") {
      await get().openFilePath(tab.filePath, tab.encoding);
    } else if (action === "diff") {
      const disk = await tauriApi.openFile(tab.filePath, tab.encoding);
      get().openDiffTab(`DIFF // ${tab.title}`, {
        leftTitle: `${tab.title} (磁盘原文件)`,
        rightTitle: tab.isDirty ? `${tab.title} (未保存草稿)` : `${tab.title} (当前视图)`,
        leftContent: disk.content,
        rightContent: tab.content,
        leftPath: tab.filePath,
        rightPath: tab.filePath,
        leftEncoding: disk.encoding,
        rightEncoding: tab.encoding,
        leftLineEnding: disk.lineEnding,
        rightLineEnding: tab.lineEnding,
        unified: false,
      });
    }
  },

  checkExternalChanges: async (paths) => {
    if (!isTauriRuntime()) return;
    const filterKeys = paths && paths.length > 0
      ? new Set(paths.map((p) => normalizePathKey(p)).filter(Boolean))
      : null;

    const candidates = get().tabs.filter(
      (t) =>
        t.kind === "file" &&
        Boolean(t.filePath) &&
        (!filterKeys || filterKeys.has(normalizePathKey(t.filePath)))
    );
    if (candidates.length === 0) return;

    const updates = new Map<string, boolean>();
    await Promise.all(
      candidates.map(async (tab) => {
        if (!tab.filePath) return;
        const disk = await tauriApi.checkDiskFile(tab.filePath).catch(() => null);
        if (!disk || !disk.exists || !disk.diskBlake3) return;
        const latest = get().tabs.find((t) => t.id === tab.id);
        if (!latest || !latest.diskBlake3) return;
        const changed = disk.diskBlake3 !== latest.diskBlake3;
        if (Boolean(latest.externalChanged) !== changed) {
          updates.set(tab.id, changed);
        }
      })
    );

    if (updates.size === 0) return;
    set({
      tabs: get().tabs.map((t) =>
        updates.has(t.id) ? { ...t, externalChanged: updates.get(t.id) } : t
      ),
    });
  },

  toggleLeftPanel: () => {
    const next = !get().leftPanelOpen;
    set({ leftPanelOpen: next });
    if (isTauriRuntime()) {
      tauriApi.setWorkspaceState("left_panel_open", String(next)).catch(() => {});
    }
  },

  toggleRightPanel: () => {
    const next = !get().rightPanelOpen;
    set({ rightPanelOpen: next });
    if (isTauriRuntime()) {
      tauriApi.setWorkspaceState("right_panel_open", String(next)).catch(() => {});
    }
  },

  setLeftWidth: (w) => {
    const clamped = Math.max(180, Math.min(440, w));
    set({ leftWidth: clamped });
    if (isTauriRuntime()) {
      tauriApi.setWorkspaceState("left_width", String(clamped)).catch(() => {});
    }
  },

  setRightWidth: (w) => {
    const clamped = Math.max(210, Math.min(460, w));
    set({ rightWidth: clamped });
    if (isTauriRuntime()) {
      tauriApi.setWorkspaceState("right_width", String(clamped)).catch(() => {});
    }
  },

  setCursorInfo: (line, col, chars) => set({ cursorInfo: { line, col, chars } }),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),
}));
