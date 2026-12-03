// Footnotes in the editor: a mention shows as a raised number with the note on hover, and clicking
// goes to the definition; clicking the definition's number goes back.

import type { EditorState, Text } from "@codemirror/state";
import { EditorView, WidgetType, type Command } from "@codemirror/view";
import { nextFootnoteName, scanFootnotes, type Footnotes } from "../lib/footnotes";
import { fillInline, loadInline } from "../lib/inline";
import { latexSpans } from "./latexWidgets";

const cache = new WeakMap<Text, Footnotes>();
export function footnotes(doc: Text): Footnotes {
  let f = cache.get(doc);
  if (!f) cache.set(doc, (f = scanFootnotes(doc.toString(), latexSpans(doc))));
  return f;
}

const go = (view: EditorView, pos: number) => {
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
  view.focus();
};

export class FootnoteRefWidget extends WidgetType {
  constructor(
    readonly number: number,
    readonly name: string,
    /** The definition's words, or null if there is no definition. */
    readonly text: string | null,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const el = document.createElement("sup");
    el.className = "cm-fnref" + (this.text === null ? " cm-fnref-missing" : "");
    el.textContent = String(this.number);
    let card: HTMLElement | null = null;
    const hide = () => {
      card?.remove();
      card = null;
    };
    el.addEventListener("mouseenter", () => {
      hide();
      const shown = (card = document.createElement("div"));
      shown.className = "cm-ref-card";
      const box = el.getBoundingClientRect();
      shown.style.left = Math.min(box.left, window.innerWidth - 380) + "px";
      shown.style.top = box.bottom + 6 + "px";
      if (this.text === null) shown.textContent = `No footnote is defined for [^${this.name}]`;
      else {
        const text = this.text;
        fillInline(shown, text);
        void loadInline().then(() => fillInline(shown, text));
      }
      document.body.append(shown);
    });
    el.addEventListener("mouseleave", hide);
    el.addEventListener("cub-destroy", hide);
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      hide();
      const def = footnotes(view.state.doc).defs.find((d) => d.name === this.name);
      go(view, def && !e.altKey ? def.to : view.posAtDOM(el) + 1);
    });
    return el;
  }
  destroy(dom: HTMLElement) {
    dom.dispatchEvent(new Event("cub-destroy"));
  }
  eq(o: FootnoteRefWidget) {
    return o.number === this.number && o.name === this.name && o.text === this.text;
  }
  ignoreEvent() {
    return true;
  }
}

/** The number in front of a definition; clicking it returns to the first mention. */
export class FootnoteDefWidget extends WidgetType {
  constructor(
    readonly number: number | null,
    readonly name: string,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-fndef-number";
    el.textContent = this.number === null ? "·" : this.number + ".";
    el.title = this.number === null ? "Nothing mentions this footnote" : "Back to the text";
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const ref = footnotes(view.state.doc).refs.find((r) => r.name === this.name);
      go(view, ref ? ref.to : view.posAtDOM(el));
    });
    return el;
  }
  eq(o: FootnoteDefWidget) {
    return o.number === this.number && o.name === this.name;
  }
  ignoreEvent() {
    return true;
  }
}

function endInsert(state: EditorState, name: string) {
  const text = state.doc.toString();
  const body = text.trimEnd();
  const last = state.doc.lineAt(body.length).text;
  // Definitions sit together at the end; the first one gets a blank line before it.
  const gap = /^(?:\[\^[^\]\s]+\]:| {2,}|\t)/.test(last) ? "\n" : "\n\n";
  return { from: body.length, to: text.length, insert: `${gap}[^${name}]: ` };
}

/** Adds a mention at the cursor and an empty definition at the end, and moves there to type it. */
export const insertFootnote: Command = (view) => {
  const { state } = view;
  const name = nextFootnoteName(state.doc.toString());
  const at = state.selection.main.to;
  const end = endInsert(state, name);
  const mention = `[^${name}]`;
  if (at >= end.from) {
    // The cursor is at the very end: both go in one change.
    const insert = mention + end.insert;
    view.dispatch({ changes: { from: at, to: state.doc.length, insert }, selection: { anchor: at + insert.length }, userEvent: "input.format", scrollIntoView: true });
  } else {
    view.dispatch({
      changes: [{ from: at, insert: mention }, end],
      selection: { anchor: end.from + mention.length + end.insert.length },
      userEvent: "input.format",
      scrollIntoView: true,
    });
  }
  return true;
};
