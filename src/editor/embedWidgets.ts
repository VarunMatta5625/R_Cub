// Shows `![[Note]]` in place, read-only. With the cursor on the line it shows as text with the note
// underneath. A shown note is rendered the same way export renders it, and is rendered again only
// when one of the notes it was made from changes. A locked note is never shown.

import { StateEffect, StateField, type EditorState, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../lib/api";
import { findEmbeds, resolveLink, type Embed } from "../lib/embeds";
import { embedHtml, fragmentCss } from "../lib/exportNote";
import { onRefresh, useApp } from "../store";
import { latexSpans } from "./latexWidgets";
import { noteIdOf } from "./noteId";

const embedCache = new WeakMap<Text, Embed[]>();
function embeds(doc: Text): Embed[] {
  let e = embedCache.get(doc);
  if (!e) embedCache.set(doc, (e = findEmbeds(doc.toString(), latexSpans(doc))));
  return e;
}

/** What a target pointed at, as far as showing it goes. */
async function stamp(target: string): Promise<string> {
  const found = await resolveLink(target, api.findByTitle);
  if (!found) return "missing";
  const s = await api.summary(found.id);
  return `${found.id}:${s.updatedAt}:${s.locked}`;
}

interface Shown {
  html: string;
  /** Every target used, nested ones too, with its stamp when rendered. */
  deps: [target: string, stamp: string][];
}
const shown = new Map<string, Shown>();
const SHOWN_MAX = 40;
const versions = new Map<string, number>();
const heights = new Map<string, number>();
const keyOf = (host: string, target: string) => host + "\x00" + target;

const current = async (s: Shown) => (await Promise.all(s.deps.map(async ([t, was]) => (await stamp(t)) === was))).every(Boolean);

async function load(host: string, target: string): Promise<string> {
  const key = keyOf(host, target);
  const hit = shown.get(key);
  // Checked before it is shown: a note may have been locked since.
  if (hit && (await current(hit))) return hit.html;
  shown.delete(key);
  if (!document.getElementById("cm-embed-css")) {
    const style = document.createElement("style");
    style.id = "cm-embed-css";
    style.textContent = fragmentCss();
    // Before the app's own styles, which win where both say something.
    document.head.prepend(style);
  }
  // Stamps are taken as rendering starts, so a change made meanwhile is noticed later.
  const stamps = new Map<string, Promise<string>>();
  const html = await embedHtml(target, "url", { seen: new Set([`${host}#`]), depth: 0, onTarget: (t) => stamps.set(t, stamp(t)) });
  const deps = await Promise.all([...stamps].map(async ([t, s]): Promise<[string, string]> => [t, await s]));
  if (shown.size >= SHOWN_MAX) shown.delete(shown.keys().next().value!);
  shown.set(key, { html, deps });
  return html;
}

const dead = new WeakSet<HTMLElement>();

class EmbedWidget extends WidgetType {
  constructor(
    readonly host: string,
    readonly target: string,
    readonly version: number,
    readonly preview: boolean,
  ) {
    super();
  }
  get estimatedHeight() {
    return heights.get(keyOf(this.host, this.target)) ?? 80;
  }
  eq(o: EmbedWidget) {
    return o.host === this.host && o.target === this.target && o.version === this.version && o.preview === this.preview;
  }
  toDOM(view: EditorView) {
    const key = keyOf(this.host, this.target);
    const el = document.createElement("div");
    el.className = "cm-embed" + (this.preview ? " cm-embed-preview" : "");
    if (heights.has(key)) el.style.minHeight = heights.get(key) + "px";
    el.textContent = "Loading…";
    const settle = () => {
      el.style.minHeight = "";
      heights.set(key, el.offsetHeight || heights.get(key) || 80);
      view.requestMeasure();
    };
    load(this.host, this.target).then(
      (html) => {
        if (dead.has(el)) return;
        el.innerHTML = html; // sanitised by the export renderer
        for (const img of el.querySelectorAll("img")) img.addEventListener("load", settle);
        settle();
      },
      (e) => {
        el.textContent = "Could not show the embedded note: " + e;
        settle();
      },
    );
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const at = e.target as Element;
      const href = at.closest("a")?.getAttribute("href");
      if (href) {
        if (href.startsWith("#")) el.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ block: "nearest" });
        else if (/^(https?:|mailto:|tel:)/.test(href)) void openUrl(href);
        return;
      }
      const title = at.closest(".embed-title")?.parentElement?.dataset.target;
      if (title) {
        void resolveLink(title, api.findByTitle).then((f) => f && useApp.getState().openNote(f.id, { split: e.altKey }));
        return;
      }
      if (this.preview) return;
      view.dispatch({ selection: { anchor: view.posAtDOM(el) }, scrollIntoView: true });
      view.focus();
    });
    // A link must never take the app's own window somewhere else.
    for (const type of ["click", "auxclick", "dragstart"]) el.addEventListener(type, (e) => e.preventDefault());
    return el;
  }
  destroy(dom: HTMLElement) {
    dead.add(dom);
  }
  ignoreEvent() {
    return true;
  }
}

const stale = StateEffect.define<null>();

function build(state: EditorState): { decos: DecorationSet; atomic: DecorationSet } {
  const host = state.facet(noteIdOf);
  const decos: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  for (const e of embeds(state.doc)) {
    const widget = (preview: boolean) => new EmbedWidget(host, e.target, versions.get(keyOf(host, e.target)) ?? 0, preview);
    if (state.selection.ranges.some((r) => r.to >= e.from && r.from <= e.to)) decos.push(Decoration.widget({ widget: widget(true), block: true, side: 1 }).range(e.to));
    else {
      const d = Decoration.replace({ widget: widget(false), block: true }).range(e.from, e.to);
      decos.push(d);
      atomic.push(d);
    }
  }
  return { decos: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) };
}

const field = StateField.define<ReturnType<typeof build>>({
  create: build,
  update: (value, tr) => (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(stale)) ? build(tr.state) : value),
});

/** When notes change, renders again whichever shown notes are now out of date. */
const watcher = ViewPlugin.fromClass(
  class {
    private gone = false;
    constructor(readonly view: EditorView) {
      onRefresh.add(this.check);
    }
    check = async () => {
      const host = this.view.state.facet(noteIdOf);
      let changed = false;
      for (const target of new Set(embeds(this.view.state.doc).map((e) => e.target))) {
        const key = keyOf(host, target);
        const s = shown.get(key);
        if (!s || (await current(s).catch(() => false))) continue;
        shown.delete(key);
        versions.set(key, (versions.get(key) ?? 0) + 1);
        changed = true;
      }
      if (changed && !this.gone) this.view.dispatch({ effects: stale.of(null) });
    };
    destroy() {
      this.gone = true;
      onRefresh.delete(this.check);
    }
  },
);

export const embedWidgets: Extension = [
  field,
  watcher,
  EditorView.decorations.from(field, (v) => v.decos),
  EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
];
