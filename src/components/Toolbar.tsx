import {
  CheckSquare,
  Code,
  FileDiff,
  FolderOpen,
  PanelLeft,
  PanelRight,
  Quote,
  Redo2,
  Search,
  Table,
  Undo2,
} from "lucide-react";
import { executeCommand } from "@/commands/registry";
import { editorActions } from "@/editor/editorActions";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function MarkdownIcon() {
  return (
    <svg
      width="16"
      height="13"
      viewBox="0 0 20 14"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect x="0.75" y="0.75" width="18.5" height="12.5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M3.5 10.2V3.8h1.6l1.7 2.4 1.7-2.4h1.6v6.4H8.5V6.3L6.8 8.6 5.1 6.3v3.9H3.5zm10.6 0V3.8h1.5v3.9l1.3-1.3 1 1-3 3-3-3 1-1 1.2 1.3z"
        fill="currentColor"
      />
    </svg>
  );
}

export function Toolbar() {
  const {
    tabs,
    activeTabId,
    leftPanelOpen,
    rightPanelOpen,
    toggleLeftPanel,
    toggleRightPanel,
    toggleActiveViewMode,
  } = useWorkspaceStore();

  const active = tabs.find((t) => t.id === activeTabId);
  const isWysiwyg = active?.viewMode === "wysiwyg" && !active.isLargeFile;

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        <button
          className={`tb-btn ${leftPanelOpen ? "active" : ""}`}
          onClick={toggleLeftPanel}
          title="切换左侧文件夹面板 (Ctrl+B)"
        >
          <PanelLeft size={13} />
        </button>
        <button
          className="tb-btn"
          onClick={() => void executeCommand("file.open")}
          title="打开文件 (Ctrl+O)"
        >
          <FolderOpen size={13} />
        </button>
      </div>

      <div className="toolbar-group">
        <button className="tb-btn" onClick={editorActions.heading1} title="一级标题">
          H1
        </button>
        <button className="tb-btn" onClick={editorActions.heading2} title="二级标题">
          H2
        </button>
        <button className="tb-btn" onClick={editorActions.heading3} title="三级标题">
          H3
        </button>
        <button className="tb-btn" onClick={editorActions.checkbox} title="待办勾选项">
          <CheckSquare size={13} />
        </button>
        <button className="tb-btn" onClick={editorActions.quote} title="引用块">
          <Quote size={13} />
        </button>
        <button className="tb-btn" onClick={editorActions.codeBlock} title="代码块">
          <Code size={13} />
        </button>
        <button className="tb-btn" onClick={editorActions.table} title="插入表格">
          <Table size={13} />
        </button>
        <button className="tb-btn" onClick={editorActions.hr} title="分割线">
          —
        </button>
      </div>

      <div className="toolbar-group">
        <button className="tb-btn" onClick={editorActions.undo} title="撤销 (Ctrl+Z)">
          <Undo2 size={13} />
        </button>
        <button className="tb-btn" onClick={editorActions.redo} title="重做 (Ctrl+Y)">
          <Redo2 size={13} />
        </button>
        <button className="tb-btn" onClick={editorActions.openSearch} title="查找与替换 (Ctrl+F)">
          <Search size={13} />
        </button>
      </div>

      <div className="toolbar-group">
        <button
          className={`tb-btn ${isWysiwyg ? "active" : ""}`}
          onClick={toggleActiveViewMode}
          title={
            isWysiwyg
              ? "当前：Markdown 所见即所得（点击切到源码）"
              : "当前：源码模式（点击切到 Markdown 所见即所得）"
          }
        >
          <MarkdownIcon />
        </button>
        <button
          className="tb-btn"
          onClick={() => void executeCommand("diff.pickFile")}
          title="选择文件进行文本对比 (Diff)"
        >
          <FileDiff size={13} />
          <span>对比</span>
        </button>
      </div>

      <div style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center" }}>
        <button
          className={`tb-btn ${rightPanelOpen ? "active" : ""}`}
          onClick={toggleRightPanel}
          title="切换右侧便签面板 (Ctrl+J)"
        >
          <PanelRight size={13} />
        </button>
      </div>
    </div>
  );
}
