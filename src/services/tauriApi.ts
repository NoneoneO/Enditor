import { invoke } from "@tauri-apps/api/core";
import { open as dialogOpen, save as dialogSave } from "@tauri-apps/plugin-dialog";
import type {
  AppSettings,
  DirEntryItem,
  KeybindingItem,
  LspStatusItem,
  NoteDocument,
  NoteMeta,
  OpenedFilePayload,
  PdfOutlineInfo,
  PinnedItem,
  RecentFile,
  RestoredSession,
  SiblingImageItem,
  TabMeta,
} from "@/types";

export const isTauriRuntime = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function safeInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauriRuntime()) {
    throw new Error(`Not in Tauri runtime: ${cmd}`);
  }
  return invoke<T>(cmd, args);
}

export const tauriApi = {
  getAppInfo: () =>
    safeInvoke<{ version: string; isPortable: boolean; dataDir: string }>("get_app_info"),
  getStartupTimings: () =>
    safeInvoke<{
      profileEnabled: boolean;
      profileExit: boolean;
      profileOut: string | null;
      bootEpochMs: number;
      pathsMs: number;
      dbInitMs: number;
      settingsLoadMs: number;
      notesSyncMs: number;
      rustSetupDoneMs: number;
    }>("get_startup_timings"),
  reportStartupProfile: (report: Record<string, unknown>) =>
    safeInvoke<void>("report_startup_profile", { report }),
  takePendingOpenFiles: () => safeInvoke<string[]>("take_pending_open_files"),

  getSettings: () => safeInvoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) => safeInvoke<void>("save_settings", { settings }),
  getKeybindings: () => safeInvoke<KeybindingItem[]>("get_keybindings"),
  saveKeybindings: (items: KeybindingItem[]) => safeInvoke<void>("save_keybindings", { items }),

  openFile: (path: string, forceEncoding?: string) =>
    safeInvoke<OpenedFilePayload>("open_file", {
      path,
      forceEncoding: forceEncoding ?? null,
    }),
  readBinaryFile: (path: string) =>
    safeInvoke<ArrayBuffer>("read_binary_file", { path }),
  saveFile: (
    tabId: string,
    path: string,
    content: string,
    encoding: string,
    lineEnding: string
  ) =>
    safeInvoke<{ diskMtime: number; diskBlake3: string }>("save_file", {
      tabId,
      path,
      content,
      encoding,
      lineEnding,
    }),
  checkDiskFile: (path: string) =>
    safeInvoke<{ exists: boolean; diskMtime: number | null; diskBlake3: string | null }>(
      "check_disk_file",
      { path }
    ),

  readDirEntries: (path: string) => safeInvoke<DirEntryItem[]>("read_dir_entries", { path }),
  createFsEntry: (parentDir: string, name: string, isDir: boolean) =>
    safeInvoke<string>("create_fs_entry", { parentDir, name, isDir }),
  renameFsEntry: (oldPath: string, newName: string) =>
    safeInvoke<string>("rename_fs_entry", { oldPath, newName }),
  deleteFsEntry: (path: string) => safeInvoke<void>("delete_fs_entry", { path }),
  revealInExplorer: (path: string) => safeInvoke<void>("reveal_in_explorer", { path }),
  watchWorkspace: (rootDir: string) => safeInvoke<void>("watch_workspace", { rootDir }),
  watchOpenFiles: (paths: string[]) => safeInvoke<void>("watch_open_files", { paths }),

  restoreSession: () => safeInvoke<RestoredSession>("restore_session"),
  saveTabMeta: (tab: TabMeta) => safeInvoke<void>("save_tab_meta", { tab }),
  deleteTabMeta: (id: string) => safeInvoke<void>("delete_tab_meta", { id }),
  reorderTabs: (ids: string[]) => safeInvoke<void>("reorder_tabs", { ids }),
  saveShadowBuffer: (tabId: string, content: string) =>
    safeInvoke<void>("save_shadow_buffer", { tabId, content }),
  getWorkspaceState: (key: string) => safeInvoke<string | null>("get_workspace_state", { key }),
  setWorkspaceState: (key: string, value: string) =>
    safeInvoke<void>("set_workspace_state", { key, value }),

  listPinnedItems: () => safeInvoke<PinnedItem[]>("list_pinned_items"),
  togglePinItem: (path: string, itemType: "file" | "folder") =>
    safeInvoke<PinnedItem[]>("toggle_pin_item", { path, itemType }),
  reorderPinnedItems: (ids: string[]) => safeInvoke<void>("reorder_pinned_items", { ids }),

  listRecentFiles: () => safeInvoke<RecentFile[]>("list_recent_files"),
  removeRecentFile: (path: string) => safeInvoke<void>("remove_recent_file", { path }),
  clearRecentFiles: () => safeInvoke<void>("clear_recent_files"),

  listFileAliases: () => safeInvoke<Record<string, string>>("list_file_aliases"),
  setFileAlias: (path: string, alias: string) =>
    safeInvoke<Record<string, string>>("set_file_alias", { path, alias }),

  listNotes: () => safeInvoke<NoteMeta[]>("list_notes"),
  readNote: (id: string) => safeInvoke<NoteDocument>("read_note", { id }),
  upsertNote: (payload: {
    id?: string;
    content: string;
    pinned?: boolean;
    remindAt?: number | null;
    remindStatus?: string;
    remindEnabled?: boolean;
    remindRepeat?: string;
    remindInterval?: number;
    remindDurationMins?: number;
    remindAfterAction?: string;
    remindCompleteOnAllChecked?: boolean;
    sortOrder?: number;
  }) => safeInvoke<NoteDocument>("upsert_note", { payload }),
  deleteNote: (id: string) => safeInvoke<void>("delete_note", { id }),
  ackNoteReminder: (id: string, snoozeMinutes?: number) =>
    safeInvoke<NoteDocument>("ack_note_reminder", {
      id,
      snoozeMinutes: snoozeMinutes ?? null,
    }),

  lspOpenDocument: (language: string, uri: string, text: string, version: number) =>
    safeInvoke<void>("lsp_open_document", { language, uri, text, version }),
  lspChangeDocument: (language: string, uri: string, text: string, version: number) =>
    safeInvoke<void>("lsp_change_document", { language, uri, text, version }),
  lspCloseDocument: (language: string, uri: string) =>
    safeInvoke<void>("lsp_close_document", { language, uri }),
  lspRequest: <T = unknown>(language: string, method: string, params: unknown) =>
    safeInvoke<T>("lsp_request", { language, method, params }),
  lspStatus: () => safeInvoke<LspStatusItem[]>("lsp_status"),
  lspRestart: (language: string) => safeInvoke<void>("lsp_restart", { language }),

  listSiblingImages: (path: string) =>
    safeInvoke<SiblingImageItem[]>("list_sibling_images", { path }),
  getPdfOutline: (path: string) =>
    safeInvoke<PdfOutlineInfo>("get_pdf_outline", { path }),

  getMediaFileUrl: (path: string, version?: number) =>
    `http://enditor-media.localhost/file?path=${encodeURIComponent(path)}${
      version ? `&v=${version}` : ""
    }`,
  getMediaThumbUrl: (path: string, size = 280, version?: number) =>
    `http://enditor-media.localhost/thumb?path=${encodeURIComponent(path)}&size=${size}${
      version ? `&v=${version}` : ""
    }`,

  pickOpenFiles: async (defaultPath?: string): Promise<string[]> => {
    if (!isTauriRuntime()) return [];
    const selected = await dialogOpen({
      multiple: true,
      directory: false,
      defaultPath: defaultPath || undefined,
    });
    if (!selected) return [];
    return Array.isArray(selected) ? selected : [selected];
  },

  pickSingleFile: async (defaultPath?: string): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const selected = await dialogOpen({
      multiple: false,
      directory: false,
      defaultPath: defaultPath || undefined,
    });
    return typeof selected === "string" ? selected : null;
  },

  pickFolder: async (): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const selected = await dialogOpen({ multiple: false, directory: true });
    return typeof selected === "string" ? selected : null;
  },

  pickSavePath: async (
    defaultPath?: string,
    preferExt?: string
  ): Promise<string | null> => {
    if (!isTauriRuntime()) return null;
    const normalizedExt = preferExt?.replace(/^\./, "").toLowerCase();
    const filters =
      normalizedExt === "*"
        ? [{ name: "所有文件", extensions: ["*"] }]
        : normalizedExt === "md" || normalizedExt === "markdown"
        ? [
            { name: "Markdown 文档", extensions: ["md", "markdown"] },
            { name: "纯文本文件", extensions: ["txt"] },
            { name: "所有文件", extensions: ["*"] },
          ]
        : normalizedExt && normalizedExt !== "txt"
        ? [
            { name: `${normalizedExt.toUpperCase()} 文件`, extensions: [normalizedExt] },
            { name: "所有文件", extensions: ["*"] },
          ]
        : [
            { name: "纯文本文件", extensions: ["txt"] },
            { name: "Markdown 文档", extensions: ["md", "markdown"] },
            { name: "所有文件", extensions: ["*"] },
          ];
    const selected = await dialogSave({ defaultPath, filters });
    return selected ?? null;
  },
};
