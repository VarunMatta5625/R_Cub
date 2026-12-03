// Folding headings and callouts. An arrow sits beside each line that can fold; which headings are
// folded is remembered on this Mac by their position in the note, so nothing about a note's text
// is stored outside it and the text itself never changes.

import { codeFolding, ensureSyntaxTree, foldable, foldedRanges, foldEffect, foldKeymap, syntaxTree, unfoldAll, unfoldEffect } from "@codemirror/language";
import type { EditorState, Extension, Range, StateEffect } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { parseCallout } from "../lib/callouts";

const HEADING = /^(?:ATX|Setext)Heading[1-6]$/;

/** Start position of every heading, in document order. */
function headings(state: EditorState): number[] {
  const out: number[] = [];
  (ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state)).iterate({
    enter: (n) => {
      if (HEADING.test(n.name)) out.push(state.doc.lineAt(n.from).from);
    },
  });
  return out;
}

/** The folded range that starts at the end of the line, if that line is folded. */
function foldedAt(state: EditorState, lineEnd: number): { from: number; to: number } | null {
  let hit: { from: number; to: number } | null = null;
  foldedRanges(state).between(lineEnd, lineEnd, (from, to) => {
    if (from === lineEnd) hit = { from, to };
  });
  return hit;
}

function foldRange(state: EditorState, lineStart: number) {
  const line = state.doc.lineAt(lineStart);
  return foldable(state, line.from, line.to);
}

/** Folds the lines' sections, moving the cursor out first so it does not reopen them at once. */
function fold(view: EditorView, starts: number[]) {
  const effects: StateEffect<unknown>[] = [];
  const head = view.state.selection.main.head;
  let cursor: number | null = null;
  // The fold state needs its new ranges in document order.
  for (const start of [...new Set(starts)].sort((a, b) => a - b)) {
    const line = view.state.doc.lineAt(start);
    const range = foldable(view.state, line.from, line.to);
    if (!range || foldedAt(view.state, line.to)) continue;
    effects.push(foldEffect.of(range));
    if (head > range.from && head <= range.to) cursor = Math.min(cursor ?? range.from, range.from);
  }
  if (effects.length) view.dispatch({ effects, ...(cursor === null ? {} : { selection: { anchor: cursor } }) });
}

export function foldAllHeadings(view: EditorView): boolean {
  fold(view, headings(view.state));
  return true;
}
export { unfoldAll };

class Arrow extends WidgetType {
  constructor(readonly folded: boolean) {
    super();
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-fold-arrow" + (this.folded ? " folded" : "");
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", this.folded ? "Unfold" : "Fold");
    el.setAttribute("aria-expanded", String(!this.folded));
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const line = view.state.doc.lineAt(view.posAtDOM(el));
      const open = foldedAt(view.state, line.to);
      if (open) view.dispatch({ effects: unfoldEffect.of(open) });
      else fold(view, [line.from]);
    });
    return el;
  }
  eq(o: Arrow) {
    return o.folded === this.folded;
  }
  ignoreEvent() {
    return true;
  }
}

function arrows(view: EditorView): DecorationSet {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  const seen = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        const line = state.doc.lineAt(n.from);
        const wanted = HEADING.test(n.name) || (n.name === "Blockquote" && !!parseCallout(line.text)?.fold);
        if (!wanted || seen.has(line.from) || !foldRange(state, line.from)) return;
        seen.add(line.from);
        out.push(Decoration.widget({ widget: new Arrow(!!foldedAt(state, line.to)), side: -1 }).range(line.from));
        out.push(Decoration.line({ class: "cm-foldable" }).range(line.from));
      },
    });
  }
  return Decoration.set(out, true);
}

const arrowPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = arrows(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || foldedRanges(u.state) !== foldedRanges(u.startState) || syntaxTree(u.state) !== syntaxTree(u.startState))
        this.decorations = arrows(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);

const KEY = "cub-folds";
function readAll(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function remember(noteId: string, state: EditorState) {
  const folded: number[] = [];
  if (foldedRanges(state).size) {
    headings(state).forEach((start, i) => {
      if (foldedAt(state, state.doc.lineAt(start).to)) folded.push(i);
    });
  }
  const all = readAll();
  if (folded.length) all[noteId] = folded;
  else if (noteId in all) delete all[noteId];
  else return;
  localStorage.setItem(KEY, JSON.stringify(all));
}

/** Folds what was folded when the note was last open, and callouts written as starting folded. */
export function restoreFolds(view: EditorView, noteId: string) {
  const { state } = view;
  const all = headings(state);
  const starts = (readAll()[noteId] ?? []).map((i) => all[i]).filter((s) => s !== undefined);
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    if (parseCallout(line.text)?.fold === "-") starts.push(line.from);
  }
  if (starts.length) fold(view, starts);
}

/**
 * A pasted callout written as starting folded folds as soon as the cursor is not inside it. Folding it
 * under the cursor would move the cursor, and the next words typed would land somewhere else.
 */
const foldPasted = ViewPlugin.fromClass(
  class {
    waiting: number[] = [];
    update(u: ViewUpdate) {
      if (u.docChanged) this.waiting = this.waiting.map((p) => u.changes.mapPos(p));
      for (const tr of u.transactions) {
        if (!tr.isUserEvent("input.paste")) continue;
        tr.changes.iterChangedRanges((_a, _b, from, to) => {
          for (let n = u.state.doc.lineAt(from).number; n <= u.state.doc.lineAt(to).number; n++) {
            const line = u.state.doc.line(n);
            if (parseCallout(line.text)?.fold === "-") this.waiting.push(line.from);
          }
        });
      }
      if (!this.waiting.length || !(u.docChanged || u.selectionSet)) return;
      const view = u.view;
      // A view cannot be changed from inside its own update.
      queueMicrotask(() => {
        if (!view.dom.isConnected) return;
        const head = view.state.selection.main.head;
        const ready = this.waiting.filter((start) => {
          const range = foldRange(view.state, start);
          return range && !(head >= range.from && head <= range.to);
        });
        if (!ready.length) return;
        this.waiting = this.waiting.filter((s) => !ready.includes(s));
        fold(view, ready);
      });
    }
  },
);

export const folding = (noteId: string): Extension => [
  foldPasted,
  codeFolding({ placeholderText: "…" }),
  arrowPlugin,
  keymap.of([{ key: "Ctrl-Alt-[", run: foldAllHeadings }, ...foldKeymap]),
  EditorView.updateListener.of((u) => {
    if (foldedRanges(u.state) !== foldedRanges(u.startState)) remember(noteId, u.state);
  }),
];
