// Annotations on PDF pages: highlight, underline, arrow, box. They are kept beside the file (synced and
// backed up as records, encrypted for a locked note), so every view of a page shows them.

import { api } from "./api";

export type MarkKind = "highlight" | "underline" | "box" | "arrow";

export interface Mark {
  /** 1-based. */
  page: number;
  kind: MarkKind;
  /** `#rrggbb`. */
  color: string;
  /** PDF user space, `[x0, y0, x1, y1]`: one per line of marked text, or the single box. */
  rects?: [number, number, number, number][];
  from?: [number, number];
  to?: [number, number];
  /** The text under a highlight or underline. */
  text?: string;
  at: number;
}

export type Marks = [id: string, mark: Mark][];

export const MARK_COLORS = ["#ffd60a", "#34c759", "#007aff", "#ff3b30", "#af52de"];

const listeners = new Set<(name: string) => void>();
export function onMarksChanged(listener: (name: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export async function loadMarks(name: string): Promise<Marks> {
  const rows = await api.annotations(name);
  const out: Marks = [];
  for (const [id, json] of rows) {
    try {
      out.push([id, JSON.parse(json) as Mark]);
    } catch {
      /* an unreadable annotation is skipped */
    }
  }
  return out.sort(([, a], [, b]) => a.page - b.page || a.at - b.at);
}

export async function putMark(name: string, id: string, mark: Mark | null) {
  await api.annotationPut(name, id, mark && JSON.stringify(mark));
  listeners.forEach((l) => l(name));
}

/** The part of a PDF.js viewport the drawing needs. */
export interface Projection {
  scale: number;
  convertToViewportPoint: (x: number, y: number) => number[];
}

export type Shape =
  | { type: "rect"; id: string; x: number; y: number; w: number; h: number; fill: string | null; stroke: string | null; opacity: number; line: number }
  | { type: "path"; id: string; points: [number, number][]; closed: boolean; fill: string | null; stroke: string; line: number };

/** Marks of one page as simple shapes in page pixels, for drawing on screen (SVG) or into a picture (canvas). */
export function shapesFor(marks: Marks, page: number, view: Projection): Shape[] {
  const point = ([x, y]: [number, number]) => view.convertToViewportPoint(x, y) as [number, number];
  const line = 2 * view.scale;
  const out: Shape[] = [];
  for (const [id, m] of marks) {
    if (m.page !== page) continue;
    if (m.kind === "arrow" && m.from && m.to) {
      const a = point(m.from);
      const b = point(m.to);
      const angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const head = Math.max(8, 5 * line);
      const wing = (turn: number): [number, number] => [b[0] - head * Math.cos(angle + turn), b[1] - head * Math.sin(angle + turn)];
      const neck: [number, number] = [b[0] - head * 0.8 * Math.cos(angle), b[1] - head * 0.8 * Math.sin(angle)];
      out.push({ type: "path", id, points: [a, neck], closed: false, fill: null, stroke: m.color, line });
      out.push({ type: "path", id, points: [b, wing(0.45), wing(-0.45)], closed: true, fill: m.color, stroke: m.color, line: 1 });
      continue;
    }
    for (const [x0, y0, x1, y1] of m.rects ?? []) {
      const a = point([x0, y0]);
      const b = point([x1, y1]);
      const [x, y, w, h] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
      if (m.kind === "highlight") out.push({ type: "rect", id, x, y, w, h, fill: m.color, stroke: null, opacity: 0.4, line: 0 });
      else if (m.kind === "underline") out.push({ type: "path", id, points: [[x, y + h], [x + w, y + h]], closed: false, fill: null, stroke: m.color, line: Math.max(1, line * 0.75) });
      else out.push({ type: "rect", id, x, y, w, h, fill: null, stroke: m.color, opacity: 1, line });
    }
  }
  return out;
}

/** The mark under a point of the page (last drawn wins), for clicking on annotations. */
export function hitTest(shapes: Shape[], x: number, y: number, slack = 5): string | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.type === "rect") {
      const inside = x >= s.x - slack && x <= s.x + s.w + slack && y >= s.y - slack && y <= s.y + s.h + slack;
      // A box is grabbed by its edge, a highlight anywhere on it.
      const deep = !s.fill && x > s.x + slack && x < s.x + s.w - slack && y > s.y + slack && y < s.y + s.h - slack;
      if (inside && !deep) return s.id;
      continue;
    }
    for (let j = 1; j < s.points.length; j++) {
      const [[ax, ay], [bx, by]] = [s.points[j - 1], s.points[j]];
      const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      if (Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)) <= slack) return s.id;
    }
  }
  return null;
}

/** Joins the little rectangles a text selection reports into one per line. `[left, top, right, bottom]`. */
export function mergeLines(rects: [number, number, number, number][]): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const r of [...rects].filter((r) => r[2] - r[0] > 0.5 && r[3] - r[1] > 0.5).sort((a, b) => a[1] - b[1] || a[0] - b[0])) {
    const middle = (r[1] + r[3]) / 2;
    // Same line, and close enough that it is not the other column of a two-column page.
    const line = out.find((o) => middle > o[1] && middle < o[3] && r[0] <= o[2] + (o[3] - o[1]) * 2 && r[2] >= o[0] - (o[3] - o[1]) * 2);
    if (!line) {
      out.push([...r]);
      continue;
    }
    line[0] = Math.min(line[0], r[0]);
    line[1] = Math.min(line[1], r[1]);
    line[2] = Math.max(line[2], r[2]);
    line[3] = Math.max(line[3], r[3]);
  }
  return out;
}

const SVG = "http://www.w3.org/2000/svg";

/** Replaces the contents of an overlay with the page's marks. */
export function drawSvg(svg: SVGSVGElement, shapes: Shape[], selected?: string | null) {
  svg.replaceChildren(
    ...shapes.map((s) => {
      const el = document.createElementNS(SVG, s.type === "rect" ? "rect" : s.closed ? "polygon" : "polyline");
      const set = (name: string, value: string | number) => el.setAttribute(name, String(value));
      if (s.type === "rect") {
        set("x", s.x);
        set("y", s.y);
        set("width", s.w);
        set("height", s.h);
        if (s.fill) set("fill-opacity", s.opacity);
      } else set("points", s.points.map((p) => p.join(",")).join(" "));
      set("fill", s.fill ?? "none");
      set("stroke", s.stroke ?? "none");
      set("stroke-width", s.line);
      el.dataset.mark = s.id;
      if (s.id === selected) el.classList.add("selected");
      return el;
    }),
  );
}

/** Paints marks onto a page already drawn on `canvas`, which is `ratio` device pixels per page pixel. */
export function drawCanvas(canvas: HTMLCanvasElement, shapes: Shape[], ratio: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  for (const s of shapes) {
    ctx.beginPath();
    if (s.type === "rect") ctx.rect(s.x, s.y, s.w, s.h);
    else {
      s.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (s.closed) ctx.closePath();
    }
    if (s.fill) {
      // Multiply keeps text under a highlight dark.
      ctx.globalCompositeOperation = s.type === "rect" ? "multiply" : "source-over";
      ctx.globalAlpha = s.type === "rect" ? s.opacity : 1;
      ctx.fillStyle = s.fill;
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    if (s.stroke) {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.line;
      ctx.stroke();
    }
  }
  ctx.restore();
}
