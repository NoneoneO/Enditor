import { getCurrentWindow } from "@tauri-apps/api/window";
import { FileText, Image as ImageIcon, Minus, Plus, Square, StickyNote, X } from "lucide-react";
import { isTauriRuntime } from "@/services/tauriApi";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function TitleBar() {
  const { tabs, activeTabId, setActiveTab, requestCloseTab, createUntitledTab } =
    useWorkspaceStore();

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
    </header>
  );
}
