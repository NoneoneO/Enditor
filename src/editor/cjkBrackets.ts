import { type EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const OPEN_TO_CLOSE: Record<string, string> = {
  "（": "）",
  "【": "】",
  "《": "》",
  "「": "」",
  "『": "』",
  "“": "”",
  "‘": "’",
  "〈": "〉",
  "〔": "〕",
};

const CLOSE_TO_OPEN: Record<string, string> = Object.fromEntries(
  Object.entries(OPEN_TO_CLOSE).map(([o, c]) => [c, o])
);


const matchMark = Decoration.mark({ class: "cm-cjk-bracket-match" });
const mismatchMark = Decoration.mark({ class: "cm-cjk-bracket-mismatch" });

function findCjkBracketMatch(
  doc: EditorState["doc"],
  pos: number,
  ch: string
): { partnerPos: number; matched: boolean } | null {
  const MAX_SCAN = 5000;

  if (OPEN_TO_CLOSE[ch]) {
    const stack: string[] = [ch];
    const limit = Math.min(doc.length, pos + MAX_SCAN);
    const slice = doc.sliceString(pos + 1, limit);
    for (let i = 0; i < slice.length; i++) {
      const c = slice[i];
      if (OPEN_TO_CLOSE[c]) {
        stack.push(c);
      } else if (CLOSE_TO_OPEN[c]) {
        const top = stack.pop();
        if (stack.length === 0) {
          return { partnerPos: pos + 1 + i, matched: top === CLOSE_TO_OPEN[c] };
        }
        if (top !== CLOSE_TO_OPEN[c]) {
          return { partnerPos: pos + 1 + i, matched: false };
        }
      }
    }
    return { partnerPos: -1, matched: false };
  }

  if (CLOSE_TO_OPEN[ch]) {
    const stack: string[] = [ch];
    const start = Math.max(0, pos - MAX_SCAN);
    const slice = doc.sliceString(start, pos);
    for (let i = slice.length - 1; i >= 0; i--) {
      const c = slice[i];
      if (CLOSE_TO_OPEN[c]) {
        stack.push(c);
      } else if (OPEN_TO_CLOSE[c]) {
        const top = stack.pop();
        if (stack.length === 0) {
          return { partnerPos: start + i, matched: top === OPEN_TO_CLOSE[c] };
        }
        if (top !== OPEN_TO_CLOSE[c]) {
          return { partnerPos: start + i, matched: false };
        }
      }
    }
    return { partnerPos: -1, matched: false };
  }

  return null;
}

const cjkBracketMatchPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = this.build(update.view);
      }
    }

    build(view: EditorView): DecorationSet {
      const { state } = view;
      const sel = state.selection.main;
      if (!sel.empty) return Decoration.none;

      const doc = state.doc;
      const head = sel.head;

      // Check char right before cursor, then right after cursor
      let bracketPos = -1;
      let bracketChar = "";

      if (head > 0) {
        const before = doc.sliceString(head - 1, head);
        if (OPEN_TO_CLOSE[before] || CLOSE_TO_OPEN[before]) {
          bracketPos = head - 1;
          bracketChar = before;
        }
      }
      if (bracketPos === -1 && head < doc.length) {
        const after = doc.sliceString(head, head + 1);
        if (OPEN_TO_CLOSE[after] || CLOSE_TO_OPEN[after]) {
          bracketPos = head;
          bracketChar = after;
        }
      }

      if (bracketPos === -1) return Decoration.none;

      const res = findCjkBracketMatch(doc, bracketPos, bracketChar);
      if (!res) return Decoration.none;

      const mark = res.matched ? matchMark : mismatchMark;
      const positions =
        res.partnerPos >= 0
          ? [bracketPos, res.partnerPos].sort((a, b) => a - b)
          : [bracketPos];

      const builder = new RangeSetBuilder<Decoration>();
      for (const p of positions) {
        builder.add(p, p + 1, mark);
      }
      return builder.finish();
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);

export function cjkBracketsExtension(): Extension[] {
  return [cjkBracketMatchPlugin];
}
