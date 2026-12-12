import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileDiff,
  FilePlus,
  FileText,
  Filter,
  Folder,
  FolderOpen,
  FolderPlus,
  Pin,
  PinOff,
  Trash2,
  X,
} from "lucide-react";
import { tauriApi } from "@/services/tauriApi";
import { useExplorerStore } from "@/stores/explorerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { DirEntryItem } from "@/types";

interface ExplorerPanelProps {
  width: number;
}

interface ContextMenuState {
  x: number;
  y: number;
  path: string;
  name: string;
  isDir: boolean;
  parentDir?: string;
  isRecent?: boolean;
}

function parseExtensionList(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => (s.startsWith(".") ? s : `.${s}`));
}

export function ExplorerPanel({ width }: ExplorerPanelProps) {
  const {
    rootDir,
    dirCache,
    expandedDirs,
    filterText,
    pinnedItems,
    recentFiles,
    recentCollapsed,
    openWorkspaceFolder,
    refreshDir,
    toggleDirExpand,
    setFilterText,
    togglePin,
    refreshRecentFiles,
    removeRecentFile,
    clearRecentFiles,
    toggleRecentCollapsed,
  } = useExplorerStore();

  const { settings, updateSettings } = useSettingsStore();
  const { openFilePath, tabs, activeTabId, openDiffTab } = useWorkspaceStore();

  const [workspaceCollapsed, setWorkspaceCollapsed] = useState(false);
  const [extEditorOpen, setExtEditorOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [ctxMenu]);

  const openContextMenu = (
    e: React.MouseEvent,
    info: Omit<ContextMenuState, "x" | "y">
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ x: e.clientX, y: e.clientY, ...info });
  };

  const pinnedPathSet = new Set(pinnedItems.map((p) => p.path));
  const allowedExts = parseExtensionList(settings.explorerExtensions || "");
  const isRootPinned = rootDir ? pinnedPathSet.has(rootDir) : false;
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activeFilePath =
    activeTab && activeTab.kind !== "note" && activeTab.kind !== "diff" && activeTab.filePath
      ? activeTab.filePath.toLowerCase()
      : null;

  const handleOpenFile = async (path: string) => {
    await openFilePath(path);
    await refreshRecentFiles();
  };

  const handleDiffWithActive = async (path: string, name: string) => {
    const active = tabs.find((t) => t.id === activeTabId);
    if (!active || active.kind === "image" || active.kind === "pdf") return;
    const other = await tauriApi.openFile(path);
    openDiffTab(`DIFF // ${active.title} vs ${name}`, {
      leftTitle: active.title,
      rightTitle: name,
      leftContent: active.content,
      rightContent: other.content,
      leftPath: active.filePath,
      rightPath: other.path,
      leftEncoding: active.encoding,
      rightEncoding: other.encoding,
      leftLineEnding: active.lineEnding,
      rightLineEnding: other.lineEnding,
      unified: false,
    });
  };

  const handleCreate = async (isDir: boolean) => {
    if (!rootDir) return;
    const name = window.prompt(isDir ? "新建文件夹名称:" : "新建文件名称:");
    if (!name?.trim()) return;
    await tauriApi.createFsEntry(rootDir, name.trim(), isDir);
    await refreshDir(rootDir);
  };

  const handleDelete = async (entry: DirEntryItem, parentDir: string) => {
    if (!window.confirm(`确定将 "${entry.name}" 移入回收站？`)) return;
    await tauriApi.deleteFsEntry(entry.path);
    await refreshDir(parentDir);
  };

  const renderTree = (dirPath: string, depth: number) => {
    const items = dirCache[dirPath] || [];
    const lowerFilter = filterText.trim().toLowerCase();

    return items
      .filter((item) => {
        if (item.isDir) return true;
        const lowerName = item.name.toLowerCase();
        if (allowedExts.length > 0 && !allowedExts.some((ext) => lowerName.endsWith(ext))) {
          return false;
        }
        if (lowerFilter && !lowerName.includes(lowerFilter)) {
          return false;
        }
        return true;
      })
      .map((item) => {
        const isExpanded = !!expandedDirs[item.path];
        const isPinned = pinnedPathSet.has(item.path);
        const isActive = !item.isDir && activeFilePath === item.path.toLowerCase();

        return (
          <div key={item.path}>
            <div
              className={`tree-row ${isActive ? "active" : ""}`}
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => {
                if (item.isDir) void toggleDirExpand(item.path);
                else void handleOpenFile(item.path);
              }}
              onContextMenu={(e) =>
                openContextMenu(e, {
                  path: item.path,
                  name: item.name,
                  isDir: item.isDir,
                  parentDir: dirPath,
                })
              }
              title={item.path}
            >
              {item.isDir ? (
                isExpanded ? (
                  <ChevronDown size={13} />
                ) : (
                  <ChevronRight size={13} />
                )
              ) : (
                <FileText size={13} style={{ opacity: 0.65 }} />
              )}
              {item.isDir && <Folder size={13} />}
              <span className="row-label">{item.name}</span>

              <span className="row-actions" onClick={(e) => e.stopPropagation()}>
                {!item.isDir &&
                  !/\.(pdf|png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(item.name) && (
                    <button
                      className="icon-btn"
                      onClick={() => void handleDiffWithActive(item.path, item.name)}
                      title="与当前标签对比 (Diff)"
                    >
                      <FileDiff size={12} />
                    </button>
                  )}
                <button
                  className="icon-btn"
                  onClick={() => void togglePin(item.path, item.isDir ? "folder" : "file")}
                  title={isPinned ? "取消置顶" : "Pin 到置顶区"}
                >
                  {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
                </button>
                <button
                  className="icon-btn"
                  onClick={() => void handleDelete(item, dirPath)}
                  title="移入回收站"
                >
                  <Trash2 size={12} />
                </button>
              </span>
            </div>

            {item.isDir && isExpanded && renderTree(item.path, depth + 1)}
          </div>
        );
      });
  };

  return (
    <aside className="side-panel left" style={{ width }}>
      <div className="panel-header">
        <span>■ EXPLORER</span>
        <div className="panel-header-actions">
          <button
            className="icon-btn"
            onClick={() => void openWorkspaceFolder()}
            title="打开文件夹"
          >
            <FolderOpen size={13} />
          </button>
          <button
            className="icon-btn"
            onClick={() => void handleCreate(false)}
            title="新建文件"
          >
            <FilePlus size={13} />
          </button>
          <button
            className="icon-btn"
            onClick={() => void handleCreate(true)}
            title="新建文件夹"
          >
            <FolderPlus size={13} />
          </button>
          <button
            className={`icon-btn ${extEditorOpen ? "active" : ""}`}
            onClick={() => setExtEditorOpen((v) => !v)}
            title="编辑扩展名过滤规则"
          >
            <Filter size={12} />
          </button>
          <button
            className={`icon-btn ${settings.recentFilesEnabled ? "active" : ""}`}
            onClick={() =>
              void updateSettings({ recentFilesEnabled: !settings.recentFilesEnabled })
            }
            title={settings.recentFilesEnabled ? "关闭历史文件功能" : "启用历史文件功能"}
          >
            <Clock size={13} />
          </button>
        </div>
      </div>

      <div className="explorer-search">
        <input
          type="text"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="过滤文件名..."
        />
      </div>

      {extEditorOpen && (
        <div className="explorer-search" style={{ background: "var(--bg-sidebar)" }}>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 10,
              color: "var(--text-secondary)",
              marginBottom: 4,
            }}
          >
            扩展名过滤（留空显示全部）
          </div>
          <input
            type="text"
            value={settings.explorerExtensions}
            onChange={(e) =>
              void updateSettings({ explorerExtensions: e.target.value })
            }
            placeholder=".md,.txt,.yaml,.yml,.json"
          />
        </div>
      )}

      <div className="explorer-scroll">
        {/* 1. PINNED SECTION */}
        {pinnedItems.length > 0 && (
          <div className="explorer-section">
            <div className="explorer-section-head">
              <span>■ PINNED ({pinnedItems.length})</span>
            </div>
            {pinnedItems.map((item) => {
              const isActive = item.itemType === "file" && activeFilePath === item.path.toLowerCase();
              return (
              <div
                key={item.id}
                className={`tree-row ${isActive ? "active" : ""}`}
                style={{ paddingLeft: 12 }}
                onClick={() => {
                  if (item.itemType === "folder") void openWorkspaceFolder(item.path);
                  else void handleOpenFile(item.path);
                }}
                onContextMenu={(e) =>
                  openContextMenu(e, {
                    path: item.path,
                    name: item.label,
                    isDir: item.itemType === "folder",
                  })
                }
                title={item.path}
              >
                {item.itemType === "folder" ? <Folder size={13} /> : <FileText size={13} />}
                <span className="row-label">{item.label}</span>
                <span className="row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className="icon-btn"
                    onClick={() => void togglePin(item.path, item.itemType)}
                    title="取消 Pin"
                  >
                    <PinOff size={12} />
                  </button>
                </span>
              </div>
              );
            })}
          </div>
        )}

        {/* 2. WORKSPACE FILE TREE (Collapsible + Pinnable Root Folder) */}
        <div className="explorer-section">
          <div
            className="explorer-section-head"
            onClick={() => setWorkspaceCollapsed((v) => !v)}
            onContextMenu={(e) => {
              if (!rootDir) return;
              openContextMenu(e, {
                path: rootDir,
                name: rootDir.split(/[\\/]/).pop() || rootDir,
                isDir: true,
              });
            }}
          >
            <span>
              {workspaceCollapsed ? "▶//" : "▼//"}{" "}
              {rootDir ? rootDir.split(/[\\/]/).pop() || rootDir : "WORKSPACE"}
            </span>
            {rootDir && (
              <span
                className="panel-header-actions"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  className={`icon-btn ${isRootPinned ? "active" : ""}`}
                  onClick={() => void togglePin(rootDir, "folder")}
                  title={isRootPinned ? "取消置顶主文件夹" : "Pin 主文件夹到置顶区"}
                >
                  {isRootPinned ? <PinOff size={11} /> : <Pin size={11} />}
                </button>
              </span>
            )}
          </div>
          {!workspaceCollapsed &&
            (rootDir ? (
              renderTree(rootDir, 0)
            ) : (
              <div className="empty-hint">
                <button className="solid-btn" onClick={() => void openWorkspaceFolder()}>
                  打开文件夹
                </button>
              </div>
            ))}
        </div>

        {/* 3. RECENT FILES SECTION (Collapsible & Completely Toggleable) */}
        {settings.recentFilesEnabled && (
          <div className="explorer-section">
            <div className="explorer-section-head" onClick={toggleRecentCollapsed}>
              <span>
                {recentCollapsed ? "▶" : "▼"} RECENT ({recentFiles.length})
              </span>
              <span
                className="panel-header-actions"
                onClick={(e) => e.stopPropagation()}
              >
                {recentFiles.length > 0 && (
                  <button
                    className="icon-btn"
                    onClick={() => void clearRecentFiles()}
                    title="清空历史记录"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
                <button
                  className="icon-btn"
                  onClick={() => void updateSettings({ recentFilesEnabled: false })}
                  title="关闭历史文件区块"
                >
                  <X size={12} />
                </button>
              </span>
            </div>

            {!recentCollapsed &&
              (recentFiles.length === 0 ? (
                <div className="empty-hint">暂无历史文件</div>
              ) : (
                recentFiles.map((item) => {
                  const isActive = activeFilePath === item.path.toLowerCase();
                  return (
                  <div
                    key={item.path}
                    className={`tree-row ${isActive ? "active" : ""}`}
                    style={{ paddingLeft: 12 }}
                    onClick={() => void handleOpenFile(item.path)}
                    onContextMenu={(e) =>
                      openContextMenu(e, {
                        path: item.path,
                        name: item.fileName,
                        isDir: false,
                        isRecent: true,
                      })
                    }
                    title={item.path}
                  >
                    <FileText size={12} style={{ opacity: 0.6 }} />
                    <span className="row-label">{item.fileName}</span>
                    <span className="row-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        className="icon-btn"
                        onClick={() => void togglePin(item.path, "file")}
                        title="Pin 到置顶"
                      >
                        <Pin size={11} />
                      </button>
                      <button
                        className="icon-btn"
                        onClick={() => void removeRecentFile(item.path)}
                        title="从历史中移除"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  </div>
                  );
                })
              ))}
          </div>
        )}
      </div>

      {ctxMenu && (
        <div
          style={{
            position: "fixed",
            left: ctxMenu.x,
            top: ctxMenu.y,
            minWidth: 170,
            background: "var(--bg-editor)",
            border: "1px solid var(--border-strong)",
            zIndex: 1200,
            padding: "4px 0",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className="palette-row"
            style={{ borderBottom: "none", padding: "6px 12px" }}
            onClick={() => {
              void tauriApi.revealInExplorer(ctxMenu.path);
              setCtxMenu(null);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <ExternalLink size={12} /> 打开所在文件夹
            </span>
          </div>
          <div
            className="palette-row"
            style={{ borderBottom: "none", padding: "6px 12px" }}
            onClick={() => {
              void navigator.clipboard.writeText(ctxMenu.path);
              setCtxMenu(null);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <Copy size={12} /> 复制路径
            </span>
          </div>
          <div
            className="palette-row"
            style={{ borderBottom: "none", padding: "6px 12px" }}
            onClick={() => {
              void togglePin(ctxMenu.path, ctxMenu.isDir ? "folder" : "file");
              setCtxMenu(null);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              {pinnedPathSet.has(ctxMenu.path) ? <PinOff size={12} /> : <Pin size={12} />}
              {pinnedPathSet.has(ctxMenu.path) ? "取消 Pin" : "Pin 到置顶区"}
            </span>
          </div>
          {!ctxMenu.isDir &&
            !/\.(pdf|png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(ctxMenu.name) && (
              <div
                className="palette-row"
                style={{ borderBottom: "none", padding: "6px 12px" }}
                onClick={() => {
                  void handleDiffWithActive(ctxMenu.path, ctxMenu.name);
                  setCtxMenu(null);
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <FileDiff size={12} /> 与当前标签对比
                </span>
              </div>
            )}
          {ctxMenu.isRecent && (
            <div
              className="palette-row"
              style={{ borderBottom: "none", padding: "6px 12px" }}
              onClick={() => {
                void removeRecentFile(ctxMenu.path);
                setCtxMenu(null);
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <X size={12} /> 从历史记录中删除
              </span>
            </div>
          )}
          {ctxMenu.parentDir && (
            <div
              className="palette-row"
              style={{ borderBottom: "none", padding: "6px 12px" }}
              onClick={() => {
                void handleDelete(
                  { name: ctxMenu.name, path: ctxMenu.path, isDir: ctxMenu.isDir, sizeBytes: 0 },
                  ctxMenu.parentDir!
                );
                setCtxMenu(null);
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Trash2 size={12} /> 移入回收站
              </span>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
