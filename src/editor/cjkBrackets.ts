import { EditorSelection, EditorState, RangeSetBuilder, type Extension } from "@codemirror/state";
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

/**
 * Handles Chinese/CJK bracket auto-closing, selection wrapping,
 * closing-bracket skip-over, and paired backspace deletion.
 * Works seamlessly with Windows Chinese IME composition commits.
 */
const cjkAutoPairFilter = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  if (tr.isUserEvent("undo") || tr.isUserEvent("redo") || tr.isUserEvent("input.paste")) {
    return tr;
  }

  // Only handle single-cursor edits to keep behavior predictable
  if (tr.startState.selection.ranges.length !== 1) return tr;

  // 1. Paired backspace: deleting an opening CJK bracket right before its matching close
  if (tr.isUserEvent("delete.backward")) {
    let deleteFrom = -1;
    let deleteTo = -1;
    let changeCount = 0;

    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      changeCount++;
      if (inserted.length === 0 && toA - fromA === 1) {
        deleteFrom = fromA;
        deleteTo = toA;
      }
    });

    if (changeCount === 1 && deleteFrom >= 0) {
      const deleted = tr.startState.sliceDoc(deleteFrom, deleteTo);
      const expectedClose = OPEN_TO_CLOSE[deleted];
      if (expectedClose && deleteTo < tr.startState.doc.length) {
        const nextChar = tr.startState.sliceDoc(deleteTo, deleteTo + 1);
        if (nextChar === expectedClose) {
          return {
            changes: { from: deleteFrom, to: deleteTo + 1, insert: "" },
            selection: EditorSelection.cursor(deleteFrom),
            scrollIntoView: true,
          };
        }
      }
    }
    return tr;
  }

  // 2. Typing / IME commit of a single CJK bracket
  if (!tr.isUserEvent("input")) return tr;

  let changeCount = 0;
  let fromA = -1;
  let toA = -1;
  let insertedText = "";

  tr.changes.iterChanges((fA, tA, _fB, _tB, inserted) => {
    changeCount++;
    fromA = fA;
    toA = tA;
    insertedText = inserted.toString();
  });

  if (changeCount !== 1 || insertedText.length !== 1) return tr;

  // 2a. Opening CJK bracket -> wrap selection or auto-close
  const closeChar = OPEN_TO_CLOSE[insertedText];
  if (closeChar) {
    const selectedText = fromA < toA ? tr.startState.sliceDoc(fromA, toA) : "";
    if (selectedText.length > 0) {
      return {
        changes: {
          from: fromA,
          to: toA,
          insert: `${insertedText}${selectedText}${closeChar}`,
        },
        selection: EditorSelection.range(fromA + 1, fromA + 1 + selectedText.length),
        scrollIntoView: true,
      };
    }

    return {
      changes: {
        from: fromA,
        to: toA,
        insert: `${insertedText}${closeChar}`,
      },
      selection: EditorSelection.cursor(fromA + 1),
      scrollIntoView: true,
    };
  }

  // 2b. Closing CJK bracket right before identical closing bracket -> skip over
  if (CLOSE_TO_OPEN[insertedText] && fromA === toA && toA < tr.startState.doc.length) {
    const nextChar = tr.startState.sliceDoc(toA, toA + 1);
    if (nextChar === insertedText) {
      return {
        selection: EditorSelection.cursor(toA + 1),
        scrollIntoView: true,
      };
    }
  }

  return tr;
});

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
  return [cjkAutoPairFilter, cjkBracketMatchPlugin];
}
