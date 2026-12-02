// Renders ||| blocks and $math$ in place. A block shows as a figure or equation while the cursor is
// elsewhere; with the cursor inside it shows the source plus a live preview underneath. Failures
// render as a red message instead of a figure.

import { EditorState, StateField, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { scanLatex, type LatexSpan } from "../lib/ext";
import { loadKatex, renderBlock, renderInlineMath, type Shown } from "../latex/render";

const spanCache = new WeakMap<Text, LatexSpan[]>();
/** LaTeX spans of a document, reused while only the selection changes. */
export function latexSpans(doc: Text): LatexSpan[] {
  let s = spanCache.get(doc);
  if (!s) spanCache.set(doc, (s = scanLatex(doc.toString())));
  return s;
}

/** First span whose range contains pos (spans are sorted and disjoint). */
export function spanAt(spans: LatexSpan[], pos: number): LatexSpan | undefined {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = spans[mid];
    if (pos < s.from) hi = mid - 1;
    else if (pos >= s.to) lo = mid + 1;
    else return s;
  }
  return undefined;
}

const results = new Map<string, Shown>();
const RESULTS_MAX = 200;
const keyOf = (src: string, info: string) => info + "\x00" + src;
const heights = new Map<string, number>();

function remember(key: string, s: Shown) {
  if (results.size >= RESULTS_MAX) results.delete(results.keys().next().value!);
  results.set(key, s);
}

function errorBox(s: Extract<Shown, { ok: false }>, inline: boolean): HTMLElement {
  const box = document.createElement(inline ? "span" : "div");
  box.className = "latex-err";
  const title = document.createElement(inline ? "span" : "div");
  title.className = "latex-err-title";
  title.textContent = (inline ? "⚠ " : "LaTeX error: ") + s.message;
  box.append(title);
  if (s.context) {
    const ctx = document.createElement(inline ? "span" : "pre");
    ctx.className = "latex-err-ctx";
    ctx.textContent = s.context;
    if (inline) box.title = s.context;
    else box.append(ctx);
  }
  return box;
}

function fill(el: HTMLElement, s: Shown, inline: boolean) {
  el.classList.remove("latex-pending");
  if (s.ok) {
    el.classList.remove("latex-failed");
    el.innerHTML = s.html; // KaTeX output, or SVG that went through DOMPurify
  } else {
    el.classList.add("latex-failed");
    el.replaceChildren(errorBox(s, inline));
  }
}

/** The last good figure, shown dimmed in a live preview while the next one renders. */
let lastGood: string | null = null;

/** Per-DOM-element render state: CodeMirror may call toDOM again on the same widget after it scrolls back in. */
interface Live {
  dead: boolean;
  abort: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}
const live = new WeakMap<HTMLElement, Live>();

class BlockWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly info: string,
    readonly preview: boolean,
  ) {
    super();
  }
  get estimatedHeight() {
    return heights.get(keyOf(this.src, this.info)) ?? (this.preview ? 60 : 80);
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-latex" + (this.preview ? " cm-latex-preview" : "");
    const st: Live = { dead: false, abort: new AbortController() };
    live.set(el, st);
    const key = keyOf(this.src, this.info);
    const hit = results.get(key);
    const done = (s: Shown) => {
      if (st.dead) return;
      remember(key, s);
      fill(el, s, false);
      if (s.ok && this.preview) lastGood = s.html;
      heights.set(key, el.offsetHeight || heights.get(key) || 0);
      view.requestMeasure();
    };
    if (hit) fill(el, hit, false);
    else {
      el.classList.add("latex-pending");
      if (this.preview && lastGood) el.innerHTML = lastGood;
      else el.textContent = this.preview ? "" : "Rendering…";
      // A preview waits for a pause in typing so each keystroke does not start a TeX run.
      st.timer = setTimeout(() => void renderBlock(this.src, this.info, { signal: st.abort.signal }).then((s) => !st.abort.signal.aborted && done(s)), this.preview ? 350 : 0);
    }
    if (!this.preview) {
      el.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        view.dispatch({ selection: { anchor: view.posAtDOM(el) }, scrollIntoView: true });
        view.focus();
      });
    }
    return el;
  }
  eq(o: BlockWidget) {
    return o.src === this.src && o.info === this.info && o.preview === this.preview;
  }
  destroy(dom: HTMLElement) {
    const st = live.get(dom);
    if (!st) return;
    st.dead = true;
    clearTimeout(st.timer);
    st.abort.abort();
  }
  ignoreEvent() {
    return true;
  }
}

class InlineWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly display: boolean,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-math" + (this.display ? " cm-math-display" : "");
    const st: Live = { dead: false, abort: new AbortController() };
    live.set(el, st);
    const show = () => {
      if (st.dead) return;
      const s = renderInlineMath(this.src, this.display);
      if (!s) return;
      fill(el, s, true);
      view.requestMeasure();
    };
    if (renderInlineMath(this.src, this.display)) show();
    else {
      el.classList.add("latex-pending");
      el.textContent = this.src;
      void loadKatex().then(show);
    }
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.posAtDOM(el) + 1 }, scrollIntoView: true });
      view.focus();
    });
    return el;
  }
  eq(o: InlineWidget) {
    return o.src === this.src && o.display === this.display;
  }
  destroy(dom: HTMLElement) {
    const st = live.get(dom);
    if (st) st.dead = true;
  }
  ignoreEvent() {
    return true;
  }
}

const srcLine = (extra: string) => Decoration.line({ class: "cm-codeblock cm-latex-src" + extra });
const dimMark = Decoration.mark({ class: "cm-syntax" });
const srcMark = Decoration.mark({ class: "cm-math-src" });

interface Built {
  decos: DecorationSet;
  /** Replaced ranges only, so the cursor steps over a rendered figure as one unit. */
  atomic: DecorationSet;
}

function build(state: EditorState): Built {
  const doc = state.doc;
  const spans = latexSpans(doc);
  const decos: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  for (const s of spans) {
    if (!s.closed) {
      // An unfinished fence: show it as source so it is clear nothing renders yet.
      if (s.kind === "block") decos.push(dimMark.range(s.from, doc.lineAt(s.from).to));
      continue;
    }
    const touched = state.selection.ranges.some((r) => r.to >= s.from && r.from <= s.to);
    if (touched) {
      if (s.block) {
        const a = doc.lineAt(s.from).number;
        const b = doc.lineAt(s.to).number;
        for (let n = a; n <= b; n++) {
          const line = doc.line(n);
          decos.push(srcLine((n === a ? " cm-codeblock-first" : "") + (n === b ? " cm-codeblock-last" : "")).range(line.from));
        }
        if (s.kind === "block") {
          decos.push(dimMark.range(doc.line(a).from, doc.line(a).to));
          decos.push(dimMark.range(doc.line(b).from, doc.line(b).to));
        }
        decos.push(
          Decoration.widget({ widget: new BlockWidget(s.src, s.kind === "block" ? s.info : "math", true), block: true, side: 1 }).range(s.to),
        );
      } else decos.push(srcMark.range(s.from, s.to));
      continue;
    }
    if (s.block) {
      const d = Decoration.replace({ widget: new BlockWidget(s.src, s.kind === "block" ? s.info : "math", false), block: true });
      decos.push(d.range(s.from, s.to));
      atomic.push(d.range(s.from, s.to));
    } else {
      const d = Decoration.replace({ widget: new InlineWidget(s.src, s.kind === "display") });
      decos.push(d.range(s.from, s.to));
      atomic.push(d.range(s.from, s.to));
    }
  }
  return { decos: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) };
}

const field = StateField.define<Built>({
  create: build,
  update(value, tr) {
    return tr.docChanged || tr.selection || tr.reconfigured ? build(tr.state) : value;
  },
});

export const latexWidgets: Extension = [
  field,
  EditorView.decorations.from(field, (v) => v.decos),
  EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
];
