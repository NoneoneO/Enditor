import { redo, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { EditorView } from "@codemirror/view";

let activeView: EditorView | null = null;

export function setActiveEditorView(view: EditorView | null) {
  activeView = view;
}

export function getActiveEditorView(): EditorView | null {
  return activeView;
}

function toggleLinePrefix(prefix: string) {
  const view = activeView;
  if (!view) return;
  const { from } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  if (line.text.startsWith(prefix)) {
    view.dispatch({
      changes: { from: line.from, to: line.from + prefix.length, insert: "" },
    });
  } else {
    view.dispatch({
      changes: { from: line.from, to: line.from, insert: prefix },
    });
  }
  view.focus();
}

function wrapSelection(before: string, after: string, placeholder: string) {
  const view = activeView;
  if (!view) return;
  const { from, to } = view.state.selection.main;
  const selected = view.state.sliceDoc(from, to) || placeholder;
  view.dispatch({
    changes: { from, to, insert: `${before}${selected}${after}` },
    selection: { anchor: from + before.length, head: from + before.length + selected.length },
  });
  view.focus();
}

export const editorActions = {
  heading1: () => toggleLinePrefix("# "),
  heading2: () => toggleLinePrefix("## "),
  heading3: () => toggleLinePrefix("### "),
  checkbox: () => toggleLinePrefix("- [ ] "),
  quote: () => toggleLinePrefix("> "),
  bold: () => wrapSelection("**", "**", "文本"),
  strike: () => wrapSelection("~~", "~~", "文本"),
  codeBlock: () => wrapSelection("\n```\n", "\n```\n", "code"),
  hr: () => {
    const view = activeView;
    if (!view) return;
    const { from } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    view.dispatch({
      changes: { from: line.to, to: line.to, insert: "\n---\n" },
    });
    view.focus();
  },
  table: () => {
    const view = activeView;
    if (!view) return;
    const { from } = view.state.selection.main;
    const snippet = "\n| 列 1 | 列 2 |\n| :--- | :--- |\n| 内容 | 内容 |\n";
    view.dispatch({ changes: { from, to: from, insert: snippet } });
    view.focus();
  },
  undo: () => {
    if (activeView) {
      undo(activeView);
      activeView.focus();
    }
  },
  redo: () => {
    if (activeView) {
      redo(activeView);
      activeView.focus();
    }
  },
  jumpToLine: (lineNumber: number) => {
    const view = activeView;
    if (!view) return;
    const clamped = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
    const line = view.state.doc.line(clamped);
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 28 }),
    });
    view.focus();
  },
  openSearch: () => {
    if (activeView) {
      openSearchPanel(activeView);
    }
  },
};
