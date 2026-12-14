import {
  type EditorState,
  type Extension,
  Facet,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { isTauriRuntime, tauriApi } from "@/services/tauriApi";

const livePreviewBasePathFacet = Facet.define<string | null, string | null>({
  combine: (values) => values[values.length - 1] ?? null,
});

const localImagePendingCache = new Map<string, Promise<string>>();
const localImageResolvedCache = new Map<string, string>();

function guessImageMime(path: string): string {
  const lower = path.split("?")[0].split("#")[0].toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".bmp")) return "image/bmp";
  if (lower.endsWith(".ico")) return "image/x-icon";
  if (lower.endsWith(".avif")) return "image/avif";
  return "application/octet-stream";
}

function cleanMarkdownImageTarget(raw: string): string {
  let s = raw.trim();
  const titleMatch = /^(<[^>]+>|[^\s]+)\s+(?:"[^"]*"|'[^']*')\s*$/.exec(s);
  if (titleMatch) {
    s = titleMatch[1];
  }
  if (s.startsWith("<") && s.endsWith(">")) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function isRemoteOrDataUrl(src: string): boolean {
  return /^(https?:|data:|blob:)/i.test(src);
}

function resolveLocalImagePath(rawSrc: string, baseFilePath: string | null): string | null {
  const cleaned = cleanMarkdownImageTarget(rawSrc);
  if (!cleaned) return null;

  let decoded = cleaned;
  try {
    decoded = decodeURIComponent(cleaned);
  } catch {
    // keep raw string if malformed URI escape
  }

  // Absolute Windows drive path, UNC path, or POSIX root path
  if (/^[a-zA-Z]:[\\/]/.test(decoded) || decoded.startsWith("\\\\") || decoded.startsWith("/")) {
    return decoded;
  }

  if (!baseFilePath) return null;

  const sep = baseFilePath.includes("\\") ? "\\" : "/";
  const lastSlash = Math.max(baseFilePath.lastIndexOf("/"), baseFilePath.lastIndexOf("\\"));
  const baseDir = lastSlash >= 0 ? baseFilePath.slice(0, lastSlash) : "";
  if (!baseDir) return null;

  const parts = baseDir.split(/[\\/]+/);
  const relParts = decoded.split(/[\\/]+/);
  for (const seg of relParts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join(sep);
}

function loadLocalImageBlobUrl(filePath: string): Promise<string> {
  const ready = localImageResolvedCache.get(filePath);
  if (ready) return Promise.resolve(ready);

  const inflight = localImagePendingCache.get(filePath);
  if (inflight) return inflight;

  const p = (async () => {
    const buffer = await tauriApi.readBinaryFile(filePath);
    const blob = new Blob([buffer], { type: guessImageMime(filePath) });
    const url = URL.createObjectURL(blob);
    localImageResolvedCache.set(filePath, url);
    return url;
  })().catch((err) => {
    localImagePendingCache.delete(filePath);
    throw err;
  });

  localImagePendingCache.set(filePath, p);
  return p;
}

class ImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly rawSrc: string,
    readonly baseFilePath: string | null,
    readonly pos: number
  ) {
    super();
  }

  eq(other: ImageWidget) {
    return (
      other.alt === this.alt &&
      other.rawSrc === this.rawSrc &&
      other.baseFilePath === this.baseFilePath &&
      other.pos === this.pos
    );
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-image-wrap";
    wrap.title = "点击编辑图片源码";
    wrap.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({
        selection: { anchor: this.pos },
        effects: setLivePreviewFocus.of(true),
      });
      view.focus();
    });

    const target = cleanMarkdownImageTarget(this.rawSrc);
    const renderImg = (src: string) => {
      wrap.innerHTML = "";
      const img = document.createElement("img");
      img.className = "cm-md-image";
      img.src = src;
      img.alt = this.alt;
      img.loading = "lazy";
      img.addEventListener("error", () => {
        wrap.innerHTML = "";
        const err = document.createElement("span");
        err.className = "cm-md-image-error";
        err.textContent = `图片加载失败: ${this.alt || target}`;
        wrap.appendChild(err);
      });
      wrap.appendChild(img);
    };

    if (isRemoteOrDataUrl(target)) {
      renderImg(target);
      return wrap;
    }

    const resolved = resolveLocalImagePath(target, this.baseFilePath);
    if (!resolved) {
      const err = document.createElement("span");
      err.className = "cm-md-image-error";
      err.textContent = `未保存文档无法解析相对图片路径: ${target}`;
      wrap.appendChild(err);
      return wrap;
    }

    if (!isTauriRuntime()) {
      renderImg(resolved);
      return wrap;
    }

    const cached = localImageResolvedCache.get(resolved);
    if (cached) {
      renderImg(cached);
      return wrap;
    }

    const loading = document.createElement("span");
    loading.className = "cm-md-image-loading";
    loading.textContent = `加载图片: ${this.alt || target}`;
    wrap.appendChild(loading);

    void loadLocalImageBlobUrl(resolved)
      .then((blobUrl) => {
        if (!wrap.isConnected) return;
        renderImg(blobUrl);
      })
      .catch(() => {
        if (!wrap.isConnected) return;
        wrap.innerHTML = "";
        const err = document.createElement("span");
        err.className = "cm-md-image-error";
        err.textContent = `图片不存在或无法读取: ${target}`;
        wrap.appendChild(err);
      });

    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    readonly checked: boolean,
    readonly pos: number
  ) {
    super();
  }

  eq(other: CheckboxWidget) {
    return other.checked === this.checked && other.pos === this.pos;
  }

  toDOM(view: EditorView) {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = this.checked;
    input.className = "cm-md-checkbox";
    input.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const next = this.checked ? "[ ]" : "[x]";
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: next },
      });
    });
    return input;
  }

  ignoreEvent() {
    return true;
  }
}

class BulletWidget extends WidgetType {
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-md-bullet";
    span.textContent = "•";
    return span;
  }
}

class HrWidget extends WidgetType {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-md-hr-widget";
    return el;
  }
}

class CodeHeaderWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly code: string
  ) {
    super();
  }

  eq(other: CodeHeaderWidget) {
    return other.lang === this.lang && other.code === this.code;
  }

  toDOM() {
    const wrap = document.createElement("span");
    wrap.className = "cm-md-code-header";

    if (this.lang) {
      const langEl = document.createElement("span");
      langEl.className = "cm-md-code-lang";
      langEl.textContent = this.lang;
      wrap.appendChild(langEl);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-md-copy-btn";
    btn.textContent = "复制";
    btn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void navigator.clipboard.writeText(this.code).then(() => {
        btn.textContent = "已复制";
        window.setTimeout(() => {
          btn.textContent = "复制";
        }, 1400);
      });
    });
    wrap.appendChild(btn);
    return wrap;
  }

  ignoreEvent() {
    return true;
  }
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((c) => c.trim());
}

function renderCellInline(td: HTMLElement, text: string) {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      const code = document.createElement("code");
      code.className = "cm-md-table-code";
      code.textContent = part.slice(1, -1);
      td.appendChild(code);
    } else if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      const strong = document.createElement("strong");
      strong.textContent = part.slice(2, -2);
      td.appendChild(strong);
    } else {
      td.appendChild(document.createTextNode(part));
    }
  }
}

class TableWidget extends WidgetType {
  constructor(
    readonly headers: string[],
    readonly rows: string[][],
    readonly rawKey: string,
    readonly startPos: number
  ) {
    super();
  }

  eq(other: TableWidget) {
    return other.rawKey === this.rawKey && other.startPos === this.startPos;
  }

  toDOM(view: EditorView) {
    const wrapper = document.createElement("div");
    wrapper.className = "cm-md-table-wrap";
    wrapper.title = "点击编辑表格源码";
    wrapper.addEventListener("mousedown", (e) => {
      e.preventDefault();
      view.dispatch({
        selection: { anchor: this.startPos },
        effects: setLivePreviewFocus.of(true),
      });
      view.focus();
    });

    const table = document.createElement("table");
    table.className = "cm-md-table";

    const thead = document.createElement("thead");
    const headTr = document.createElement("tr");
    for (const h of this.headers) {
      const th = document.createElement("th");
      renderCellInline(th, h);
      headTr.appendChild(th);
    }
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    for (const r of this.rows) {
      const tr = document.createElement("tr");
      for (let i = 0; i < this.headers.length; i++) {
        const td = document.createElement("td");
        renderCellInline(td, r[i] ?? "");
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrapper.appendChild(table);
    return wrapper;
  }

  ignoreEvent() {
    return true;
  }
}

const setLivePreviewFocus = StateEffect.define<boolean>();

const livePreviewFocusedField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setLivePreviewFocus)) return effect.value;
    }
    return value;
  },
});

const livePreviewFocusHandler = EditorView.domEventHandlers({
  focus(_event, view) {
    if (!view.state.field(livePreviewFocusedField)) {
      view.dispatch({ effects: setLivePreviewFocus.of(true) });
    }
  },
  blur(_event, view) {
    if (view.state.field(livePreviewFocusedField)) {
      view.dispatch({ effects: setLivePreviewFocus.of(false) });
    }
  },
});

function getActiveLineSet(state: EditorState): Set<number> {
  const activeLines = new Set<number>();
  if (!state.field(livePreviewFocusedField, false)) {
    return activeLines;
  }
  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endLine = state.doc.lineAt(range.to).number;
    for (let l = startLine; l <= endLine; l++) {
      activeLines.add(l);
    }
  }
  return activeLines;
}

const TABLE_SEP_REGEX = /^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function buildTableDecorations(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const activeLines = getActiveLineSet(state);
  const totalLines = state.doc.lines;
  let inFence = false;

  let ln = 1;
  while (ln <= totalLines) {
    const line = state.doc.line(ln);
    if (/^\s*```/.test(line.text)) {
      inFence = !inFence;
      ln++;
      continue;
    }
    if (inFence) {
      ln++;
      continue;
    }

    if (
      ln + 1 <= totalLines &&
      line.text.includes("|") &&
      TABLE_SEP_REGEX.test(state.doc.line(ln + 1).text)
    ) {
      const startLn = ln;
      let endLn = ln + 1;
      while (endLn + 1 <= totalLines) {
        const nextText = state.doc.line(endLn + 1).text;
        if (!nextText.trim() || !nextText.includes("|")) break;
        endLn++;
      }

      let cursorInside = false;
      for (let k = startLn; k <= endLn; k++) {
        if (activeLines.has(k)) {
          cursorInside = true;
          break;
        }
      }

      if (!cursorInside) {
        const headers = splitTableRow(state.doc.line(startLn).text);
        const rows: string[][] = [];
        for (let k = startLn + 2; k <= endLn; k++) {
          rows.push(splitTableRow(state.doc.line(k).text));
        }
        const from = state.doc.line(startLn).from;
        const to = state.doc.line(endLn).to;
        const rawKey = state.sliceDoc(from, to);
        builder.add(
          from,
          to,
          Decoration.replace({
            widget: new TableWidget(headers, rows, rawKey, from),
            block: true,
          })
        );
      }

      ln = endLn + 1;
      continue;
    }
    ln++;
  }

  return builder.finish();
}

const markdownTableField = StateField.define<DecorationSet>({
  create(state) {
    return buildTableDecorations(state);
  },
  update(prev, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      tr.effects.some((e) => e.is(setLivePreviewFocus))
    ) {
      return buildTableDecorations(tr.state);
    }
    return prev;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function buildLivePreviewDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const activeLines = getActiveLineSet(view.state);
  const decorations: Array<{ from: number; to: number; deco: Decoration }> = [];

  // Scan fenced code blocks across document so copy button gets full block code
  const totalLines = view.state.doc.lines;
  const codeBlockLines = new Map<
    number,
    { role: "open" | "body" | "close"; lang: string; code: string }
  >();

  let ln = 1;
  while (ln <= totalLines) {
    const openMatch = /^\s*```(.*)$/.exec(view.state.doc.line(ln).text);
    if (openMatch) {
      const lang = openMatch[1].trim();
      let closeLn = ln + 1;
      const bodyTexts: string[] = [];
      while (closeLn <= totalLines) {
        const t = view.state.doc.line(closeLn).text;
        if (/^\s*```\s*$/.test(t)) break;
        bodyTexts.push(t);
        closeLn++;
      }
      const fullCode = bodyTexts.join("\n");
      codeBlockLines.set(ln, { role: "open", lang, code: fullCode });
      for (let k = ln + 1; k < closeLn && k <= totalLines; k++) {
        codeBlockLines.set(k, { role: "body", lang, code: fullCode });
      }
      if (closeLn <= totalLines) {
        codeBlockLines.set(closeLn, { role: "close", lang, code: fullCode });
      }
      ln = closeLn + 1;
    } else {
      ln++;
    }
  }

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      const text = line.text;
      const isCursorLine = activeLines.has(line.number);

      // Fenced code blocks
      const cb = codeBlockLines.get(line.number);
      if (cb) {
        if (cb.role === "open") {
          decorations.push({
            from: line.from,
            to: line.from,
            deco: Decoration.line({ class: "cm-md-code-open" }),
          });
          if (!isCursorLine) {
            decorations.push({
              from: line.from,
              to: line.to,
              deco: Decoration.replace({
                widget: new CodeHeaderWidget(cb.lang, cb.code),
              }),
            });
          }
        } else if (cb.role === "close") {
          decorations.push({
            from: line.from,
            to: line.from,
            deco: Decoration.line({ class: "cm-md-code-close" }),
          });
          if (!isCursorLine) {
            decorations.push({
              from: line.from,
              to: line.to,
              deco: Decoration.replace({}),
            });
          }
        } else {
          decorations.push({
            from: line.from,
            to: line.from,
            deco: Decoration.line({ class: "cm-md-code-body" }),
          });
        }
        pos = line.to + 1;
        continue;
      }

      // Horizontal rule
      if (!isCursorLine && /^\s*(---|\*\*\*|___)\s*$/.test(text)) {
        decorations.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({ widget: new HrWidget() }),
        });
        pos = line.to + 1;
        continue;
      }

      // Headings: H1 -> ▼//, H2 -> ■, H3 -> clean bold (zero underline)
      const headingMatch = /^(#{1,3})\s+/.exec(text);
      if (headingMatch) {
        const level = headingMatch[1].length;
        decorations.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: `cm-md-h${level}-line` }),
        });
        const cls =
          !isCursorLine && level <= 2
            ? `cm-md-h${level} cm-md-h${level}-rendered`
            : `cm-md-h${level}`;
        if (!isCursorLine) {
          decorations.push({
            from: line.from,
            to: line.from + headingMatch[0].length,
            deco: Decoration.replace({}),
          });
        }
        decorations.push({
          from: line.from + headingMatch[0].length,
          to: line.to,
          deco: Decoration.mark({ class: cls }),
        });
      }

      // Blockquote
      const quoteMatch = /^>\s?/.exec(text);
      if (quoteMatch) {
        decorations.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: "cm-md-quote-line" }),
        });
        if (!isCursorLine) {
          decorations.push({
            from: line.from,
            to: line.from + quoteMatch[0].length,
            deco: Decoration.replace({}),
          });
        }
      }

      // Task checkbox (- [ ] / - [x])
      const taskMatch = /^(\s*[-*+]\s+)(\[[ xX]\])(\s+)/.exec(text);
      if (taskMatch) {
        const prefixLen = taskMatch[1].length;
        const boxStart = line.from + prefixLen;
        const checked = taskMatch[2].toLowerCase() === "[x]";
        if (!isCursorLine) {
          decorations.push({
            from: line.from,
            to: boxStart + 3,
            deco: Decoration.replace({ widget: new CheckboxWidget(checked, boxStart) }),
          });
        }
        if (checked) {
          decorations.push({
            from: boxStart + 3,
            to: line.to,
            deco: Decoration.mark({ class: "cm-md-task-done" }),
          });
        }
      } else {
        // Unordered list bullet (- / * / +)
        const bulletMatch = /^(\s*)([-*+])(\s+)/.exec(text);
        if (bulletMatch && !isCursorLine) {
          const markerStart = line.from + bulletMatch[1].length;
          decorations.push({
            from: markerStart,
            to: markerStart + bulletMatch[2].length,
            deco: Decoration.replace({ widget: new BulletWidget() }),
          });
        }
      }

      // Inline formatting & images when cursor is not on this line
      if (!isCursorLine) {
        const baseFilePath = view.state.facet(livePreviewBasePathFacet);
        const inlineRegex = /(`[^`]+`|!\[([^\]]*)\]\(([^)]+)\)|\*\*[^*]+\*\*|~~[^~]+~~)/g;
        let m: RegExpExecArray | null;
        while ((m = inlineRegex.exec(text)) !== null) {
          const full = m[0];
          const start = line.from + m.index;
          const end = start + full.length;

          if (full.startsWith("`") && full.endsWith("`") && full.length > 2) {
            decorations.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
            decorations.push({
              from: start + 1,
              to: end - 1,
              deco: Decoration.mark({ class: "cm-md-inline-code" }),
            });
            decorations.push({ from: end - 1, to: end, deco: Decoration.replace({}) });
          } else if (full.startsWith("![")) {
            const alt = m[2] ?? "";
            const rawSrc = m[3] ?? "";
            decorations.push({
              from: start,
              to: end,
              deco: Decoration.replace({
                widget: new ImageWidget(alt, rawSrc, baseFilePath, start),
              }),
            });
          } else if (full.startsWith("**") && full.endsWith("**") && full.length > 4) {
            decorations.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
            decorations.push({
              from: start + 2,
              to: end - 2,
              deco: Decoration.mark({ class: "cm-md-strong" }),
            });
            decorations.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
          } else if (full.startsWith("~~") && full.endsWith("~~") && full.length > 4) {
            decorations.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
            decorations.push({
              from: start + 2,
              to: end - 2,
              deco: Decoration.mark({ class: "cm-md-strike" }),
            });
            decorations.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
          }
        }
      }

      pos = line.to + 1;
    }
  }

  decorations.sort((a, b) => a.from - b.from || a.to - b.to);
  for (const d of decorations) {
    builder.add(d.from, d.to, d.deco);
  }
  return builder.finish();
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildLivePreviewDecorations(view);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        update.transactions.some((tr) => tr.effects.some((e) => e.is(setLivePreviewFocus)))
      ) {
        this.decorations = buildLivePreviewDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export function createMarkdownLivePreview(baseFilePath?: string | null): Extension {
  return [
    livePreviewBasePathFacet.of(baseFilePath ?? null),
    livePreviewFocusedField,
    livePreviewFocusHandler,
    livePreviewPlugin,
    markdownTableField,
  ];
}

export const markdownLivePreview: Extension = createMarkdownLivePreview(null);
