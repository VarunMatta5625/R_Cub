// PDF pages shown inside a note. The layout is part of the reference (see lib/pdfEmbed):
//   full        pages one under another
//   wrap-left   one page floated, the text flows around it (wrap-right likewise)
//   side        one page with the next paragraph beside it; what follows starts below the page

import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { showMenuAt, type MenuItem } from "../components/ContextMenu";
import { drawSvg, loadMarks, onMarksChanged, shapesFor, type Marks } from "../lib/marks";
import { loadPdf, pageShape, renderPage, whenVisible } from "../lib/pdf";
import { exportAnnotated } from "../lib/pdfAttach";
import { formatPages, parsePages, parsePdfRef, PDF_VIEWS, pdfUrl, type PdfRef } from "../lib/pdfEmbed";
import { useApp } from "../store";
import { refOf } from "./imageActions";
import { noteIdOf } from "./noteId";

const ICONS: Record<PdfRef["view"], string> = { full: "▭", "wrap-left": "◧", "wrap-right": "◨", side: "▥" };
/** Floated pages stay shorter than the editor's off-screen margin, so scrolling them away does not jump. */
const MAX_FLOAT_HEIGHT = 900;

function update(view: EditorView, wrap: HTMLElement, patch: Partial<PdfRef>) {
  const r = refOf(view, wrap);
  if (!r) return;
  const current = parsePdfRef(view.state.sliceDoc(r.url[0], r.url[1]));
  if (!current) return;
  view.dispatch({ changes: { from: r.url[0], to: r.url[1], insert: pdfUrl({ ...current, ...patch }) }, userEvent: "input.pdf" });
}

function choosePages(view: EditorView, wrap: HTMLElement, ref: PdfRef) {
  useApp.getState().set({
    modal: {
      type: "prompt",
      title: "Pages to show",
      label: 'For example 2, 5-7. "all" shows every page.',
      initial: ref.pages ? formatPages(ref.pages) : "all",
      confirm: "Show",
      onSubmit: (value) => {
        const pages = parsePages(value);
        update(view, wrap, { pages: pages.length ? pages : null });
      },
    },
  });
}

const el = (tag: string, cls: string, text = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
};

function button(label: string, title: string, onClick: () => void, cls = "") {
  const b = el("button", "cm-pdf-btn " + cls, label) as HTMLButtonElement;
  b.type = "button";
  b.title = title;
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

const cleanups = new WeakMap<HTMLElement, () => void>();

class PdfWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly title: string,
    readonly ref: PdfRef,
  ) {
    super();
  }
  eq(o: PdfWidget) {
    return o.url === this.url && o.title === this.title;
  }
  destroy(dom: HTMLElement) {
    cleanups.get(dom)?.();
  }

  toDOM(view: EditorView) {
    const { ref, title } = this;
    const noteId = view.state.facet(noteIdOf);
    const full = ref.view === "full";
    const room = view.contentDOM.clientWidth || 680;
    let width = Math.min(ref.width ?? (full ? 720 : Math.min(320, Math.round(room * 0.48))), room - 4);
    const first = ref.pages?.[0] ?? 1;
    if (!full) width = Math.min(width, Math.floor(MAX_FLOAT_HEIGHT / pageShape(ref.name, first)));

    const wrap = el("span", "cm-pdf cm-pdf-" + ref.view);
    // A percentage width keeps the page from forcing a narrow pane wider than it is.
    wrap.style.width = full ? "100%" : ref.width ? "70%" : "48%";
    wrap.style.maxWidth = width + "px";
    const bar = el("span", "cm-pdf-bar");
    const pages = el("span", "cm-pdf-pages");
    const grip = el("span", "cm-image-grip");
    grip.title = "Drag to resize";
    wrap.append(bar, pages, grip);

    let marks: Marks = [];
    let alive = true;
    const stops: (() => void)[] = [];
    const drawn = new Map<number, () => void>(); // page -> redraw its annotations
    // While searching notes, the viewer goes to where the words are instead.
    const open = (page: number) => useApp.getState().openPdf({ name: ref.name, title, page, noteId, search: !!useApp.getState().query.trim() });

    const pageBox = (n: number) => {
      const box = el("span", "cm-pdf-page");
      box.dataset.page = String(n);
      // Sized by aspect ratio, so the page follows when the pane gets narrower.
      box.style.aspectRatio = `1 / ${pageShape(ref.name, n)}`;
      box.title = `Page ${n}. Click to open and annotate.`;
      box.addEventListener("click", () => open(n));
      stops.push(
        whenVisible(box, () => {
          renderPage(ref.name, n, width).then(
            ({ canvas, viewport }) => {
              if (!alive) return;
              const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
              svg.setAttribute("class", "pdf-marks");
              svg.setAttribute("viewBox", `0 0 ${viewport.width} ${viewport.height}`);
              const redraw = () => drawSvg(svg, shapesFor(marks, n, viewport));
              drawn.set(n, redraw);
              redraw();
              box.style.aspectRatio = `${viewport.width} / ${viewport.height}`;
              canvas.removeAttribute("style");
              box.replaceChildren(canvas, svg);
              view.requestMeasure();
            },
            (e) => {
              box.style.aspectRatio = "";
              box.textContent = String(e?.message ?? e);
              box.classList.add("cm-pdf-error");
              view.requestMeasure();
            },
          );
        }),
      );
      return box;
    };

    const label = el("span", "cm-pdf-title", title);
    const pager = el("span", "cm-pdf-pager");
    const tools = el("span", "cm-pdf-tools");
    for (const [v, name] of PDF_VIEWS) tools.append(button(ICONS[v], name, () => update(view, wrap, { view: v, width: null }), v === ref.view ? "on" : ""));
    tools.append(
      button("Pages…", "Choose which pages to show", () => choosePages(view, wrap, ref)),
      button("Open", "Read and annotate", () => open(Number((pages.firstElementChild as HTMLElement | null)?.dataset.page) || first)),
    );
    bar.append(label, pager, tools);

    const show = (list: number[]) => {
      if (full) {
        label.textContent = `${title} · ${list.length === 1 ? "page " + list[0] : list.length + " pages"}`;
        pages.replaceChildren(...list.map(pageBox));
        return;
      }
      let at = 0;
      const where = el("span", "", "");
      const go = (step: number) => {
        at = (at + step + list.length) % list.length;
        where.textContent = `p. ${list[at]}`;
        pages.replaceChildren(pageBox(list[at]));
      };
      if (list.length > 1) pager.append(button("‹", "Previous page", () => go(-1)), where, button("›", "Next page", () => go(1)));
      else pager.append(where);
      go(0);
    };

    if (ref.pages) show(ref.pages);
    else {
      pages.append(el("span", "cm-pdf-page", "Loading…"));
      loadPdf(ref.name).then(
        (doc) => alive && show(Array.from({ length: doc.numPages }, (_, i) => i + 1)),
        (e) => (pages.textContent = String(e?.message ?? e)),
      );
    }

    const refresh = () =>
      loadMarks(ref.name).then((m) => {
        marks = m;
        drawn.forEach((redraw) => redraw());
      });
    void refresh().catch(() => {});
    stops.push(onMarksChanged((name) => name === ref.name && void refresh()));
    cleanups.set(wrap, () => {
      alive = false;
      stops.forEach((s) => s());
    });

    wrap.addEventListener("contextmenu", (e) => {
      const items: MenuItem[] = [
        { label: "Open and Annotate", onClick: () => open(first) },
        { label: "Choose Pages…", onClick: () => choosePages(view, wrap, ref) },
        { sep: true },
        ...PDF_VIEWS.map(([v, name]): MenuItem => ({ label: name, checked: v === ref.view, onClick: () => update(view, wrap, { view: v, width: null }) })),
        { sep: true },
        { label: "Export Annotated Copy…", onClick: () => void exportAnnotated(ref.name, title) },
      ];
      showMenuAt(e, items);
    });

    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const w0 = wrap.getBoundingClientRect().width;
      // A page floated right grows when dragged left.
      const sign = ref.view === "wrap-right" ? -1 : 1;
      const limit = Math.round((view.contentDOM.clientWidth || 4000) * (full ? 1 : 0.7)) - 8;
      const size = (ev: PointerEvent) => Math.round(Math.min(limit, Math.max(120, w0 + sign * (ev.clientX - x0))));
      const move = (ev: PointerEvent) => {
        if (!full) wrap.style.width = "70%";
        wrap.style.maxWidth = size(ev) + "px";
      };
      const up = (ev: PointerEvent) => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        grip.removeEventListener("pointercancel", up);
        update(view, wrap, { width: size(ev) });
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
    });
    return wrap;
  }
}

export const pdfWidget = (url: string, title: string, ref: PdfRef) => new PdfWidget(url, title, ref);

// ---- Side by side ----------------------------------------------------------------------------
// The page floats, so the following paragraph sits beside it. Padding under that paragraph, measured
// from the screen, keeps everything after it below the page.

const setPadding = StateEffect.define<Map<number, number>>();

const padding = StateField.define<Map<number, number>>({
  create: () => new Map(),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPadding)) return e.value;
    if (!tr.docChanged || !value.size) return value;
    return new Map([...value].map(([pos, px]) => [tr.state.doc.lineAt(tr.changes.mapPos(pos)).from, px]));
  },
  provide: (f) =>
    EditorView.decorations.from(f, (map): DecorationSet =>
      Decoration.set(
        [...map].sort(([a], [b]) => a - b).map(([pos, px]) => Decoration.line({ attributes: { style: `padding-bottom: ${px}px`, "data-pdf-pad": String(px) } }).range(pos)),
      ),
    ),
});

/** Start of the last line of the paragraph beside the embed on line `n` (the embed's own line if none). */
function paragraphEnd(view: EditorView, n: number): number {
  const { doc } = view.state;
  const blank = (i: number) => !doc.line(i).text.trim();
  let i = n + 1;
  if (i <= doc.lines && blank(i)) i++;
  // A heading or another embed begins something new; it is not "the text beside".
  const starts = (k: number) => /^\s*(#{1,6}\s|!\[)/.test(doc.line(k).text);
  if (i > doc.lines || blank(i) || starts(i)) return doc.line(n).from;
  while (i < doc.lines && !blank(i + 1) && !starts(i + 1)) i++;
  return doc.line(i).from;
}

interface ViewportHost {
  getViewport?: (...args: unknown[]) => { from: number; to: number };
  lineBlockAt: (pos: number) => { top: number };
}

// CodeMirror draws only the lines near the screen, and a floated page hangs below its own line: once
// that line is dropped the page vanishes and the text beside it jumps. There is no public way to ask
// for a line to stay drawn, so the one method choosing the drawn range is wrapped to start at the
// page's line while any of the page can be seen. If a CodeMirror update renames it, only the jump returns.
function keepFloatsDrawn(view: EditorView, floats: () => Map<number, number>): () => void {
  const state = (view as unknown as { viewState?: ViewportHost }).viewState;
  const original = state?.getViewport;
  if (!state || !original) return () => {};
  state.getViewport = (...args) => {
    const viewport = original.apply(state, args);
    for (const [pos, height] of floats()) {
      if (pos < viewport.from && pos <= view.state.doc.length && state.lineBlockAt(viewport.from).top < state.lineBlockAt(pos).top + height) viewport.from = view.state.doc.lineAt(pos).from;
    }
    return viewport;
  };
  return () => {
    state.getViewport = original;
  };
}

const floatLayout = ViewPlugin.fromClass(
  class {
    observer: ResizeObserver;
    /** Line start of each floated page seen so far, and how tall it is. */
    floats = new Map<number, number>();
    restore: () => void;
    constructor(readonly view: EditorView) {
      this.restore = keepFloatsDrawn(view, () => this.floats);
      this.observer = new ResizeObserver(() => this.measure());
      this.observer.observe(view.contentDOM);
      this.measure();
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.floats = new Map([...this.floats].map(([pos, h]) => [u.state.doc.lineAt(u.changes.mapPos(pos)).from, h]));
      if (u.docChanged || u.geometryChanged || u.viewportChanged || u.selectionSet) this.measure();
    }
    destroy() {
      this.observer.disconnect();
      this.restore();
    }
    measure() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const current = view.state.field(padding);
          const next = new Map<number, number>();
          const seen = new Set<number>();
          // Forget lines that are drawn and no longer hold a page; the others are measured below.
          const { from, to } = view.viewport;
          for (const pos of this.floats.keys()) if (pos >= from && pos <= to) this.floats.delete(pos);
          for (const float of view.contentDOM.querySelectorAll<HTMLElement>(".cm-pdf-wrap-left, .cm-pdf-wrap-right, .cm-pdf-side")) {
            const line = view.state.doc.lineAt(view.posAtDOM(float));
            this.floats.set(line.from, float.offsetHeight + 16);
            if (!float.classList.contains("cm-pdf-side")) continue;
            const end = paragraphEnd(view, line.number);
            seen.add(end);
            const block = view.lineBlockAt(end);
            const had = current.get(end) ?? 0;
            const textBottom = view.documentTop + block.bottom - had;
            const need = Math.round(float.getBoundingClientRect().bottom + 6 - textBottom);
            if (need > 0) next.set(end, need);
          }
          // Keep what is known about embeds scrolled out of sight.
          for (const [pos, px] of current) if (!seen.has(pos) && (pos < view.viewport.from || pos > view.viewport.to)) next.set(pos, px);
          const same = next.size === current.size && [...next].every(([pos, px]) => Math.abs((current.get(pos) ?? -9) - px) <= 1);
          return same ? null : next;
        },
        write: (next, view) => {
          if (next) queueMicrotask(() => view.dom.isConnected && view.dispatch({ effects: setPadding.of(next) }));
        },
      });
    }
  },
);

export const pdfLayout: Extension = [padding, floatLayout];
