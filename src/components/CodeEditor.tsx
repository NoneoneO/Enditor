import { useEffect, useRef } from "react";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  defaultHighlightStyle,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { lintGutter } from "@codemirror/lint";
import { createMarkdownLivePreview } from "@/editor/livePreview";
import { createEnditorSearchExtension } from "@/editor/searchConfig";
import { cjkBracketsExtension } from "@/editor/cjkBrackets";
import { fullwidthCodeGuard } from "@/editor/fullwidthGuard";
import {
  createLspLinter,
  detectLspLanguage,
  notifyLspChange,
  notifyLspClose,
  notifyLspOpen,
} from "@/editor/lspBridge";
import {
  clearYamlDiagnostics,
  createYamlLinter,
  isYamlFileName,
} from "@/editor/yamlLinter";
import { setActiveEditorView } from "@/editor/editorActions";
import type { EditorTab } from "@/types";

interface CodeEditorProps {
  tab: EditorTab;
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  wordWrap: boolean;
  onChange: (content: string) => void;
  onCursorChange: (line: number, col: number, chars: number) => void;
  onZoomStep?: (delta: number) => void;
}

async function loadLanguageExtension(tab: EditorTab, includeCodeLanguages: boolean): Promise<Extension[]> {
  if (tab.isLargeFile) return [];
  const name = (tab.filePath || tab.title).toLowerCase();
  if (
    tab.kind === "note" ||
    tab.kind === "untitled" ||
    name.endsWith(".md") ||
    name.endsWith(".markdown")
  ) {
    const { markdown } = await import("@codemirror/lang-markdown");
    if (includeCodeLanguages) {
      const { languages } = await import("@codemirror/language-data");
      return [markdown({ codeLanguages: languages })];
    }
    return [markdown()];
  }
  if (name.endsWith(".yaml") || name.endsWith(".yml")) {
    const { yaml } = await import("@codemirror/lang-yaml");
    return [yaml()];
  }
  if (name.endsWith(".json")) {
    const { json } = await import("@codemirror/lang-json");
    return [json()];
  }
  if (name.endsWith(".ts") || name.endsWith(".tsx")) {
    const { javascript } = await import("@codemirror/lang-javascript");
    return [javascript({ typescript: true, jsx: name.endsWith(".tsx") })];
  }
  if (name.endsWith(".js") || name.endsWith(".jsx")) {
    const { javascript } = await import("@codemirror/lang-javascript");
    return [javascript({ jsx: name.endsWith(".jsx") })];
  }
  if (name.endsWith(".rs")) {
    const { rust } = await import("@codemirror/lang-rust");
    return [rust()];
  }
  if (name.endsWith(".py")) {
    const { python } = await import("@codemirror/lang-python");
    return [python()];
  }
  return [];
}

function resolveEditorFontFamily(fontFamily: string): string {
  if (!fontFamily || fontFamily === "ui") return "var(--font-ui)";
  if (fontFamily === "mono") return "var(--font-mono)";
  return fontFamily;
}

export function CodeEditor({
  tab,
  fontSize,
  fontFamily,
  tabSize,
  wordWrap,
  onChange,
  onCursorChange,
  onZoomStep,
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onCursorRef = useRef(onCursorChange);
  const onZoomRef = useRef(onZoomStep);
  onChangeRef.current = onChange;
  onCursorRef.current = onCursorChange;
  onZoomRef.current = onZoomStep;

  const fileName = (tab.filePath || tab.title).toLowerCase();
  const isMarkdown =
    tab.kind === "note" ||
    tab.kind === "untitled" ||
    /\.(md|markdown)$/i.test(fileName);
  const isCodeFile =
    !isMarkdown &&
    /\.(ya?ml|json|toml|ini|conf|xml|ts|tsx|js|jsx|rs|py|go|java|c|cpp|h|cs|css|scss|html|sql|sh|ps1)$/i.test(
      fileName
    );
  const useLivePreview = isMarkdown && !tab.isLargeFile && tab.viewMode === "wysiwyg";

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const langCompartment = new Compartment();
    const isYaml = !tab.isLargeFile && isYamlFileName(tab.filePath || tab.title);
    const yamlKey = tab.filePath || tab.id;
    const lspLang = !tab.isLargeFile ? detectLspLanguage(tab.filePath) : null;
    const extensions: Extension[] = [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightActiveLine(),
      history(),
      drawSelection(),
      bracketMatching(),
      indentUnit.of(" ".repeat(tabSize)),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
      ...createEnditorSearchExtension(),
      highlightSelectionMatches(),
      keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
      EditorView.theme({
        "&": {
          fontSize: `${fontSize}px`,
          fontFamily: resolveEditorFontFamily(fontFamily),
        },
        ".cm-scroller": {
          fontFamily: resolveEditorFontFamily(fontFamily),
        },
      }),
      langCompartment.of([]),
      ...cjkBracketsExtension(),
      ...(!tab.isLargeFile ? fullwidthCodeGuard({ isMarkdown, isCodeFile }) : []),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          const text = update.state.doc.toString();
          onChangeRef.current(text);
          if (lspLang && tab.filePath) {
            void notifyLspChange(tab.filePath, text);
          }
        }
        if (update.selectionSet || update.docChanged) {
          const pos = update.state.selection.main.head;
          const line = update.state.doc.lineAt(pos);
          onCursorRef.current(line.number, pos - line.from + 1, update.state.doc.length);
        }
      }),
    ];

    if (wordWrap && !tab.isLargeFile) {
      extensions.push(EditorView.lineWrapping);
    }

    if (useLivePreview) {
      extensions.push(createMarkdownLivePreview(tab.filePath));
    }

    if (isYaml) {
      extensions.push(lintGutter(), createYamlLinter(yamlKey));
    }

    if (lspLang && tab.filePath) {
      extensions.push(lintGutter(), createLspLinter(tab.filePath));
      void notifyLspOpen(tab.filePath, tab.content);
    }

    const state = EditorState.create({
      doc: tab.content,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: container,
    });

    viewRef.current = view;
    setActiveEditorView(view);

    let disposed = false;
    const hasFencedCode = isMarkdown && tab.content.includes("```");
    void loadLanguageExtension(tab, false).then((exts) => {
      if (disposed || exts.length === 0) return;
      view.dispatch({ effects: langCompartment.reconfigure(exts) });
      if (hasFencedCode) {
        void loadLanguageExtension(tab, true).then((fullExts) => {
          if (disposed || fullExts.length === 0) return;
          view.dispatch({ effects: langCompartment.reconfigure(fullExts) });
        });
      }
    });

    const pos = view.state.selection.main.head;
    const line = view.state.doc.lineAt(pos);
    onCursorRef.current(line.number, pos - line.from + 1, view.state.doc.length);

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey && onZoomRef.current) {
        e.preventDefault();
        onZoomRef.current(e.deltaY < 0 ? 1 : -1);
      }
    };
    container.addEventListener("wheel", onWheel, { passive: false });

    return () => {
      disposed = true;
      container.removeEventListener("wheel", onWheel);
      if (isYaml) {
        clearYamlDiagnostics(yamlKey);
      }
      if (lspLang && tab.filePath) {
        void notifyLspClose(tab.filePath);
      }
      setActiveEditorView(null);
      view.destroy();
      viewRef.current = null;
    };
  }, [tab.id, tab.filePath, tab.viewMode, tab.isLargeFile, tab.encoding, fontSize, fontFamily, tabSize, wordWrap]);

  // Sync external updates (e.g., checkbox toggled in right Notes panel)
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== tab.content) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: tab.content },
      });
    }
  }, [tab.content]);

  return <div ref={hostRef} className="editor-host" />;
}
