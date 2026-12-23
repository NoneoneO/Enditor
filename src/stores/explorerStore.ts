import { create } from "zustand";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import type { DirEntryItem, PinnedItem, RecentFile } from "@/types";

export function normalizeAliasPathKey(p: string | null | undefined): string {
  if (!p) return "";
  let s = p.trim().replace(/^\\\\\?\\/, "").replace(/\//g, "\\");
  while (s.length > 3 && s.endsWith("\\")) {
    s = s.slice(0, -1);
  }
  return s.toLowerCase();
}

interface ExplorerState {
  rootDir: string | null;
  dirCache: Record<string, DirEntryItem[]>;
  expandedDirs: Record<string, boolean>;
  filterText: string;
  pinnedItems: PinnedItem[];
  recentFiles: RecentFile[];
  fileAliases: Record<string, string>;
  recentCollapsed: boolean;

  initExplorer: (wsState: Record<string, string>) => Promise<void>;
  openWorkspaceFolder: (folderPath?: string) => Promise<void>;
  refreshDir: (dirPath: string) => Promise<void>;
  toggleDirExpand: (dirPath: string) => Promise<void>;
  setFilterText: (text: string) => void;
  togglePin: (path: string, itemType: "file" | "folder") => Promise<void>;
  setFileAlias: (path: string, alias: string) => Promise<void>;
  refreshRecentFiles: () => Promise<void>;
  removeRecentFile: (path: string) => Promise<void>;
  clearRecentFiles: () => Promise<void>;
  toggleRecentCollapsed: () => void;
}

export const useExplorerStore = create<ExplorerState>((set, get) => ({
  rootDir: null,
  dirCache: {},
  expandedDirs: {},
  filterText: "",
  pinnedItems: [],
  recentFiles: [],
  fileAliases: {},
  recentCollapsed: false,

  initExplorer: async (wsState) => {
    if (!isTauriRuntime()) return;
    const [pins, recents, aliases] = await Promise.all([
      tauriApi.listPinnedItems().catch(() => []),
      tauriApi.listRecentFiles().catch(() => []),
      tauriApi.listFileAliases().catch(() => ({})),
    ]);
    const recentCollapsed = wsState.recent_collapsed === "true";
    set({ pinnedItems: pins, recentFiles: recents, fileAliases: aliases, recentCollapsed });

    if (wsState.root_dir) {
      await get().openWorkspaceFolder(wsState.root_dir);
    }
  },

  openWorkspaceFolder: async (folderPath) => {
    const target = folderPath ?? (await tauriApi.pickFolder());
    if (!target) return;
    const entries = await tauriApi.readDirEntries(target).catch(() => []);
    set({
      rootDir: target,
      dirCache: { [target]: entries },
      expandedDirs: { [target]: true },
    });
    if (isTauriRuntime()) {
      tauriApi.watchWorkspace(target).catch(() => {});
    }
  },

  refreshDir: async (dirPath) => {
    if (!isTauriRuntime()) return;
    const entries = await tauriApi.readDirEntries(dirPath).catch(() => []);
    set({ dirCache: { ...get().dirCache, [dirPath]: entries } });
  },

  toggleDirExpand: async (dirPath) => {
    const expanded = !!get().expandedDirs[dirPath];
    if (!expanded && !get().dirCache[dirPath]) {
      await get().refreshDir(dirPath);
    }
    set({
      expandedDirs: { ...get().expandedDirs, [dirPath]: !expanded },
    });
  },

  setFilterText: (text) => set({ filterText: text }),

  togglePin: async (path, itemType) => {
    if (!isTauriRuntime()) return;
    const next = await tauriApi.togglePinItem(path, itemType);
    set({ pinnedItems: next });
  },

  setFileAlias: async (path, alias) => {
    const trimmed = alias.trim();
    const key = normalizeAliasPathKey(path);
    if (!key) return;
    if (!isTauriRuntime()) {
      const next = { ...get().fileAliases };
      if (trimmed) next[key] = trimmed;
      else delete next[key];
      set({ fileAliases: next });
      return;
    }
    const next = await tauriApi.setFileAlias(path, trimmed);
    set({ fileAliases: next });
  },

  refreshRecentFiles: async () => {
    if (!isTauriRuntime()) return;
    const recents = await tauriApi.listRecentFiles().catch(() => []);
    set({ recentFiles: recents });
  },

  removeRecentFile: async (path) => {
    if (!isTauriRuntime()) return;
    await tauriApi.removeRecentFile(path);
    set({ recentFiles: get().recentFiles.filter((r) => r.path !== path) });
  },

  clearRecentFiles: async () => {
    if (!isTauriRuntime()) return;
    await tauriApi.clearRecentFiles();
    set({ recentFiles: [] });
  },

  toggleRecentCollapsed: () => {
    const next = !get().recentCollapsed;
    set({ recentCollapsed: next });
    if (isTauriRuntime()) {
      tauriApi.setWorkspaceState("recent_collapsed", String(next)).catch(() => {});
    }
  },
}));
