import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { linter, type Diagnostic } from "@codemirror/lint";

const CJK_TO_HALFWIDTH: Record<string, { replacement: string; label: string }> = {
  "\u3000": { replacement: " ", label: "全角空格" },
  "。": { replacement: ".", label: "中文句号" },
  "、": { replacement: ",", label: "中文顿号" },
  "“": { replacement: '"', label: "中文左双引号" },
  "”": { replacement: '"', label: "中文右双引号" },
  "‘": { replacement: "'", label: "中文左单引号" },
  "’": { replacement: "'", label: "中文右单引号" },
  "【": { replacement: "[", label: "中文左方括号" },
  "】": { replacement: "]", label: "中文右方括号" },
  "《": { replacement: "<", label: "中文左书名号" },
  "》": { replacement: ">", label: "中文右书名号" },
};

function getFullwidthReplacement(ch: string): { replacement: string; label: string } | null {
  const mapped = CJK_TO_HALFWIDTH[ch];
  if (mapped) return mapped;

  const code = ch.charCodeAt(0);
  // Fullwidth ASCII variants: ！(0xFF01) ~ ～(0xFF5E)
  if (code >= 0xff01 && code <= 0xff5e) {
    const half = String.fromCharCode(code - 0xfee0);
    return { replacement: half, label: `全角字符「${ch}」` };
  }
  return null;
}

function isCommentOrStringNode(nodeName: string): boolean {
  const lower = nodeName.toLowerCase();
  return (
    lower.includes("comment") ||
    lower.includes("string") ||
    lower.includes("regexp") ||
    lower.includes("template")
  );
}

const NON_CODE_FENCE_LANGS = new Set([
  "",
  "text",
  "txt",
  "plain",
  "plaintext",
  "tree",
  "filetree",
  "directory",
  "ascii",
  "diagram",
  "mermaid",
  "markdown",
  "md",
  "log",
  "output",
  "console",
  "csv",
  "tsv",
]);

const BOX_DRAWING_RE = /[\u2500-\u257F]/;

function isInsideCodeContext(view: EditorView, pos: number, isMarkdown: boolean): boolean {
  const tree = syntaxTree(view.state);
  const node = tree.resolveInner(pos, 1);

  if (isMarkdown) {
    // For Markdown, only warn inside fenced code blocks with an explicit programming/config language,
    // skipping inline code, plain-text/directory-tree blocks, and comments/strings inside code blocks.
    let fencedNode: typeof node | null = null;
    let inCode = false;
    let cur: typeof node | null = node;
    while (cur) {
      const name = cur.name;
      if (isCommentOrStringNode(name)) return false;
      if (name === "InlineCode" || name === "CodeMark" || name === "CodeInfo") {
        return false;
      }
      if (name === "FencedCode") {
        fencedNode = cur;
        inCode = true;
      } else if (name === "CodeText") {
        inCode = true;
      }
      cur = cur.parent;
    }
    if (!inCode || !fencedNode) return false;

    const infoNode = fencedNode.getChild("CodeInfo");
    const langTag = infoNode
      ? view.state.doc
          .sliceString(infoNode.from, infoNode.to)
          .trim()
          .toLowerCase()
          .split(/\s+/)[0] || ""
      : "";
    if (NON_CODE_FENCE_LANGS.has(langTag)) {
      return false;
    }

    // Skip directory-tree / ASCII-art blocks containing box-drawing characters (├──, └──, │, etc.)
    const sampleEnd = Math.min(fencedNode.to, fencedNode.from + 2000);
    if (BOX_DRAWING_RE.test(view.state.doc.sliceString(fencedNode.from, sampleEnd))) {
      return false;
    }

    return true;
  }

  // For code/config files, warn everywhere outside comments and string literals
  let cur: typeof node | null = node;
  while (cur) {
    if (isCommentOrStringNode(cur.name)) return false;
    cur = cur.parent;
  }
  return true;
}

function scanRangeForFullwidth(
  view: EditorView,
  from: number,
  to: number,
  isMarkdown: boolean,
  maxHits = 200
): Array<{ from: number; to: number; char: string; replacement: string; label: string }> {
  const hits: Array<{ from: number; to: number; char: string; replacement: string; label: string }> = [];
  const text = view.state.doc.sliceString(from, to);

  for (let i = 0; i < text.length && hits.length < maxHits; i++) {
    const ch = text[i];
    const code = ch.charCodeAt(0);
    // Fast ASCII skip
    if (code < 0x2000) continue;

    const info = getFullwidthReplacement(ch);
    if (!info) continue;

    const absPos = from + i;
    if (isInsideCodeContext(view, absPos, isMarkdown)) {
      hits.push({
        from: absPos,
        to: absPos + 1,
        char: ch,
        replacement: info.replacement,
        label: info.label,
      });
    }
  }
  return hits;
}

export function fullwidthCodeGuard(options: { isMarkdown: boolean; isCodeFile: boolean }): Extension[] {
  if (!options.isMarkdown && !options.isCodeFile) {
    return [];
  }

  const { isMarkdown } = options;

  const markPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;

      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged) {
          this.decorations = this.build(update.view);
        }
      }

      build(view: EditorView): DecorationSet {
        const builder = new RangeSetBuilder<Decoration>();
        for (const { from, to } of view.visibleRanges) {
          const hits = scanRangeForFullwidth(view, from, to, isMarkdown, 300);
          for (const h of hits) {
            builder.add(
              h.from,
              h.to,
              Decoration.mark({
                class: "cm-fullwidth-warn",
                attributes: {
                  title: `代码区检测到${h.label}，建议替换为半角「${h.replacement === " " ? "空格" : h.replacement}」`,
                },
              })
            );
          }
        }
        return builder.finish();
      }
    },
    {
      decorations: (v) => v.decorations,
    }
  );

  const fwLinter = linter(
    (view): Diagnostic[] => {
      const docLen = view.state.doc.length;
      // Avoid scanning huge documents
      if (docLen > 500_000) return [];

      const hits = scanRangeForFullwidth(view, 0, docLen, isMarkdown, 100);
      return hits.map((h) => ({
        from: h.from,
        to: h.to,
        severity: "warning",
        source: "全角检查",
        message: `代码中包含${h.label}，可能导致语法错误（建议改为半角「${h.replacement === " " ? "空格" : h.replacement}」）`,
        actions: [
          {
            name: "转为半角",
            apply(targetView, from, to) {
              targetView.dispatch({
                changes: { from, to, insert: h.replacement },
              });
            },
          },
        ],
      }));
    },
    { delay: 350 }
  );

  return [markPlugin, fwLinter];
}
