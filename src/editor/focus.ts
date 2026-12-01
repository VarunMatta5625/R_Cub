// iA Writer-style focus mode: dim everything except the sentence/paragraph being written,
// optionally keep the caret vertically centred (typewriter scrolling).

import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import type { Extension, Range, Text } from "@codemirror/state";
import { blockLines, sentenceAt } from "../lib/sentences";
import type { FocusScope } from "../lib/settings";

const WINDOW = 60;

/** [from, to) document range that stays undimmed around `head`. */
export function focusRange(doc: Text, head: number, scope: Exclude<FocusScope, "off">): [number, number] {
  const cur = doc.lineAt(head);
  if (!cur.text.trim()) return [head, head];
  const first = Math.max(1, cur.number - WINDOW);
  const last = Math.min(doc.lines, cur.number + WINDOW);
  const lines: string[] = [];
  for (let n = first; n <= last; n++) lines.push(doc.line(n).text);
  const [a, b] = blockLines(lines, cur.number - first);
  const from = doc.line(first + a).from;
  const to = doc.line(first + b).to;
  if (scope === "paragraph") return [from, to];
  const [sa, sb] = sentenceAt(doc.sliceString(from, to), head - from);
  return [from + sa, from + sb];
}

function build(view: EditorView, scope: Exclude<FocusScope, "off">): DecorationSet {
  const { doc, selection } = view.state;
  const [from, to] = focusRange(doc, selection.main.head, scope);
  const out: Range<Decoration>[] = [];
  const dimLine = Decoration.line({ class: "cm-dim-line" });
  const dimMark = Decoration.mark({ class: "cm-dim" });
  const seen = new Set<number>();
  for (const r of view.visibleRanges) {
    for (let pos = r.from; pos <= r.to; ) {
      const line = doc.lineAt(pos);
      pos = line.to + 1;
      if (seen.has(line.number)) continue;
      seen.add(line.number);
      if (line.to <= from && line.from < from) out.push(dimLine.range(line.from));
      else if (line.from >= to && line.to > to) out.push(dimLine.range(line.from));
      else {
        if (line.from < from) out.push(dimMark.range(line.from, Math.min(from, line.to)));
        if (line.to > to) out.push(dimMark.range(Math.max(to, line.from), line.to));
      }
    }
  }
  return Decoration.set(out, true);
}

export function focusDim(scope: Exclude<FocusScope, "off">): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view, scope);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = build(u.view, scope);
      }
    },
    { decorations: (v) => v.decorations },
  );
}

/** Re-centres the caret after typing or keyboard navigation (not after mouse clicks). */
export const typewriter: Extension = EditorView.updateListener.of((u) => {
  const moved = u.transactions.some((t) => t.docChanged || (t.isUserEvent("select") && !t.isUserEvent("select.pointer")));
  if (!moved || !u.view.hasFocus) return;
  const head = u.state.selection.main.head;
  requestAnimationFrame(() => u.view.dispatch({ effects: EditorView.scrollIntoView(head, { y: "center" }) }));
});
