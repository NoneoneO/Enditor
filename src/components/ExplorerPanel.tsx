import { useEffect, useMemo, useRef, useState } from "react";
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
  Image as ImageIcon,
  ListTree,
  Pencil,
  Pin,
  PinOff,
  Trash2,
  X,
} from "lucide-react";
import { editorActions } from "@/editor/editorActions";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";
import { normalizeAliasPathKey, useExplorerStore } from "@/stores/explorerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { DirEntryItem, PdfOutlineInfo, SiblingImageItem } from "@/types";

type ExplorerViewMode = "files" | "thumbs" | "outline";

interface MdHeadingItem {
  level: number;
  text: string;
  line: number;
}

const THUMB_CARD_HEIGHT = 152;
const THUMB_OVERSCAN = 4;

function parseMarkdownHeadings(content: string): MdHeadingItem[] {
  const lines = content.split(/\r?\n/);
  const result: MdHeadingItem[] = [];
  let inFence = false;
  let fenceMarker = "";

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trimStart();
    if (!inFence) {
      if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
        inFence = true;
        fenceMarker = trimmed.slice(0, 3);
        continue;
      }
      const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
      if (m) {
        result.push({
          level: m[1].length,
          text: m[2].trim(),
          line: i + 1,
        });
      }
    } else if (trimmed.startsWith(fenceMarker)) {
      inFence = false;
      fenceMarker = "";
    }
  }
  return result;
}

function normPathKey(p: string | null | undefined): string {
  if (!p) return "";
  return p.trim().replace(/^\\\\\?\\/, "").replace(/\//g, "\\").toLowerCase();
}

interface ExplorerPanelProps {
  width: number;
}

type ExplorerSection = "pinned" | "workspace" | "recent" | "root";

interface ContextMenuState {
  x: number;
  y: number;
  path: string;
  name: string;
  isDir: boolean;
  section: ExplorerSection;
  parentDir?: string;
  isRecent?: boolean;
}

interface AliasEditState {
  section: "pinned" | "workspace" | "recent";
  path: string;
  draft: string;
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
    fileAliases,
    recentCollapsed,
    openWorkspaceFolder,
    refreshDir,
    toggleDirExpand,
    setFilterText,
    togglePin,
    setFileAlias,
    refreshRecentFiles,
    removeRecentFile,
    clearRecentFiles,
    toggleRecentCollapsed,
  } = useExplorerStore();

  const { settings, updateSettings } = useSettingsStore();
  const { openFilePath, replaceActiveImagePath, tabs, activeTabId, openDiffTab } =
    useWorkspaceStore();

  const [viewMode, setViewMode] = useState<ExplorerViewMode>("files");
  const [workspaceCollapsed, setWorkspaceCollapsed] = useState(false);
  const [extEditorOpen, setExtEditorOpen] = useState(false);
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [editingAlias, setEditingAlias] = useState<AliasEditState | null>(null);
  const aliasCancelRef = useRef(false);

  // Thumbnail mode state
  const [thumbImages, setThumbImages] = useState<SiblingImageItem[]>([]);
  const [thumbScrollTop, setThumbScrollTop] = useState(0);
  const [thumbViewportH, setThumbViewportH] = useState(500);
  const thumbViewportRef = useRef<HTMLDivElement | null>(null);

  // PDF outline state
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineInfo | null>(null);
  const [pdfJumpInput, setPdfJumpInput] = useState("");
  const prevTabKindRef = useRef<string | null>(null);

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

  const isActiveMarkdown = Boolean(
    activeTab &&
      (activeTab.kind === "note" ||
        activeTab.kind === "untitled" ||
        (activeTab.kind === "file" &&
          /\.(md|markdown|mdx)$/i.test(activeTab.filePath || activeTab.title)))
  );
  const isActivePdf = Boolean(activeTab && activeTab.kind === "pdf" && activeTab.filePath);

  // Auto-switch to single-column thumbnails when opening/activating an image tab
  useEffect(() => {
    const curKind = activeTab?.kind ?? null;
    if (curKind === "image" && prevTabKindRef.current !== "image") {
      setViewMode("thumbs");
    } else if (curKind !== "image" && prevTabKindRef.current === "image") {
      setViewMode((prev) => (prev === "thumbs" ? "files" : prev));
    }
    prevTabKindRef.current = curKind;
  }, [activeTab?.kind, activeTab?.id]);

  // Load sibling images when in thumbnail mode
  const thumbSourcePath =
    activeTab?.kind === "image" && activeTab.filePath
      ? activeTab.filePath
      : activeTab?.filePath && activeTab.kind !== "note"
        ? activeTab.filePath
        : rootDir;

  useEffect(() => {
    if (viewMode !== "thumbs" || !thumbSourcePath || !isTauriRuntime()) {
      if (viewMode !== "thumbs") setThumbImages([]);
      return;
    }
    let cancelled = false;
    void tauriApi
      .listSiblingImages(thumbSourcePath)
      .then((list) => {
        if (!cancelled) setThumbImages(list);
      })
      .catch(() => {
        if (!cancelled) setThumbImages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, thumbSourcePath]);

  const filteredThumbs = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return thumbImages;
    return thumbImages.filter((item) => item.name.toLowerCase().includes(q));
  }, [thumbImages, filterText]);

  // Measure virtualized thumbnail viewport
  useEffect(() => {
    const el = thumbViewportRef.current;
    if (!el || viewMode !== "thumbs") return;
    const update = () => setThumbViewportH(el.clientHeight || 500);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  // Auto-scroll active thumbnail into view when navigating images via keyboard
  useEffect(() => {
    if (viewMode !== "thumbs" || activeTab?.kind !== "image" || !activeTab.filePath) return;
    const el = thumbViewportRef.current;
    if (!el) return;
    const key = normPathKey(activeTab.filePath);
    const idx = filteredThumbs.findIndex((t) => normPathKey(t.path) === key);
    if (idx < 0) return;
    const cardTop = idx * THUMB_CARD_HEIGHT;
    const cardBottom = cardTop + THUMB_CARD_HEIGHT;
    if (cardTop < el.scrollTop || cardBottom > el.scrollTop + el.clientHeight) {
      el.scrollTo({
        top: Math.max(0, cardTop - el.clientHeight / 2 + THUMB_CARD_HEIGHT / 2),
        behavior: "smooth",
      });
    }
  }, [viewMode, activeTab?.kind, activeTab?.filePath, filteredThumbs]);

  // Parse Markdown headings for outline mode
  const mdHeadings = useMemo(() => {
    if (viewMode !== "outline" || !isActiveMarkdown || !activeTab) return [];
    return parseMarkdownHeadings(activeTab.content || "");
  }, [viewMode, isActiveMarkdown, activeTab?.id, activeTab?.content]);

  // Load PDF outline/page count when in outline mode
  useEffect(() => {
    if (viewMode !== "outline" || !isActivePdf || !activeTab?.filePath || !isTauriRuntime()) {
      setPdfOutline(null);
      return;
    }
    let cancelled = false;
    void tauriApi
      .getPdfOutline(activeTab.filePath)
      .then((info) => {
        if (!cancelled) setPdfOutline(info);
      })
      .catch(() => {
        if (!cancelled) setPdfOutline({ pageCount: 0, items: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, isActivePdf, activeTab?.filePath]);

  const jumpPdfPage = (page: number) => {
    if (!activeTab?.filePath) return;
    const safePage = Math.max(1, page);
    window.dispatchEvent(
      new CustomEvent("enditor:pdf-jump", {
        detail: { filePath: activeTab.filePath, page: safePage },
      })
    );
  };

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

  const getAlias = (path: string): string => fileAliases[normalizeAliasPathKey(path)] || "";

  const getRowTooltip = (path: string, originalName: string): string => {
    const alias = getAlias(path);
    return alias ? `${alias} (${originalName})\n${path}` : path;
  };

  const startEditAlias = (section: "pinned" | "workspace" | "recent", path: string) => {
    aliasCancelRef.current = false;
    setEditingAlias({ section, path, draft: getAlias(path) });
  };

  const cancelEditAlias = () => {
    aliasCancelRef.current = true;
    setEditingAlias(null);
  };

  const commitEditAlias = () => {
    if (aliasCancelRef.current) {
      aliasCancelRef.current = false;
      return;
    }
    const current = editingAlias;
    if (!current) return;
    setEditingAlias(null);
    void setFileAlias(current.path, current.draft);
  };

  const isEditingRow = (section: "pinned" | "workspace" | "recent", path: string): boolean =>
    Boolean(
      editingAlias &&
        editingAlias.section === section &&
        normalizeAliasPathKey(editingAlias.path) === normalizeAliasPathKey(path)
    );

  const renderLabelCell = (
    section: "pinned" | "workspace" | "recent",
    path: string,
    originalName: string
  ) => {
    if (isEditingRow(section, path) && editingAlias) {
      return (
        <input
          className="row-alias-input"
          type="text"
          value={editingAlias.draft}
          placeholder="备注名（留空清除）"
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onChange={(e) =>
            setEditingAlias((prev) => (prev ? { ...prev, draft: e.target.value } : prev))
          }
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.stopPropagation();
              commitEditAlias();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancelEditAlias();
            }
          }}
          onBlur={commitEditAlias}
        />
      );
    }
    const alias = getAlias(path);
    if (alias) {
      return (
        <span className="row-label row-label-aliased">
          <span className="row-alias">{alias}</span>
          <span className="row-origin-name">{originalName}</span>
        </span>
      );
    }
    return <span className="row-label">{originalName}</span>;
  };

  const renderTree = (dirPath: string, depth: number) => {
    const items = dirCache[dirPath] || [];
    const lowerFilter = filterText.trim().toLowerCase();

    return items
      .filter((item) => {
        if (item.isDir) return true;
        const lowerName = item.name.toLowerCase();
        const lowerAlias = getAlias(item.path).toLowerCase();
        if (allowedExts.length > 0 && !allowedExts.some((ext) => lowerName.endsWith(ext))) {
          return false;
        }
        if (lowerFilter && !lowerName.includes(lowerFilter) && !lowerAlias.includes(lowerFilter)) {
          return false;
        }
        return true;
      })
      .map((item) => {
        const isExpanded = !!expandedDirs[item.path];
        const isPinned = pinnedPathSet.has(item.path);
        const isActive = !item.isDir && activeFilePath === item.path.toLowerCase();
        const editing = isEditingRow("workspace", item.path);

        return (
          <div key={item.path}>
            <div
              className={`tree-row ${isActive ? "active" : ""}`}
              style={{ paddingLeft: 10 + depth * 14 }}
              onClick={() => {
                if (editing) return;
                if (item.isDir) void toggleDirExpand(item.path);
                else void handleOpenFile(item.path);
              }}
              onContextMenu={(e) =>
                openContextMenu(e, {
                  path: item.path,
                  name: item.name,
                  isDir: item.isDir,
                  section: "workspace",
                  parentDir: dirPath,
                })
              }
              title={getRowTooltip(item.path, item.name)}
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
              {renderLabelCell("workspace", item.path, item.name)}

              {!editing && (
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
              )}
            </div>

            {item.isDir && isExpanded && renderTree(item.path, depth + 1)}
          </div>
        );
      });
  };

  return (
    <aside className="side-panel left" style={{ width }}>
      <div className="panel-header">
        <span>
          {viewMode === "thumbs"
            ? `■ THUMBS (${filteredThumbs.length})`
            : viewMode === "outline"
              ? "■ OUTLINE"
              : "■ EXPLORER"}
        </span>
        <div className="panel-header-actions">
          {viewMode === "files" && (
            <>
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
            </>
          )}
        </div>
      </div>

      <div className="explorer-mode-tabs">
        <button
          type="button"
          className={`explorer-mode-btn ${viewMode === "files" ? "active" : ""}`}
          onClick={() => setViewMode("files")}
          title="工作区文件列表"
        >
          <Folder size={12} />
          <span>文件</span>
        </button>
        <button
          type="button"
          className={`explorer-mode-btn ${viewMode === "thumbs" ? "active" : ""}`}
          onClick={() => setViewMode("thumbs")}
          title="同目录图片缩略图"
        >
          <ImageIcon size={12} />
          <span>缩略图</span>
        </button>
        <button
          type="button"
          className={`explorer-mode-btn ${viewMode === "outline" ? "active" : ""}`}
          onClick={() => setViewMode("outline")}
          title="Markdown / PDF 文档目录"
        >
          <ListTree size={12} />
          <span>目录</span>
        </button>
      </div>

      {viewMode !== "outline" && (
        <div className="explorer-search">
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={viewMode === "thumbs" ? "过滤图片文件名..." : "过滤文件名..."}
          />
        </div>
      )}

      {viewMode === "files" && extEditorOpen && (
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

      {viewMode === "thumbs" ? (
        <div
          ref={thumbViewportRef}
          className="explorer-scroll thumb-list-viewport"
          onScroll={(e) => setThumbScrollTop(e.currentTarget.scrollTop)}
        >
          {filteredThumbs.length === 0 ? (
            <div className="empty-hint" style={{ padding: 16 }}>
              {thumbSourcePath ? "当前目录没有可预览的图片" : "打开图片或文件夹后显示缩略图"}
            </div>
          ) : (
            (() => {
              const totalHeight = filteredThumbs.length * THUMB_CARD_HEIGHT;
              const startIdx = Math.max(
                0,
                Math.floor(thumbScrollTop / THUMB_CARD_HEIGHT) - THUMB_OVERSCAN
              );
              const visibleCount = Math.ceil(thumbViewportH / THUMB_CARD_HEIGHT);
              const endIdx = Math.min(
                filteredThumbs.length,
                startIdx + visibleCount + THUMB_OVERSCAN * 2
              );
              const slice = filteredThumbs.slice(startIdx, endIdx);
              const activeKey = normPathKey(activeTab?.filePath);

              return (
                <div style={{ position: "relative", height: totalHeight, width: "100%" }}>
                  {slice.map((item, offset) => {
                    const idx = startIdx + offset;
                    const isActive = activeTab?.kind === "image" && normPathKey(item.path) === activeKey;
                    const thumbSrc = tauriApi.getMediaThumbUrl(item.path, 280, item.modifiedMs);
                    return (
                      <div
                        key={item.path}
                        className={`thumb-card ${isActive ? "active" : ""}`}
                        style={{
                          position: "absolute",
                          top: idx * THUMB_CARD_HEIGHT,
                          left: 8,
                          right: 8,
                          height: THUMB_CARD_HEIGHT - 8,
                        }}
                        onClick={() => {
                          if (activeTab?.kind === "image") {
                            replaceActiveImagePath(item.path);
                          } else {
                            void handleOpenFile(item.path);
                          }
                        }}
                        title={item.path}
                      >
                        <div className="thumb-frame">
                          <img
                            src={thumbSrc}
                            alt={item.name}
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                          />
                        </div>
                        <div className="thumb-caption">
                          <span className="thumb-idx">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span className="thumb-name">{item.name}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </div>
      ) : viewMode === "outline" ? (
        <div className="explorer-scroll outline-list">
          {isActiveMarkdown ? (
            mdHeadings.length === 0 ? (
              <div className="empty-hint" style={{ padding: 16 }}>
                当前 Markdown 文档暂无标题（# ~ ######）
              </div>
            ) : (
              mdHeadings.map((h, idx) => (
                <div
                  key={`${h.line}_${idx}`}
                  className="outline-row"
                  style={{ paddingLeft: 10 + (h.level - 1) * 12 }}
                  onClick={() => editorActions.jumpToLine(h.line)}
                  title={`第 ${h.line} 行 · ${h.text}`}
                >
                  <span className="outline-lvl">H{h.level}</span>
                  <span className="outline-text">{h.text}</span>
                  <span className="outline-meta">{h.line}</span>
                </div>
              ))
            )
          ) : isActivePdf ? (
            <>
              <div className="pdf-jump-bar">
                <span>
                  {pdfOutline && pdfOutline.pageCount > 0
                    ? `共 ${pdfOutline.pageCount} 页`
                    : "PDF 页码跳转"}
                </span>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = parseInt(pdfJumpInput, 10);
                    if (!Number.isNaN(n) && n >= 1) {
                      jumpPdfPage(n);
                    }
                  }}
                  style={{ display: "flex", gap: 4 }}
                >
                  <input
                    type="number"
                    min={1}
                    max={pdfOutline?.pageCount || undefined}
                    value={pdfJumpInput}
                    onChange={(e) => setPdfJumpInput(e.target.value)}
                    placeholder="页码"
                    style={{ width: 56 }}
                  />
                  <button type="submit" className="ghost-btn">
                    跳至
                  </button>
                </form>
              </div>
              {pdfOutline && pdfOutline.items.length > 0 ? (
                pdfOutline.items.map((item, idx) => (
                  <div
                    key={`${item.page}_${idx}`}
                    className="outline-row"
                    style={{ paddingLeft: 10 + Math.max(0, item.level - 1) * 12 }}
                    onClick={() => jumpPdfPage(item.page)}
                    title={`P.${item.page} · ${item.title}`}
                  >
                    <span className="outline-text">{item.title}</span>
                    <span className="outline-meta">P.{item.page}</span>
                  </div>
                ))
              ) : pdfOutline && pdfOutline.pageCount > 0 ? (
                Array.from({ length: Math.min(pdfOutline.pageCount, 300) }, (_, i) => i + 1).map(
                  (page) => (
                    <div
                      key={page}
                      className="outline-row"
                      style={{ paddingLeft: 12 }}
                      onClick={() => jumpPdfPage(page)}
                    >
                      <span className="outline-text">第 {page} 页</span>
                      <span className="outline-meta">P.{page}</span>
                    </div>
                  )
                )
              ) : (
                <div className="empty-hint" style={{ padding: 16 }}>
                  未检测到内嵌书签，可在上方输入页码快速跳转
                </div>
              )}
            </>
          ) : (
            <div className="empty-hint" style={{ padding: 16 }}>
              文档目录支持 Markdown 与 PDF 文件
            </div>
          )}
        </div>
      ) : (
      <div className="explorer-scroll">
        {/* 1. PINNED SECTION */}
        {pinnedItems.length > 0 && (
          <div className="explorer-section">
            <div className="explorer-section-head">
              <span>■ PINNED ({pinnedItems.length})</span>
            </div>
            {pinnedItems.map((item) => {
              const isActive = item.itemType === "file" && activeFilePath === item.path.toLowerCase();
              const editing = isEditingRow("pinned", item.path);
              return (
              <div
                key={item.id}
                className={`tree-row ${isActive ? "active" : ""}`}
                style={{ paddingLeft: 12 }}
                onClick={() => {
                  if (editing) return;
                  if (item.itemType === "folder") void openWorkspaceFolder(item.path);
                  else void handleOpenFile(item.path);
                }}
                onContextMenu={(e) =>
                  openContextMenu(e, {
                    path: item.path,
                    name: item.label,
                    isDir: item.itemType === "folder",
                    section: "pinned",
                  })
                }
                title={getRowTooltip(item.path, item.label)}
              >
                {item.itemType === "folder" ? <Folder size={13} /> : <FileText size={13} />}
                {renderLabelCell("pinned", item.path, item.label)}
                {!editing && (
                  <span className="row-actions" onClick={(e) => e.stopPropagation()}>
                    <button
                      className="icon-btn"
                      onClick={() => startEditAlias("pinned", item.path)}
                      title="设置备注名"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => void togglePin(item.path, item.itemType)}
                      title="取消 Pin"
                    >
                      <PinOff size={12} />
                    </button>
                  </span>
                )}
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
                section: "root",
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
                  const editing = isEditingRow("recent", item.path);
                  return (
                  <div
                    key={item.path}
                    className={`tree-row ${isActive ? "active" : ""}`}
                    style={{ paddingLeft: 12 }}
                    onClick={() => {
                      if (editing) return;
                      void handleOpenFile(item.path);
                    }}
                    onContextMenu={(e) =>
                      openContextMenu(e, {
                        path: item.path,
                        name: item.fileName,
                        isDir: false,
                        section: "recent",
                        isRecent: true,
                      })
                    }
                    title={getRowTooltip(item.path, item.fileName)}
                  >
                    <FileText size={12} style={{ opacity: 0.6 }} />
                    {renderLabelCell("recent", item.path, item.fileName)}
                    {!editing && (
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
                    )}
                  </div>
                  );
                })
              ))}
          </div>
        )}
      </div>
      )}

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
          {ctxMenu.section !== "root" && (
            <div
              className="palette-row"
              style={{ borderBottom: "none", padding: "6px 12px" }}
              onClick={() => {
                const targetSection = ctxMenu.section as "pinned" | "workspace" | "recent";
                const targetPath = ctxMenu.path;
                setCtxMenu(null);
                startEditAlias(targetSection, targetPath);
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Pencil size={12} /> {getAlias(ctxMenu.path) ? "修改备注名" : "设置备注名"}
              </span>
            </div>
          )}
          {ctxMenu.section !== "root" && getAlias(ctxMenu.path) && (
            <div
              className="palette-row"
              style={{ borderBottom: "none", padding: "6px 12px" }}
              onClick={() => {
                void setFileAlias(ctxMenu.path, "");
                setCtxMenu(null);
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <X size={12} /> 清除备注名
              </span>
            </div>
          )}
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
