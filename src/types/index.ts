export type TabKind = "file" | "untitled" | "note" | "diff" | "image" | "pdf";
export type ViewMode = "wysiwyg" | "source";
export type LineEnding = "CRLF" | "LF";

export interface TabMeta {
  id: string;
  kind: TabKind;
  filePath: string | null;
  title: string;
  encoding: string;
  lineEnding: LineEnding;
  isDirty: boolean;
  isLargeFile: boolean;
  diskMtime: number | null;
  diskBlake3: string | null;
  cursorOffset: number;
  scrollTop: number;
  viewMode: ViewMode;
  sortOrder: number;
}

export interface DiffTabPayload {
  leftTitle: string;
  rightTitle: string;
  leftContent: string;
  rightContent: string;
  leftPath?: string | null;
  rightPath?: string | null;
  leftEncoding?: string;
  rightEncoding?: string;
  leftLineEnding?: LineEnding;
  rightLineEnding?: LineEnding;
  leftDirty?: boolean;
  rightDirty?: boolean;
  unified: boolean;
}

export interface EditorTab extends TabMeta {
  content: string;
  externalChanged?: boolean;
  diff?: DiffTabPayload;
}

export interface OpenedFilePayload {
  path: string;
  title: string;
  content: string;
  encoding: string;
  lineEnding: LineEnding;
  isLargeFile: boolean;
  sizeBytes: number;
  diskMtime: number;
  diskBlake3: string;
}

export interface DirEntryItem {
  name: string;
  path: string;
  isDir: boolean;
  sizeBytes: number;
}

export interface PinnedItem {
  id: string;
  path: string;
  itemType: "file" | "folder";
  label: string;
  sortOrder: number;
  createdAt: number;
}

export interface RecentFile {
  path: string;
  fileName: string;
  lastOpenedAt: number;
  lastEncoding: string | null;
}

export interface NoteMeta {
  id: string;
  filePath: string;
  title: string;
  excerpt: string;
  pinned: boolean;
  remindAt: number | null;
  remindStatus: "none" | "scheduled" | "triggered" | "acknowledged" | "disabled";
  sortOrder: number;
  updatedAt: number;
}

export type NoteRemindRepeat = "none" | "hourly" | "daily" | "weekly" | "monthly";
export type NoteRemindAfterAction = "none" | "delete" | "clear_checks";

export interface NoteDocument {
  id: string;
  title: string;
  content: string;
  pinned: boolean;
  remindAt: number | null;
  remindStatus: "none" | "scheduled" | "triggered" | "acknowledged" | "disabled" | "deleted";
  remindEnabled: boolean;
  remindRepeat: NoteRemindRepeat;
  remindInterval: number;
  remindDurationMins: number;
  remindAfterAction: NoteRemindAfterAction;
  remindCompleteOnAllChecked: boolean;
  remindTriggeredAt?: number | null;
  sortOrder: number;
  updatedAt: number;
}

export type DotSkyWeatherKind =
  | "clear"
  | "partly"
  | "cloud"
  | "drizzle"
  | "rain"
  | "storm"
  | "snow"
  | "sleet"
  | "mist"
  | "windy"
  | "heat";

export type WeatherBgMode = "off" | "auto" | DotSkyWeatherKind | "sunny" | "cloudy";

export interface AppSettings {
  theme: "light" | "dark";
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  wordWrap: boolean;
  largeFileThresholdMB: number;
  minimizeToTray: boolean;
  recentFilesEnabled: boolean;
  recentFilesLimit: number;
  showToolbar: boolean;
  reminderToastEnabled: boolean;
  explorerExtensions: string;
  weatherBgMode: WeatherBgMode;
  weatherCity: string;
}

export interface KeybindingItem {
  key: string;
  command: string;
}

export interface LspStatusItem {
  language: string;
  running: boolean;
  command: string;
  error: string | null;
}

export interface SiblingImageItem {
  path: string;
  name: string;
  size: number;
  modifiedMs: number;
}

export interface PdfOutlineItem {
  title: string;
  page: number;
  level: number;
}

export interface PdfOutlineInfo {
  pageCount: number;
  items: PdfOutlineItem[];
}

export interface LspDiagnostic {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  severity?: number; // 1=Error, 2=Warning, 3=Info, 4=Hint
  message: string;
  source?: string;
}

export interface RestoredSession {
  tabs: Array<{
    meta: TabMeta;
    content: string;
    externalChanged: boolean;
  }>;
  workspaceState: Record<string, string>;
}
