// Plot blocks: a ```plot fence of curves with sliders.
//
//   A = slider(0, 5, 1)        min, max, start, step (start and step may be left out)
//   y = A * sin(x)             a curve: anything that depends on the horizontal variable
//   x: -10 .. 10               the horizontal variable and its range
//   y: -6 .. 6                 optional vertical range; a unit here is the one the axis is shown in
//
// Expressions are read by the calculator, with the same units, constants and checks, and may use
// names from calculator blocks above. Units are checked once with the units attached; the thousands
// of points are then worked out on plain SI numbers, which is fast enough to redraw while dragging.

import { compileExpression, constantValue, engine, findFences, isConstant, isFunctionName, shownUnit, type CalcBlock, type Expression } from "./calc";

export const findPlotBlocks = (text: string): CalcBlock[] => findFences(text, "plot");

export interface Slider {
  name: string;
  min: number;
  max: number;
  start: number;
  step: number;
  unit: string;
}

export interface Range {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface Plot {
  axis: { name: string; min: number; max: number; unit: string };
  yRange: [number, number] | null;
  yUnit: string;
  xLabel: string;
  yLabel: string;
  sliders: Slider[];
  curves: string[];
  errors: string[];
  /** Names taken from calculator blocks. */
  externals: string[];
  /** The curves at `count` points from x0 to x1; NaN where there is no real value. */
  sample(values: Record<string, number>, x0: number, x1: number, count: number): number[][];
}

const NAME = /^[A-Za-z]\w*$/;
const RANGE = /^([A-Za-z]\w*)\s*:\s*(.+?)\s*\.\.\s*(.+)$/;
const LABEL = /^([xy])label\s*:\s*(.*)$/;
const SLIDER = /^slider\s*\((.*)\)$/;
const SINGLE = /^\s*(-?)\s*__q0\s*$/;
const MAX_CURVES = 6;
const MAX_SLIDERS = 8;

const none = new Set<string>();
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isUnit = (v: unknown): v is { value: number; toNumber(u: string): number } => typeof v === "object" && v !== null && "toNumber" in v;

/** SI value of a unit, a plain number as it is, and NaN for anything else (such as a complex number). */
const si = (v: unknown): number => (typeof v === "number" ? v : isUnit(v) ? v.value : NaN);

/** `value` in `unit` to SI, as an offset and a factor, so that degrees Celsius work too. */
function scale(unit: string): [offset: number, factor: number] {
  if (!unit) return [0, 1];
  const offset = engine().unit(0, unit) as unknown as { value: number };
  const one = engine().unit(1, unit) as unknown as { value: number };
  return [offset.value, one.value - offset.value];
}

/** A number written in a slider or range: `2`, `2*pi`, `-3 m/s`. */
function number(text: string): { value: number; unit: string } {
  const e = compileExpression(text, none, () => {});
  if (e.quantities.length === 1) {
    // The expression with its one quantity taken out must be that quantity, perhaps negated.
    const [, value, unit] = e.quantities[0];
    const sign = SINGLE.exec(text.replace(/-?\s*(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*[A-Za-z].*$/, (m) => (m.startsWith("-") ? "-__q0" : "__q0")));
    if (!sign) throw new Error(`“${text.trim()}” should be a number, optionally with a unit`);
    return { value: sign[1] ? -value : value, unit };
  }
  const v = e.run(new Map(e.uses.map((n) => [n, constantValue(n)])));
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`“${text.trim()}” is not a number`);
  return { value: v, unit: "" };
}

/** Numbers sharing a unit: the first unit written applies, and bare numbers are taken to be in it. */
function numbers(texts: string[]): { values: number[]; unit: string } {
  const read = texts.map(number);
  const unit = read.find((n) => n.unit)?.unit ?? "";
  return { values: read.map((n) => (n.unit && n.unit !== unit ? engine().unit(n.value, n.unit).toNumber(unit) : n.value)), unit };
}

/** A step of 1, 2 or 5 times a power of ten giving about `parts` parts. */
export function niceStep(span: number, parts: number): number {
  const raw = span / parts;
  const power = 10 ** Math.floor(Math.log10(raw));
  const lead = raw / power;
  return (lead < 1.5 ? 1 : lead < 3.5 ? 2 : lead < 7.5 ? 5 : 10) * power;
}

export const short = (v: number) => (Number.isFinite(v) ? String(Number(v.toPrecision(4))) : "–");

function slider(name: string, args: string): Slider {
  const texts = args.split(",").map((a) => a.trim());
  if (texts.length < 2 || texts.length > 4 || texts.some((t) => !t)) throw new Error("A slider is slider(min, max, start, step)");
  const { values, unit } = numbers(texts);
  const [min, max] = values;
  if (!(max > min)) throw new Error("The slider's maximum must be above its minimum");
  const step = values[3] ?? niceStep(max - min, 200);
  if (!(step > 0)) throw new Error("The slider's step must be above zero");
  const start = Math.min(max, Math.max(min, values[2] ?? (min + max) / 2));
  return { name, min, max, start, step, unit };
}

interface Definition {
  line: number;
  name: string;
  expr: Expression;
}

export function buildPlot(src: string, vars: ReadonlyMap<string, unknown> = new Map()): Plot {
  const errors: string[] = [];
  const fail = (line: number, e: unknown) => errors.push(`Line ${line}: ${message(e)}`);
  const lines = src.split("\n").map((text, i) => ({ line: i + 1, text: text.replace(/(^|\s)#.*$/, "").trim() }));
  const axis = { name: "x", min: -10, max: 10, unit: "" };
  let yRange: [number, number] | null = null;
  let yWritten = { line: 0, unit: "" };
  const labels = { x: "", y: "" };
  const sliders: Slider[] = [];
  const written: { line: number; name: string; body: string }[] = [];
  let axisSet = false;
  for (const { line, text } of lines) {
    if (!text) continue;
    try {
      let m: RegExpExecArray | null;
      if ((m = LABEL.exec(text))) labels[m[1] as "x" | "y"] = m[2];
      else if ((m = RANGE.exec(text))) {
        const { values, unit } = numbers([m[2], m[3]]);
        if (!(values[1] > values[0])) throw new Error("A range runs from a smaller to a larger number");
        if (m[1] === "y") {
          yRange = [values[0], values[1]];
          yWritten = { line, unit };
        } else {
          if (axisSet) throw new Error("Only one horizontal range");
          axisSet = true;
          Object.assign(axis, { name: m[1], min: values[0], max: values[1], unit });
        }
      } else if ((m = /^([^=]+?)\s*=\s*(.+)$/.exec(text))) {
        const [, name, body] = m;
        if (!NAME.test(name) || isFunctionName(name) || name === "slider") throw new Error(`“${name}” cannot be used as a name`);
        const s = SLIDER.exec(body);
        if (!s) written.push({ line, name, body });
        else if (sliders.length >= MAX_SLIDERS) throw new Error(`At most ${MAX_SLIDERS} sliders`);
        else if (sliders.some((o) => o.name === name)) throw new Error(`“${name}” has two sliders`);
        else sliders.push(slider(name, s[1]));
      } else throw new Error("Write a curve as name = expression, or a range as x: 0 .. 10");
    } catch (e) {
      fail(line, e);
    }
  }
  if (sliders.some((s) => s.name === axis.name)) errors.push(`“${axis.name}” is the horizontal variable and cannot also be a slider`);

  const known = new Set<string>([...vars.keys(), ...sliders.map((s) => s.name), axis.name]);
  const definitions: Definition[] = [];
  const own = new Set<string>([...sliders.map((s) => s.name), axis.name]);
  const externals = new Set<string>();
  for (const w of written) {
    try {
      const expr = compileExpression(w.body, known, (m) => errors.push(`Line ${w.line}: ${m}`));
      for (const n of expr.uses) if (!own.has(n) && vars.has(n)) externals.add(n);
      definitions.push({ line: w.line, name: w.name, expr });
      known.add(w.name);
      own.add(w.name);
    } catch (e) {
      fail(w.line, e);
    }
  }

  // Which definitions follow the horizontal variable: those, and names beginning y, are drawn.
  const moving = new Set([axis.name]);
  for (const d of definitions) if (d.expr.uses.some((n) => moving.has(n))) moving.add(d.name);
  const drawn = (d: Definition) => moving.has(d.name) || /^y(\d*|_\w+)$/.test(d.name);

  const [xOffset, xFactor] = scale(axis.unit);
  const external = (name: string) => (vars.has(name) ? vars.get(name) : constantValue(name));
  /** Everything a definition may name that does not come from the plot itself. */
  const base = (convert: (v: unknown) => unknown) => {
    const scope = new Map<string, unknown>();
    for (const d of definitions) {
      for (const n of d.expr.uses) if (vars.has(n) || isConstant(n)) scope.set(n, convert(external(n)));
    }
    return scope;
  };
  const put = (scope: Map<string, unknown>, d: Definition, convert: (v: unknown) => unknown) => {
    // Quantity names repeat between definitions, so each sets its own just before it runs.
    for (const [name, value, unit] of d.expr.quantities) scope.set(name, convert(engine().unit(value, unit)));
    return d.expr.run(scope);
  };
  const withUnit = (value: number, unit: string) => (unit ? engine().unit(value, unit) : value);

  // Work through once with units attached: catches mismatches and finds the unit of each result.
  let yUnit: string | null = null;
  const good: Definition[] = [];
  const curves: Definition[] = [];
  for (const d of definitions) {
    let result: unknown;
    let error: unknown = null;
    // A few places along the axis, in case the first has no real value.
    for (const at of [0.37, 0.73, 0.99, 0.01]) {
      try {
        const scope = base((v) => v);
        for (const s of sliders) scope.set(s.name, withUnit(s.start, s.unit));
        scope.set(axis.name, withUnit(axis.min + at * (axis.max - axis.min), axis.unit));
        for (const g of good) scope.set(g.name, put(scope, g, (v) => v));
        result = put(scope, d, (v) => v);
        error = null;
        if (Number.isFinite(si(result))) break;
      } catch (e) {
        error = e;
      }
    }
    if (error) {
      fail(d.line, error);
      continue;
    }
    good.push(d);
    if (!drawn(d)) continue;
    try {
      const unit = isUnit(result) ? shownUnit(result) : "";
      if (yUnit === null) yUnit = unit;
      else if (!yUnit !== !isUnit(result)) throw new Error("Curves on one plot need the same units");
      else if (yUnit && isUnit(result)) result.toNumber(yUnit);
      if (curves.length >= MAX_CURVES) throw new Error(`At most ${MAX_CURVES} curves`);
      curves.push(d);
    } catch (e) {
      fail(d.line, /Units do not match/.test(message(e)) ? "Curves on one plot need the same units" : e);
    }
  }
  if (!curves.length && !errors.length) errors.push(`Nothing to draw: write a curve such as y = ${axis.name}^2`);

  // A y range written with a unit sets the unit of the axis, so the range and the curves agree.
  if (yWritten.unit && curves.length) {
    try {
      if (!yUnit) throw new Error("units");
      engine().unit(1, yWritten.unit).toNumber(yUnit);
      yUnit = yWritten.unit;
    } catch {
      fail(yWritten.line, new Error(`The y range is in ${yWritten.unit}, which the curves are not`));
      yRange = null;
    }
  }

  const [yOffset, yFactor] = scale(yUnit ?? "");
  // Written quantities never change, so each is turned into a plain number once, not at every point.
  const fixed = new Map(good.map((d) => [d, d.expr.quantities.map(([name, value, unit]) => [name, si(engine().unit(value, unit))] as const)]));
  const sample: Plot["sample"] = (values, x0, x1, count) => {
    const scope = base(si);
    for (const s of sliders) {
      const [offset, factor] = scale(s.unit);
      scope.set(s.name, offset + (values[s.name] ?? s.start) * factor);
    }
    const out = curves.map(() => new Array<number>(count));
    for (let i = 0; i < count; i++) {
      scope.set(axis.name, xOffset + (x0 + ((x1 - x0) * i) / (count - 1)) * xFactor);
      for (const d of good) {
        let v: number;
        try {
          for (const [name, value] of fixed.get(d)!) scope.set(name, value);
          v = si(d.expr.run(scope));
        } catch {
          v = NaN;
        }
        scope.set(d.name, v);
        const c = curves.indexOf(d);
        if (c >= 0) out[c][i] = Number.isFinite(v) ? (v - yOffset) / yFactor : NaN;
      }
    }
    return out;
  };

  return {
    axis,
    yRange,
    yUnit: yUnit ?? "",
    xLabel: labels.x,
    yLabel: labels.y,
    sliders,
    curves: curves.map((c) => c.name),
    errors,
    externals: [...externals],
    sample,
  };
}

/** A vertical range showing the curves, not letting the tall ends of an asymptote flatten them. */
export function fitRange(series: number[][]): [number, number] {
  const all = series.flat().filter(Number.isFinite).sort((a, b) => a - b);
  if (!all.length) return [-1, 1];
  const at = (q: number) => all[Math.round(q * (all.length - 1))];
  let [low, high] = [all[0], all[all.length - 1]];
  const middle = at(0.95) - at(0.05);
  if (middle > 0 && high - low > middle * 8) [low, high] = [at(0.05) - middle, at(0.95) + middle];
  if (high - low < 1e-12 * Math.max(1, Math.abs(high))) [low, high] = [low - 1, high + 1];
  const pad = (high - low) * 0.06;
  return [low - pad, high + pad];
}

export const WIDTH = 640;
export const HEIGHT = 280;
export const AREA = { left: 56, top: 10, width: 570, height: 232 };
export const SAMPLES = 600;

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function ticks(low: number, high: number, parts: number): number[] {
  const step = niceStep(high - low, parts);
  const out: number[] = [];
  for (let i = Math.ceil(low / step); i * step <= high + step * 1e-6; i++) out.push(i * step);
  return out;
}

/** One curve as a path, lifting the pen where there is no value or the curve jumps across the plot. */
export function curvePath(ys: number[], r: Range): string {
  const px = (i: number) => (AREA.width * i) / (ys.length - 1);
  const py = (y: number) => Math.max(-1000, Math.min(AREA.height + 1000, (AREA.height * (r.y1 - y)) / (r.y1 - r.y0)));
  let path = "";
  let pen = false;
  for (let i = 0; i < ys.length; i++) {
    const y = ys[i];
    if (!Number.isFinite(y)) {
      pen = false;
      continue;
    }
    const before = ys[i - 1];
    if (pen && Math.sign(before) !== Math.sign(y) && Math.abs(y - before) > (r.y1 - r.y0) / 2) pen = false;
    path += `${pen ? "L" : "M"}${px(i).toFixed(2)} ${py(y).toFixed(2)}`;
    // A single point between gaps still shows.
    if (!pen && !Number.isFinite(ys[i + 1])) path += "h0.1";
    pen = true;
  }
  return path;
}

/** The picture: used on screen, in exported pages and in print. */
export function plotSvg(plot: Plot, series: number[][], r: Range): string {
  const x = (v: number) => AREA.left + (AREA.width * (v - r.x0)) / (r.x1 - r.x0);
  const y = (v: number) => AREA.top + (AREA.height * (r.y1 - v)) / (r.y1 - r.y0);
  const text = (tx: number, ty: number, anchor: string, s: string, extra = "") => `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}"${extra}>${escapeXml(s)}</text>`;
  const line = (cls: string, x1: number, y1: number, x2: number, y2: number) => `<line class="${cls}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  const bottom = AREA.top + AREA.height;
  let out = "";
  for (const v of ticks(r.x0, r.x1, 8)) {
    out += line(Math.abs(v) < (r.x1 - r.x0) * 1e-9 ? "plot-axis" : "plot-grid", x(v), AREA.top, x(v), bottom) + text(x(v), bottom + 14, "middle", short(v));
  }
  for (const v of ticks(r.y0, r.y1, 6)) {
    out += line(Math.abs(v) < (r.y1 - r.y0) * 1e-9 ? "plot-axis" : "plot-grid", AREA.left, y(v), AREA.left + AREA.width, y(v)) + text(AREA.left - 6, y(v) + 4, "end", short(v));
  }
  const xLabel = plot.xLabel || plot.axis.name + (plot.axis.unit ? ` (${plot.axis.unit})` : "");
  const yLabel = plot.yLabel || (plot.curves.length === 1 ? plot.curves[0] : "") + (plot.yUnit ? ` (${plot.yUnit})` : "");
  out += text(AREA.left + AREA.width / 2, HEIGHT - 6, "middle", xLabel, ' class="plot-label"');
  out += text(12, AREA.top + AREA.height / 2, "middle", yLabel.trim(), ` class="plot-label" transform="rotate(-90 12 ${AREA.top + AREA.height / 2})"`);
  // A nested picture clips the curves to the plotting area.
  out += `<svg x="${AREA.left}" y="${AREA.top}" width="${AREA.width}" height="${AREA.height}" overflow="hidden">`;
  series.forEach((ys, i) => (out += `<path class="plot-curve plot-c${i}" d="${curvePath(ys, r)}"/>`));
  out += `</svg><rect class="plot-frame" x="${AREA.left}" y="${AREA.top}" width="${AREA.width}" height="${AREA.height}"/>`;
  if (plot.curves.length > 1) {
    // A backing keeps the names readable where a curve runs under them.
    const width = 34 + 7 * Math.max(...plot.curves.map((c) => c.length));
    const left = AREA.left + AREA.width - width - 4;
    out += `<rect class="plot-legend" x="${left}" y="${AREA.top + 3}" width="${width}" height="${plot.curves.length * 15 + 4}" rx="4"/>`;
    plot.curves.forEach((name, i) => {
      const ly = AREA.top + 14 + i * 15;
      out += `<path class="plot-curve plot-c${i}" d="M${left + 6} ${ly - 4}h16"/>` + text(left + 28, ly, "start", name);
    });
  }
  return `<svg class="plot-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Plot of ${escapeXml(plot.curves.join(", "))}">${out}</svg>`;
}

/** Slider positions and zoom of this session, by block text, so export shows what is on screen. */
export interface PlotState {
  values: Record<string, number>;
  view: { x0: number; x1: number; y0: number; y1: number } | null;
  /** The vertical range so far: it widens to follow the curves but does not shrink under them. */
  fitted: [number, number] | null;
}
const states = new Map<string, PlotState>();
/** Every edit of a block makes a new key, so only the latest ones are kept. */
export const KEPT = 200;
export function plotState(src: string): PlotState {
  let s = states.get(src);
  if (!s) {
    if (states.size >= KEPT) states.delete(states.keys().next().value!);
    states.set(src, (s = { values: {}, view: null, fitted: null }));
  }
  return s;
}

/** The curves for the current state, with the range to draw them in. */
export function drawing(plot: Plot, state: PlotState): { series: number[][]; range: Range } {
  const x0 = state.view?.x0 ?? plot.axis.min;
  const x1 = state.view?.x1 ?? plot.axis.max;
  const series = plot.sample(state.values, x0, x1, SAMPLES);
  if (state.view) return { series, range: state.view };
  if (plot.yRange) return { series, range: { x0, x1, y0: plot.yRange[0], y1: plot.yRange[1] } };
  const [low, high] = fitRange(series);
  state.fitted = state.fitted ? [Math.min(state.fitted[0], low), Math.max(state.fitted[1], high)] : [low, high];
  return { series, range: { x0, x1, y0: state.fitted[0], y1: state.fitted[1] } };
}

export const sliderText = (s: Slider, value: number) => `${s.name} = ${short(value)}${s.unit ? " " + s.unit : ""}`;

/** A still picture of a block as it stands, for export and print. */
export function plotHtml(src: string, vars?: ReadonlyMap<string, unknown>): string {
  const plot = buildPlot(src, vars);
  const state = plotState(src);
  let picture = "";
  if (plot.curves.length) {
    const { series, range } = drawing(plot, state);
    const values = plot.sliders.map((s) => escapeXml(sliderText(s, state.values[s.name] ?? s.start))).join(" · ");
    picture = plotSvg(plot, series, range) + (values ? `<div class="plot-values">${values}</div>` : "");
  }
  return picture + (plot.errors.length ? `<div class="latex-err">${plot.errors.map(escapeXml).join("<br>")}</div>` : "");
}

/** The block's text with each slider starting where it is now. */
export function withValues(src: string, values: Record<string, number>): string {
  return src
    .split("\n")
    .map((line) => {
      const m = /^(\s*([A-Za-z]\w*)\s*=\s*slider\s*\()([^()]*(?:\([^()]*\)[^()]*)*)(\).*)$/.exec(line);
      if (!m || values[m[2]] === undefined) return line;
      const args = m[3].split(",").map((a) => a.trim());
      let unit = "";
      try {
        unit = numbers(args).unit;
      } catch {
        return line;
      }
      // The start keeps a unit only if it had one; a bare number is already in the slider's unit.
      const had = args[2] !== undefined && /[A-Za-z]/.test(args[2]) && !!number(args[2]).unit;
      args[2] = String(Number(values[m[2]].toPrecision(10))) + (had ? ` ${unit}` : "");
      return m[1] + args.join(", ") + m[4];
    })
    .join("\n");
}
