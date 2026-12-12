import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { FileText, Image as ImageIcon, Minus, Plus, Square, StickyNote, X } from "lucide-react";
import { isTauriRuntime } from "@/services/tauriApi";
import { useWorkspaceStore } from "@/stores/workspaceStore";

interface TabContextMenu {
  x: number;
  y: number;
  tabId: string;
}

export function TitleBar() {
  const {
    tabs,
    activeTabId,
    setActiveTab,
    requestCloseTab,
    closeOtherTabs,
    closeAllTabs,
    createUntitledTab,
  } = useWorkspaceStore();

  const [ctxMenu, setCtxMenu] = useState<TabContextMenu | null>(null);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [ctxMenu]);

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize();
  };
  const handleToggleMax = () => {
    if (isTauriRuntime()) void getCurrentWindow().toggleMaximize();
  };
  const handleClose = () => {
    if (isTauriRuntime()) void getCurrentWindow().close();
  };

  return (
    <header className="titlebar">
      <div className="brand-mark" data-tauri-drag-region>
        <span className="brand-dot" />
        <span>ENDITOR</span>
      </div>

      <div className="tab-strip" data-tauri-drag-region>
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              className={`tab-item ${isActive ? "active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  requestCloseTab(tab.id);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setCtxMenu({ x: e.clientX, y: e.clientY, tabId: tab.id });
              }}
              title={tab.filePath || tab.title}
            >
              {tab.kind === "note" && <StickyNote size={12} />}
              {tab.kind === "image" && <ImageIcon size={12} />}
              {tab.kind === "pdf" && <FileText size={12} />}
              <span className="tab-title">{tab.title}</span>
              {tab.isLargeFile && <span className="tab-badge">RAW</span>}
              {tab.isDirty && <span className="tab-dirty-dot" title="未保存到磁盘" />}
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  requestCloseTab(tab.id);
                }}
                title="关闭标签"
              >
                <X size={12} />
              </button>
            </div>
          );
        })}

        <button className="tab-add-btn" onClick={createUntitledTab} title="新建标签 (Ctrl+N)">
          <Plus size={14} />
        </button>
      </div>

      <div className="window-controls">
        <button className="win-btn" onClick={handleMinimize} title="最小化">
          <Minus size={13} />
        </button>
        <button className="win-btn" onClick={handleToggleMax} title="最大化/还原">
          <Square size={11} />
        </button>
        <button className="win-btn close" onClick={handleClose} title="关闭">
          <X size={14} />
        </button>
      </div>

      {ctxMenu && (
        <div
          style={{
            position: "fixed",
            left: ctxMenu.x,
            top: ctxMenu.y,
            minWidth: 150,
            background: "var(--bg-editor)",
            border: "1px solid var(--border-strong)",
            zIndex: 1300,
            padding: "4px 0",
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            className="palette-row"
            style={{ borderBottom: "none", padding: "6px 12px" }}
            onClick={() => {
              requestCloseTab(ctxMenu.tabId);
              setCtxMenu(null);
            }}
          >
            <span>关闭当前标签</span>
          </div>
          <div
            className="palette-row"
            style={{
              borderBottom: "none",
              padding: "6px 12px",
              opacity: tabs.length <= 1 ? 0.45 : 1,
              pointerEvents: tabs.length <= 1 ? "none" : "auto",
            }}
            onClick={() => {
              closeOtherTabs(ctxMenu.tabId);
              setCtxMenu(null);
            }}
          >
            <span>关闭其他标签</span>
          </div>
          <div
            className="palette-row"
            style={{ borderBottom: "none", padding: "6px 12px" }}
            onClick={() => {
              closeAllTabs();
              setCtxMenu(null);
            }}
          >
            <span>关闭所有标签</span>
          </div>
        </div>
      )}
    </header>
  );
}
