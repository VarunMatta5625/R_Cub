// Plot blocks on screen: the curve with its sliders. Dragging redraws only the picture; the text
// of the note changes only on "Save values". With the cursor inside the block it shows as source
// with the plot underneath.

import { redo, undo } from "@codemirror/commands";
import { StateField, type EditorState, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { calcReady, type CalcBlock } from "../lib/calc";
import { AREA, KEPT, WIDTH, buildPlot, drawing, findPlotBlocks, plotState, plotSvg, short, sliderText, withValues, type Plot, type Range as View } from "../lib/plot";
import { calcBlocks, calcLoaded, calcResults } from "./latexWidgets";

const blockCache = new WeakMap<Text, CalcBlock[]>();
function plotBlocks(doc: Text): CalcBlock[] {
  let b = blockCache.get(doc);
  if (!b) blockCache.set(doc, (b = findPlotBlocks(doc.toString())));
  return b;
}

type Vars = ReadonlyMap<string, unknown>;
const NO_VARS: Vars = new Map();
const heights = new Map<string, number>();
const cancel = new WeakMap<HTMLElement, () => void>();

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = "") => {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
};

/** The block now holding this widget, which may have moved since it was drawn. */
function blockAt(view: EditorView, el: HTMLElement): CalcBlock | undefined {
  const pos = view.posAtDOM(el);
  return plotBlocks(view.state.doc).find((b) => pos >= b.from && pos <= b.to);
}

class PlotWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly vars: Vars | null,
    /** The calculator names the block mentions and their values; a change draws it afresh. */
    readonly signature: string,
    readonly preview: boolean,
  ) {
    super();
  }
  eq(o: PlotWidget) {
    return o.src === this.src && o.signature === this.signature && o.preview === this.preview && !!o.vars === !!this.vars;
  }
  get estimatedHeight() {
    return heights.get(this.src) ?? 340 + 28 * (this.src.match(/slider\s*\(/g)?.length ?? 0);
  }
  toDOM(view: EditorView) {
    const el = element("div", "cm-plot" + (this.preview ? " cm-plot-preview" : ""));
    // Clicks work the plot; they must not move the cursor into the block and swap it for its source.
    el.addEventListener("mousedown", (e) => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
    });
    if (!this.vars) {
      el.textContent = "Loading the plot…";
      return el;
    }
    const plot = buildPlot(this.src, this.vars);
    const bar = element("div", "plot-bar");
    const button = (label: string, title: string, run: () => void) => {
      const b = element("button", "plot-button", label);
      b.type = "button";
      b.title = title;
      b.addEventListener("click", run);
      bar.append(b);
      return b;
    };
    const edit = () => {
      const block = blockAt(view, el);
      if (!block) return;
      const { doc } = view.state;
      view.dispatch({ selection: { anchor: Math.min(doc.lineAt(block.from).to + 1, block.to) }, scrollIntoView: true });
      view.focus();
    };
    if (plot.curves.length) this.draw(view, el, plot, button);
    if (!this.preview) button("Edit", "Show the block as text", edit);
    el.append(bar);
    if (plot.errors.length) {
      const box = element("div", "latex-err", plot.errors.join("\n"));
      box.style.whiteSpace = "pre-line";
      el.append(box);
    }
    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      if (heights.size >= KEPT) heights.delete(heights.keys().next().value!);
      heights.set(this.src, el.offsetHeight);
      view.requestMeasure();
    });
    return el;
  }

  private draw(view: EditorView, el: HTMLElement, plot: Plot, button: (label: string, title: string, run: () => void) => HTMLButtonElement) {
    const state = plotState(this.src);
    state.fitted = null;
    const chart = element("div", "plot-chart");
    const readout = element("div", "plot-readout");
    let shown: ReturnType<typeof drawing>;
    let frame = 0;
    const draw = () => {
      frame = 0;
      shown = drawing(plot, state);
      chart.innerHTML = plotSvg(plot, shown.series, shown.range); // built here; labels are escaped
      readout.textContent = "";
    };
    // Many slider and pointer events can arrive between two frames; draw once for them.
    const redraw = () => (frame ||= requestAnimationFrame(draw));
    cancel.set(el, () => cancelAnimationFrame(frame));
    draw();

    /** Where a pointer is, as a fraction across and down the plotting area. */
    const at = (e: { clientX: number; clientY: number }) => {
      const box = chart.querySelector("svg")!.getBoundingClientRect();
      const scale = box.width / WIDTH;
      return { x: (e.clientX - box.left - AREA.left * scale) / (AREA.width * scale), y: (e.clientY - box.top - AREA.top * scale) / (AREA.height * scale), scale };
    };
    const zoom = (factor: number, fx = 0.5, fy = 0.5) => {
      const r = shown.range;
      const x = r.x0 + fx * (r.x1 - r.x0);
      const y = r.y1 - fy * (r.y1 - r.y0);
      const next = { x0: x - (x - r.x0) * factor, x1: x + (r.x1 - x) * factor, y0: y - (y - r.y0) * factor, y1: y + (r.y1 - y) * factor };
      if (next.x1 - next.x0 < 1e-9 || next.x1 - next.x0 > 1e12) return;
      state.view = next;
      shown = { ...shown, range: next };
      redraw();
    };

    let drag: { x: number; y: number; range: View } | null = null;
    chart.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const p = at(e);
      drag = { x: p.x, y: p.y, range: shown.range };
      chart.setPointerCapture(e.pointerId);
    });
    const drop = () => (drag = null);
    chart.addEventListener("pointerup", drop);
    chart.addEventListener("pointercancel", drop);
    chart.addEventListener("pointermove", (e) => {
      const p = at(e);
      if (drag) {
        const { range: r } = drag;
        const dx = (p.x - drag.x) * (r.x1 - r.x0);
        const dy = (p.y - drag.y) * (r.y1 - r.y0);
        if (!dx && !dy) return;
        state.view = { x0: r.x0 - dx, x1: r.x1 - dx, y0: r.y0 + dy, y1: r.y1 + dy };
        shown = { ...shown, range: state.view };
        redraw();
        return;
      }
      this.read(chart, readout, plot, shown, p.x);
    });
    chart.addEventListener("pointerleave", () => {
      chart.querySelector(".plot-cursor")?.remove();
      readout.textContent = "";
    });
    // Pinch zooms. A plain scroll is left alone so that it scrolls the note.
    chart.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const p = at(e);
      zoom(Math.exp(e.deltaY * 0.01), p.x, p.y);
    });
    // The macOS web view reports a trackpad pinch this way instead.
    let pinch = 1;
    chart.addEventListener("gesturestart", (e) => {
      e.preventDefault();
      pinch = 1;
    });
    chart.addEventListener("gesturechange", (e) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      const p = at(g);
      zoom(pinch / g.scale, p.x, p.y);
      pinch = g.scale;
    });
    el.append(chart, readout);

    const inputs = plot.sliders.map((s) => {
      const row = element("label", "plot-slider");
      const name = element("span", "plot-name", sliderText(s, state.values[s.name] ?? s.start));
      const input = element("input", "");
      input.type = "range";
      input.min = String(s.min);
      input.max = String(s.max);
      input.step = String(s.step);
      input.value = String(state.values[s.name] ?? s.start);
      input.setAttribute("aria-label", s.name);
      input.addEventListener("input", () => {
        state.values[s.name] = Number(input.value);
        name.textContent = sliderText(s, Number(input.value));
        redraw();
      });
      // So that arrows move a clicked slider and typing never lands in text nobody is looking at,
      // WebKit needs both: a tabindex, or a click leaves the keyboard in the note; and no caret left in
      // the note, or the next key typed goes there and takes the keyboard back.
      input.tabIndex = 0;
      input.addEventListener("focus", () => getSelection()?.removeAllRanges());
      // Undo in a focused slider means undo in the note.
      input.addEventListener("keydown", (e) => {
        if (!e.metaKey || e.key.toLowerCase() !== "z") return;
        e.preventDefault();
        (e.shiftKey ? redo : undo)(view);
      });
      row.append(name, input);
      el.append(row);
      return { s, input, name };
    });

    button("−", "Zoom out", () => zoom(1.4));
    button("+", "Zoom in", () => zoom(1 / 1.4));
    button("Reset", "Sliders and view back to what the note says", () => {
      Object.assign(state, { values: {}, view: null, fitted: null });
      for (const { s, input, name } of inputs) {
        input.value = String(s.start);
        name.textContent = sliderText(s, s.start);
      }
      redraw();
    });
    if (inputs.length)
      button("Save values", "Write the slider positions into the note", () => {
        const block = blockAt(view, el);
        if (!block) return;
        const text = withValues(block.src, state.values);
        if (text === block.src) return;
        Object.assign(plotState(text), { values: {}, view: state.view });
        const from = view.state.doc.lineAt(block.from).to + 1;
        view.dispatch({ changes: { from, to: from + block.src.length, insert: text }, userEvent: "input" });
        view.focus();
      });
  }

  /** The values under the pointer, with a line and a dot on each curve. */
  private read(chart: HTMLElement, readout: HTMLElement, plot: Plot, { series, range }: ReturnType<typeof drawing>, fx: number) {
    const svg = chart.querySelector("svg")!;
    svg.querySelector(".plot-cursor")?.remove();
    readout.textContent = "";
    if (fx < 0 || fx > 1 || !series.length) return;
    const i = Math.round(fx * (series[0].length - 1));
    const x = range.x0 + (i / (series[0].length - 1)) * (range.x1 - range.x0);
    const make = (tag: string, attributes: Record<string, string | number>) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, String(v));
      return node;
    };
    const cursor = make("g", { class: "plot-cursor" });
    const px = AREA.left + fx * AREA.width;
    cursor.append(make("line", { x1: px, y1: AREA.top, x2: px, y2: AREA.top + AREA.height }));
    const parts = [`${plot.axis.name} = ${short(x)}${plot.axis.unit ? " " + plot.axis.unit : ""}`];
    series.forEach((ys, c) => {
      const y = ys[i];
      parts.push(`${plot.curves[c]} = ${short(y)}${plot.yUnit && Number.isFinite(y) ? " " + plot.yUnit : ""}`);
      if (y >= range.y0 && y <= range.y1) cursor.append(make("circle", { class: `plot-c${c}`, cx: px, cy: AREA.top + (AREA.height * (range.y1 - y)) / (range.y1 - range.y0), r: 3 }));
    });
    svg.append(cursor);
    readout.textContent = parts.join("   ");
  }

  destroy(dom: HTMLElement) {
    cancel.get(dom)?.();
  }
  ignoreEvent() {
    return true;
  }
}

function build(state: EditorState): { decos: DecorationSet; atomic: DecorationSet } {
  const blocks = plotBlocks(state.doc);
  const decos: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const ready = blocks.length > 0 && calcReady();
  const calc = ready ? calcBlocks(state.doc) : [];
  const results = calc.length ? calcResults(state.doc) : null;
  for (const b of blocks) {
    // A plot sees the names defined by the calculator blocks above it.
    let vars = NO_VARS;
    calc.forEach((c, i) => {
      if (c.to < b.from) vars = results![i].vars;
    });
    const words = new Set(b.src.match(/[A-Za-z]\w*/g));
    const signature = [...vars].filter(([name]) => words.has(name)).map(([name, v]) => `${name}=${String(v)}`).join(";");
    const widget = (preview: boolean) => new PlotWidget(b.src, ready ? vars : null, signature, preview);
    if (state.selection.ranges.some((r) => r.to >= b.from && r.from <= b.to)) decos.push(Decoration.widget({ widget: widget(true), block: true, side: 1 }).range(b.to));
    else {
      const d = Decoration.replace({ widget: widget(false), block: true }).range(b.from, b.to);
      decos.push(d);
      atomic.push(d);
    }
  }
  return { decos: Decoration.set(decos, true), atomic: Decoration.set(atomic, true) };
}

const field = StateField.define<ReturnType<typeof build>>({
  create: build,
  update: (value, tr) => (tr.docChanged || tr.selection || tr.reconfigured || tr.effects.some((e) => e.is(calcLoaded)) ? build(tr.state) : value),
});

export const plotWidgets: Extension = [
  field,
  EditorView.decorations.from(field, (v) => v.decos),
  EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
];
