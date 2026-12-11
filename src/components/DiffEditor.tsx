import { useEffect, useRef } from "react";
import { EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { MergeView, unifiedMergeView } from "@codemirror/merge";
import { createEnditorSearchExtension } from "@/editor/searchConfig";
import type { DiffTabPayload } from "@/types";

interface DiffEditorProps {
  tabId: string;
  diff: DiffTabPayload;
  onToggleUnified: () => void;
  onChangeLeft: (content: string) => void;
  onChangeRight: (content: string) => void;
  onSaveSide: (side: "left" | "right") => void;
}

export function DiffEditor({
  tabId,
  diff,
  onToggleUnified,
  onChangeLeft,
  onChangeRight,
  onSaveSide,
}: DiffEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const onLeftRef = useRef(onChangeLeft);
  const onRightRef = useRef(onChangeRight);
  onLeftRef.current = onChangeLeft;
  onRightRef.current = onChangeRight;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;
    container.innerHTML = "";

    const baseExtensions = [
      lineNumbers(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      ...createEnditorSearchExtension(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    ];

    if (diff.unified) {
      const view = new EditorView({
        state: EditorState.create({
          doc: diff.rightContent,
          extensions: [
            ...baseExtensions,
            unifiedMergeView({
              original: diff.leftContent,
              highlightChanges: true,
              gutter: true,
              mergeControls: true,
            }),
            EditorView.updateListener.of((update) => {
              if (update.docChanged) {
                onRightRef.current(update.state.doc.toString());
              }
            }),
          ],
        }),
        parent: container,
      });
      return () => view.destroy();
    } else {
      const merge = new MergeView({
        a: {
          doc: diff.leftContent,
          extensions: [
            ...baseExtensions,
            EditorView.updateListener.of((update) => {
              if (update.docChanged) {
                onLeftRef.current(update.state.doc.toString());
              }
            }),
          ],
        },
        b: {
          doc: diff.rightContent,
          extensions: [
            ...baseExtensions,
            EditorView.updateListener.of((update) => {
              if (update.docChanged) {
                onRightRef.current(update.state.doc.toString());
              }
            }),
          ],
        },
        parent: container,
        highlightChanges: true,
        gutter: true,
        revertControls: "a-to-b",
      });
      return () => merge.destroy();
    }
  }, [tabId, diff.unified]);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "4px 12px",
          background: "var(--bg-sidebar)",
          borderBottom: "1px solid var(--border-subtle)",
          fontFamily: "var(--font-mono)",
          fontSize: 11,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, overflow: "hidden" }}>
          <span>
            LEFT: {diff.leftTitle}
            {diff.leftDirty ? " *" : ""}
          </span>
          {diff.leftDirty && (
            <button className="solid-btn" onClick={() => onSaveSide("left")}>
              保存左侧
            </button>
          )}
          <span style={{ opacity: 0.4 }}>//</span>
          <span>
            RIGHT: {diff.rightTitle}
            {diff.rightDirty ? " *" : ""}
          </span>
          {diff.rightDirty && (
            <button className="solid-btn" onClick={() => onSaveSide("right")}>
              保存右侧
            </button>
          )}
        </div>

        <button className="ghost-btn" onClick={onToggleUnified}>
          {diff.unified ? "切换双栏并排" : "切换行内对比"}
        </button>
      </div>
      <div ref={hostRef} className="editor-host" />
    </div>
  );
}
