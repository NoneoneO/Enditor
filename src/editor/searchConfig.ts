import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { getSearchQuery, search, searchPanelOpen } from "@codemirror/search";

export const chineseSearchPhrases = EditorState.phrases.of({
  Find: "查找",
  Replace: "替换",
  next: "下一个",
  previous: "上一个",
  all: "全部",
  "match case": "区分大小写",
  regexp: "正则",
  "by word": "全词",
  replace: "替换",
  "replace all": "全部替换",
  close: "关闭",
});

/**
 * Renders proportional match markers along the right scrollbar track
 * whenever a search query is active in the editor.
 */
const searchScrollbarMarksPlugin = ViewPlugin.fromClass(
  class {
    overlay: HTMLDivElement;

    constructor(view: EditorView) {
      this.overlay = document.createElement("div");
      this.overlay.className = "cm-search-scrollbar-marks";
      this.overlay.setAttribute("aria-hidden", "true");
      view.dom.appendChild(this.overlay);
      this.renderMarks(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.transactions.some((tr) => tr.effects.length > 0)
      ) {
        this.renderMarks(update.view);
      }
    }

    renderMarks(view: EditorView) {
      const state = view.state;
      const isOpen = searchPanelOpen(state);
      const query = getSearchQuery(state);

      if (!isOpen || !query.search || !query.valid) {
        if (this.overlay.childElementCount > 0) {
          this.overlay.innerHTML = "";
        }
        this.overlay.style.display = "none";
        return;
      }

      const topPanel = view.dom.querySelector(".cm-panels-top") as HTMLElement | null;
      const topOffset = topPanel ? topPanel.offsetHeight : 0;
      this.overlay.style.top = `${topOffset}px`;
      this.overlay.style.display = "block";

      const doc = state.doc;
      const totalLines = Math.max(1, doc.lines);
      const selFrom = state.selection.main.from;
      const selTo = state.selection.main.to;

      const buckets = new Map<number, { pct: number; active: boolean }>();
      const cursor = query.getCursor(doc);
      let count = 0;
      const MAX_MATCHES = 3000;

      let step = cursor.next();
      while (!step.done && count < MAX_MATCHES) {
        const { from, to } = step.value;
        const lineNo = doc.lineAt(from).number;
        const pct = totalLines === 1 ? 0 : ((lineNo - 1) / (totalLines - 1)) * 100;
        const bucket = Math.round(pct * 2.5);
        const isActive = from === selFrom && to === selTo;
        const prev = buckets.get(bucket);
        if (!prev || isActive) {
          buckets.set(bucket, { pct, active: isActive || Boolean(prev?.active) });
        }
        count++;
        step = cursor.next();
      }

      const frag = document.createDocumentFragment();
      buckets.forEach(({ pct, active }) => {
        const tick = document.createElement("div");
        tick.className = active
          ? "cm-search-scrollbar-tick is-active"
          : "cm-search-scrollbar-tick";
        tick.style.top = `calc(${pct.toFixed(2)}% - 1.5px)`;
        frag.appendChild(tick);
      });

      this.overlay.innerHTML = "";
      this.overlay.appendChild(frag);
    }

    destroy() {
      this.overlay.remove();
    }
  }
);

export function createEnditorSearchExtension(): Extension[] {
  return [chineseSearchPhrases, search({ top: true }), searchScrollbarMarksPlugin];
}
