// Renders ||| blocks and $math$ in place. A block shows as a figure or equation while the cursor is
// elsewhere; with the cursor inside it shows the source plus a live preview underneath. Failures
// render as a red message instead of a figure.

import { EditorState, StateEffect, StateField, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { calcReady, calculate, findCalcBlocks, loadCalc, type CalcBlock, type CalcResult } from "../lib/calc";
import { calcOptions } from "../lib/settings";
import { scanLatex, type LatexSpan } from "../lib/ext";
import { findPlotBlocks } from "../lib/plot";
import { loadKatex, renderBlock, renderInlineMath, type Shown } from "../latex/render";
import { numberEquations, refText, type Equations, type Label } from "../latex/equations";

const spanCache = new WeakMap<Text, LatexSpan[]>();
/** LaTeX spans of a document, reused while only the selection changes. */
export function latexSpans(doc: Text): LatexSpan[] {
  let s = spanCache.get(doc);
  if (!s) spanCache.set(doc, (s = scanLatex(doc.toString())));
  return s;
}

const equationCache = new WeakMap<Text, Equations>();
/** Equation numbers and references of a document. */
export function equations(doc: Text): Equations {
  let e = equationCache.get(doc);
  if (!e) equationCache.set(doc, (e = numberEquations(doc.toString(), latexSpans(doc))));
  return e;
}

const calcCache = new WeakMap<Text, CalcBlock[]>();
export function calcBlocks(doc: Text): CalcBlock[] {
  let c = calcCache.get(doc);
  if (!c) calcCache.set(doc, (c = findCalcBlocks(doc.toString())));
  return c;
}

const resultCache = new WeakMap<Text, { key: string; results: CalcResult[] }>();
/** The calculator blocks of a document worked out; null until the engine has loaded. */
export function calcResults(doc: Text): CalcResult[] | null {
  if (!calcReady()) return null;
  const options = calcOptions();
  const key = `${options.digits}:${options.scientific}`;
  let c = resultCache.get(doc);
  if (!c || c.key !== key) resultCache.set(doc, (c = { key, results: calculate(calcBlocks(doc).map((b) => b.src), options) }));
  return c.results;
}

export const calcLoaded = StateEffect.define<null>();
/** Fetches the calculator engine the first time a note needs it. */
const calcLoader = ViewPlugin.fromClass(
  class {
    private asked = false;
    private gone = false;
    constructor(readonly view: EditorView) {
      this.check(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.check(u.view);
    }
    check(view: EditorView) {
      if (this.asked || calcReady() || !(calcBlocks(view.state.doc).length || findPlotBlocks(view.state.doc.toString()).length)) return;
      this.asked = true;
      void loadCalc().then(() => !this.gone && this.view.dispatch({ effects: calcLoaded.of(null) }));
    }
    destroy() {
      this.gone = true;
    }
  },
);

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
    /** Shown under the block, such as a repeated label. */
    readonly warning = "",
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
      this.warn(el);
      if (s.ok && this.preview) lastGood = s.html;
      heights.set(key, el.offsetHeight || heights.get(key) || 0);
      view.requestMeasure();
    };
    if (hit) {
      fill(el, hit, false);
      this.warn(el);
    } else {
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
  private warn(el: HTMLElement) {
    if (!this.warning) return;
    const w = document.createElement("div");
    w.className = "latex-err latex-warn";
    w.textContent = this.warning;
    el.append(w);
  }
  eq(o: BlockWidget) {
    return o.src === this.src && o.info === this.info && o.preview === this.preview && o.warning === this.warning;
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

/** \eqref / \ref in ordinary text: the number. Click to go to the equation, hover to see it. */
class RefWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly name: string,
    /** Source of the equation referred to (or "Figure n: caption"), or "" if there is no such label. */
    readonly preview: string,
    readonly figure: boolean,
    /** Distance from the reference to the equation, so jumping survives edits elsewhere. */
    readonly target: number | null,
  ) {
    super();
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = "cm-eqref" + (this.target === null ? " cm-eqref-missing" : "");
    el.textContent = this.text;
    let card: HTMLElement | null = null;
    const hide = () => {
      card?.remove();
      card = null;
    };
    el.addEventListener("mouseenter", () => {
      hide();
      card = document.createElement("div");
      card.className = "cm-ref-card";
      const box = el.getBoundingClientRect();
      card.style.left = Math.min(box.left, window.innerWidth - 380) + "px";
      card.style.top = box.bottom + 6 + "px";
      if (this.target === null) card.textContent = "Nothing is labelled " + this.name;
      else if (this.figure) card.textContent = this.preview;
      else {
        const shown = card;
        void loadKatex().then(() => {
          const s = renderInlineMath(this.preview, true);
          if (s) fill(shown, s, false);
        });
      }
      document.body.append(card);
    });
    el.addEventListener("mouseleave", hide);
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      hide();
      const pos = view.posAtDOM(el);
      if (this.target === null || e.altKey) view.dispatch({ selection: { anchor: pos + 1 } });
      else view.dispatch({ selection: { anchor: pos + this.target }, effects: EditorView.scrollIntoView(pos + this.target, { y: "center" }) });
      view.focus();
    });
    live.set(el, { dead: false, abort: new AbortController() });
    el.addEventListener("cub-destroy", hide);
    return el;
  }
  destroy(dom: HTMLElement) {
    dom.dispatchEvent(new Event("cub-destroy"));
  }
  eq(o: RefWidget) {
    return o.text === this.text && o.name === this.name && o.preview === this.preview && o.figure === this.figure && o.target === this.target;
  }
  ignoreEvent() {
    return true;
  }
}

const refTarget = (label: Label | undefined, from: number) => (label ? label.from - from : null);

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
  const eq = equations(doc);
  const warning = (s: LatexSpan) => {
    const names = eq.duplicates.get(s.from);
    return names ? "Label used more than once: " + names.join(", ") : "";
  };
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
          Decoration.widget({ widget: new BlockWidget(eq.src(s), s.kind === "block" ? s.info : "math", true, warning(s)), block: true, side: 1 }).range(s.to),
        );
      } else decos.push(srcMark.range(s.from, s.to));
      continue;
    }
    if (s.block) {
      const d = Decoration.replace({ widget: new BlockWidget(eq.src(s), s.kind === "block" ? s.info : "math", false, warning(s)), block: true });
      decos.push(d.range(s.from, s.to));
      atomic.push(d.range(s.from, s.to));
    } else {
      const d = Decoration.replace({ widget: new InlineWidget(eq.src(s), s.kind === "display") });
      decos.push(d.range(s.from, s.to));
      atomic.push(d.range(s.from, s.to));
    }
  }
  const calc = calcBlocks(doc);
  const results = calc.length ? calcResults(doc) : null;
  calc.forEach((b, i) => {
    const src = results?.[i].tex ?? "\\text{Calculating…}";
    const notes = results?.[i].messages.join("\n") ?? "";
    if (state.selection.ranges.some((r) => r.to >= b.from && r.from <= b.to)) {
      decos.push(Decoration.widget({ widget: new BlockWidget(src, "math", true, notes), block: true, side: 1 }).range(b.to));
    } else {
      const d = Decoration.replace({ widget: new BlockWidget(src, "math", false, notes), block: true });
      decos.push(d.range(b.from, b.to));
      atomic.push(d.range(b.from, b.to));
    }
  });
  for (const r of eq.refs) {
    if (state.selection.ranges.some((x) => x.to >= r.from && x.from <= r.to)) continue;
    const label = eq.labels.get(r.label);
    const preview = !label ? "" : label.span ? eq.src(label.span) : `Figure ${label.number}: ${label.figure}`;
    const widget = new RefWidget(refText(label, r.parens), r.label, preview, !!label && !label.span, refTarget(label, r.from));
    const d = Decoration.replace({ widget });
    decos.push(d.range(r.from, r.to));
    atomic.push(d.range(r.from, r.to));
  }
  return { decos: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) };
}

const field = StateField.define<Built>({
  create: build,
  update(value, tr) {
    return tr.docChanged || tr.selection || tr.reconfigured || tr.effects.some((e) => e.is(calcLoaded)) ? build(tr.state) : value;
  },
});

export const latexWidgets: Extension = [
  field,
  calcLoader,
  EditorView.decorations.from(field, (v) => v.decos),
  EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
];
