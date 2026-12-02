// Bear-style live markdown: the document stays plain markdown; syntax is styled, dimmed, or
// hidden (away from the cursor line) and a few constructs render as widgets.

import { syntaxTree, syntaxHighlighting } from "@codemirror/language";
import { Facet, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { classHighlighter } from "@lezer/highlight";
import { openUrl } from "@tauri-apps/plugin-opener";
import { attachmentUrl } from "../lib/api";
import { showMenuAt } from "../components/ContextMenu";
import { scanFormats, splitAlt, type FormatMark, type FormatSpan } from "../lib/ext";
import { scan, type Token } from "../lib/parse";
import { endImageDrag, imageMenu, setImageWidth, startImageDrag } from "./imageActions";
import { latexSpans, spanAt } from "./latexWidgets";

export const hideSyntax = Facet.define<boolean, boolean>({ combine: (v) => v[0] ?? true });

class BulletWidget extends WidgetType {
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-bullet";
    s.textContent = "•";
    return s;
  }
  eq() {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  toDOM(view: EditorView) {
    const s = document.createElement("span");
    s.className = "cm-check" + (this.checked ? " cm-check-on" : "");
    s.setAttribute("role", "checkbox");
    s.setAttribute("aria-checked", String(this.checked));
    s.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(s);
      const marker = view.state.sliceDoc(pos, pos + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: marker[1] === " " ? "x" : " " }, userEvent: "input.toggle" });
    });
    return s;
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  ignoreEvent() {
    return true;
  }
}

class HrWidget extends WidgetType {
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-hr";
    return s;
  }
  eq() {
    return true;
  }
}

/** An image in the note. Drag its corner to resize, drag the picture to move it, right-click for more. */
class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    /** Alt text as written; it may end in a width, `photo|300`. */
    readonly alt: string,
    /** Attachment file name, or null for a web image. */
    readonly name: string | null,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const { text, width } = splitAlt(this.alt);
    const wrap = document.createElement("span");
    wrap.className = "cm-image-wrap";
    wrap.draggable = true;
    const img = document.createElement("img");
    img.className = "cm-image";
    img.src = this.src;
    img.alt = text;
    if (width) img.style.width = width + "px";
    img.draggable = false;
    img.decoding = "async"; // large pasted screenshots decode off the main thread
    img.addEventListener("load", () => view.requestMeasure());
    const grip = document.createElement("span");
    grip.className = "cm-image-grip";
    grip.title = "Drag to resize";
    wrap.append(img, grip);

    wrap.addEventListener("dragstart", (e) => startImageDrag(e, view, wrap));
    wrap.addEventListener("dragend", endImageDrag);
    wrap.addEventListener("contextmenu", (e) => showMenuAt(e, imageMenu(view, wrap, this.name)));
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const x0 = e.clientX;
      const w0 = img.getBoundingClientRect().width;
      const limit = (view.contentDOM.clientWidth || 4000) - 8;
      const size = (ev: PointerEvent) => Math.round(Math.min(limit, Math.max(40, w0 + ev.clientX - x0)));
      const move = (ev: PointerEvent) => {
        img.style.width = size(ev) + "px";
        view.requestMeasure();
      };
      const up = (ev: PointerEvent) => {
        grip.removeEventListener("pointermove", move);
        grip.removeEventListener("pointerup", up);
        grip.removeEventListener("pointercancel", up);
        setImageWidth(view, wrap, size(ev));
      };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("pointerup", up);
      grip.addEventListener("pointercancel", up);
    });
    return wrap;
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt;
  }
}

const dim = Decoration.mark({ class: "cm-syntax" });
const strong = Decoration.mark({ class: "cm-strong" });
const em = Decoration.mark({ class: "cm-em" });
const strike = Decoration.mark({ class: "cm-strike" });
const inlineCode = Decoration.mark({ class: "cm-inline-code" });
const listNum = Decoration.mark({ class: "cm-listnum" });
const taskDone = Decoration.line({ class: "cm-task-done" });

// Tag/link scan of a document, reused while only the selection or viewport changes.
const scanCache = new WeakMap<Text, Token[]>();
function tokensOf(doc: Text): Token[] {
  let t = scanCache.get(doc);
  if (!t) scanCache.set(doc, (t = scan(doc.toString())));
  return t;
}
const formatCache = new WeakMap<Text, FormatSpan[]>();
function formatsOf(doc: Text): FormatSpan[] {
  let f = formatCache.get(doc);
  if (!f) formatCache.set(doc, (f = scanFormats(doc.toString(), latexSpans(doc))));
  return f;
}
const FORMAT_CLASS: Record<FormatMark, string> = {
  ":": "fmt-hl",
  ";": "fmt-fg",
  "+": "fmt-ul",
  "^": "fmt-sup",
  ",": "fmt-sub",
  "?": "fmt-spoiler",
  "=": "fmt-kbd",
  "!": "fmt-sc",
};
const formatMarks = new Map<string, Decoration>();
function formatMark(f: FormatSpan): Decoration {
  const cls = FORMAT_CLASS[f.mark] + (f.color ? " fmt-c-" + f.color : "");
  let d = formatMarks.get(cls);
  if (!d) formatMarks.set(cls, (d = Decoration.mark({ class: cls })));
  return d;
}
const hidden = Decoration.replace({});
const lineDeco = (cls: string) => Decoration.line({ class: cls });
const bullet = Decoration.replace({ widget: new BulletWidget() });
const hr = Decoration.replace({ widget: new HrWidget() });

function imageSrc(url: string): string | null {
  if (url.startsWith("att:")) return attachmentUrl(url.slice(4));
  if (/^(https?:|data:image\/)/.test(url)) return url;
  return null;
}

function build(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const hide = state.facet(hideSyntax);
  const active = new Set<number>();
  for (const r of state.selection.ranges) {
    for (let l = doc.lineAt(r.from).number; l <= doc.lineAt(r.to).number; l++) active.add(l);
  }
  const out: Range<Decoration>[] = [];
  const syn = (from: number, to: number) => {
    if (from >= to) return;
    if (hide && !active.has(doc.lineAt(from).number)) out.push(hidden.range(from, to));
    else out.push(dim.range(from, to));
  };
  const lines = (from: number, to: number, cls: string, firstCls?: string, lastCls?: string) => {
    const a = doc.lineAt(from).number;
    const b = doc.lineAt(to).number;
    for (let n = a; n <= b; n++) {
      const extra = (n === a && firstCls ? " " + firstCls : "") + (n === b && lastCls ? " " + lastCls : "");
      out.push(lineDeco(cls + extra).range(doc.line(n).from));
    }
  };

  const latex = latexSpans(doc);
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (ref) => {
        // LaTeX is not markdown: nothing inside a closed block or $math$ gets markdown styling.
        if (latex.length && spanAt(latex, ref.from)?.closed) return false;
        const name = ref.name;
        const heading = /^ATXHeading([1-6])$/.exec(name);
        if (heading) return void lines(ref.from, ref.to, "cm-h cm-h" + heading[1]);
        const setext = /^SetextHeading([12])$/.exec(name);
        if (setext) {
          const first = doc.lineAt(ref.from);
          out.push(lineDeco("cm-h cm-h" + setext[1]).range(first.from));
          return;
        }
        switch (name) {
          case "HeaderMark": {
            const parent = ref.node.parent?.name ?? "";
            if (parent.startsWith("ATX") && ref.from === ref.node.parent!.from) {
              const line = doc.lineAt(ref.from);
              syn(ref.from, Math.min(ref.to + 1, line.to));
            } else out.push(dim.range(ref.from, ref.to));
            break;
          }
          case "StrongEmphasis":
            out.push(strong.range(ref.from, ref.to));
            break;
          case "Emphasis":
            out.push(em.range(ref.from, ref.to));
            break;
          case "Strikethrough":
            out.push(strike.range(ref.from, ref.to));
            break;
          case "InlineCode":
            out.push(inlineCode.range(ref.from, ref.to));
            break;
          case "EmphasisMark":
          case "StrikethroughMark":
            syn(ref.from, ref.to);
            break;
          case "CodeMark":
            if (ref.node.parent?.name === "InlineCode") syn(ref.from, ref.to);
            else out.push(dim.range(ref.from, ref.to));
            break;
          case "CodeInfo":
            out.push(dim.range(ref.from, ref.to));
            break;
          case "FencedCode":
            lines(ref.from, ref.to, "cm-codeblock", "cm-codeblock-first", "cm-codeblock-last");
            break;
          case "CodeBlock":
            lines(ref.from, ref.to, "cm-codeblock", "cm-codeblock-first", "cm-codeblock-last");
            break;
          case "Blockquote":
            lines(ref.from, ref.to, "cm-quote");
            break;
          case "QuoteMark":
            syn(ref.from, Math.min(ref.to + 1, doc.lineAt(ref.from).to));
            break;
          case "ListMark": {
            const item = ref.node.parent;
            const isTask = !!item?.getChild("Task");
            const bulleted = item?.parent?.name === "BulletList";
            if (isTask) syn(ref.from, ref.to + 1);
            else if (bulleted) out.push((hide && !active.has(doc.lineAt(ref.from).number) ? bullet : dim).range(ref.from, ref.to));
            else out.push(listNum.range(ref.from, ref.to));
            break;
          }
          case "TaskMarker": {
            const checked = /[xX]/.test(doc.sliceString(ref.from, ref.to));
            out.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(ref.from, ref.to));
            if (checked) out.push(taskDone.range(doc.lineAt(ref.from).from));
            break;
          }
          case "HorizontalRule":
            if (!active.has(doc.lineAt(ref.from).number)) out.push(hr.range(ref.from, ref.to));
            else out.push(dim.range(ref.from, ref.to));
            break;
          case "Link": {
            const marks = ref.node.getChildren("LinkMark");
            const url = ref.node.getChild("URL");
            if (marks.length >= 2 && url) {
              const href = doc.sliceString(url.from, url.to);
              out.push(Decoration.mark({ class: "cm-link", attributes: { "data-href": href } }).range(marks[0].to, marks[1].from));
              syn(marks[0].from, marks[0].to);
              syn(marks[1].from, ref.to);
            }
            return false;
          }
          case "URL":
            if (ref.node.parent?.name !== "Link" && ref.node.parent?.name !== "Image") {
              out.push(Decoration.mark({ class: "cm-url", attributes: { "data-href": doc.sliceString(ref.from, ref.to) } }).range(ref.from, ref.to));
            }
            break;
          case "Image": {
            const url = ref.node.getChild("URL");
            const urlText = url ? doc.sliceString(url.from, url.to) : "";
            const src = url ? imageSrc(urlText) : null;
            const touched = state.selection.ranges.some((r) => r.to >= ref.from && r.from <= ref.to);
            if (src && !touched) {
              const alt = doc.sliceString(ref.from, ref.to).match(/^!\[([^\]]*)\]/)?.[1] ?? "";
              out.push(Decoration.replace({ widget: new ImageWidget(src, alt, urlText.startsWith("att:") ? urlText.slice(4) : null) }).range(ref.from, ref.to));
            } else out.push(dim.range(ref.from, ref.to));
            return false;
          }
          case "Table": {
            const a = doc.lineAt(ref.from).number;
            const b = doc.lineAt(ref.to).number;
            for (let n = a; n <= b; n++) {
              const cls = n === a ? "cm-table-row cm-table-head" : n === a + 1 ? "cm-table-row cm-table-delim" : "cm-table-row";
              out.push(lineDeco(cls).range(doc.line(n).from));
            }
            break;
          }
        }
      },
    });
  }

  // <:highlight:><y> and the other format marks; delimiters hide away from the cursor line.
  for (const f of formatsOf(doc)) {
    if (f.open[1] < f.close[0]) out.push(formatMark(f).range(f.open[1], f.close[0]));
    syn(f.open[0], f.open[1]);
    syn(f.close[0], f.close[1]);
  }

  // #tags and [[wiki links]] come from the shared scanner so the editor always agrees with the index.
  for (const t of tokensOf(doc)) {
    if (t.kind === "tag") {
      out.push(Decoration.mark({ class: "cm-tag", attributes: { "data-tag": t.value } }).range(t.from, t.to));
    } else {
      const raw = doc.sliceString(t.from, t.to);
      const pipe = raw.indexOf("|");
      const textFrom = t.from + (pipe >= 0 ? pipe + 1 : 2);
      out.push(Decoration.mark({ class: "cm-wikilink", attributes: { "data-title": t.value } }).range(textFrom, t.to - 2));
      syn(t.from, textFrom);
      syn(t.to - 2, t.to);
    }
  }
  return Decoration.set(out, true);
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((t) => t.reconfigured)) {
        this.decorations = build(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

export interface Interactions {
  openLink: (title: string, split: boolean) => void;
  openTag: (tag: string) => void;
}

/** ⌘-click follows links/tags/URLs; plain clicks always edit. */
export function interactions(h: Interactions): Extension {
  return EditorView.domEventHandlers({
    mousedown(e) {
      if (!e.metaKey || e.button !== 0) return false;
      const el = e.target as HTMLElement;
      const link = el.closest<HTMLElement>(".cm-wikilink");
      if (link?.dataset.title) {
        e.preventDefault();
        h.openLink(link.dataset.title, e.altKey);
        return true;
      }
      const tag = el.closest<HTMLElement>(".cm-tag");
      if (tag?.dataset.tag) {
        e.preventDefault();
        h.openTag(tag.dataset.tag);
        return true;
      }
      const href = el.closest<HTMLElement>("[data-href]")?.dataset.href;
      if (href && /^(https?:|mailto:|tel:)/.test(href)) {
        e.preventDefault();
        void openUrl(href);
        return true;
      }
      return false;
    },
  });
}

export const livePreview: Extension = [plugin, syntaxHighlighting(classHighlighter)];
