// Pipe tables as data, for the grid editor and the align command. Cells are kept as written, except
// that a literal pipe is shown without the backslash that markdown needs in front of it.

import { maskCodeAndLatex, scanLatex, type LatexSpan } from "./ext";

export type Align = "left" | "center" | "right" | null;
export interface Table {
  /** The first row is the header. */
  rows: string[][];
  align: Align[];
}
export interface FoundTable extends Table {
  from: number;
  to: number;
  source: string;
}

const ROW = /^\s{0,3}\|.*\|\s*$/;
export const isTableLine = (t: string) => /^\s*\|.*\|\s*$/.test(t);

// Inside mathematics a pipe belongs to TeX (`|x|`, or `\|x\|` for a norm): it neither ends a cell nor
// takes or loses a backslash. The editor and export take formulas out before reading the table.
const mathIn = (s: string) => scanLatex(s).filter((m) => m.closed);

const outsideMath = (s: string, change: (part: string) => string) => {
  let out = "";
  let last = 0;
  for (const m of mathIn(s)) {
    out += change(s.slice(last, m.from)) + s.slice(m.from, m.to);
    last = m.to;
  }
  return out + change(s.slice(last));
};

export function splitRow(line: string): string[] {
  const s = line.trim();
  const math = mathIn(s);
  const cuts = [...s.matchAll(/(?<!\\)\|/g)].map((m) => m.index).filter((i) => !math.some((m) => i > m.from && i < m.to));
  const edges = [-1, ...cuts, s.length];
  const cells = edges.slice(1).map((end, i) => s.slice(edges[i] + 1, end));
  if (cuts[0] === 0) cells.shift();
  if (cuts.length && cuts[cuts.length - 1] === s.length - 1) cells.pop();
  return cells.map((c) => outsideMath(c.trim(), (part) => part.replace(/\\\|/g, "|")));
}

const isDelim = (cells: string[]) => cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
const alignOf = (c: string): Align => (c.startsWith(":") ? (c.length > 1 && c.endsWith(":") ? "center" : "left") : c.endsWith(":") ? "right" : null);

export function parseTable(lines: string[]): Table | null {
  if (lines.length < 2) return null;
  const delim = splitRow(lines[1]);
  if (!isDelim(delim)) return null;
  const rows = [lines[0], ...lines.slice(2)].map(splitRow);
  const cols = Math.max(delim.length, ...rows.map((r) => r.length));
  return {
    rows: rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] ?? "")),
    align: Array.from({ length: cols }, (_, i) => alignOf(delim[i] ?? "")),
  };
}

/** The table as aligned markdown. */
export function writeTable({ rows, align }: Table): string {
  const cells = rows.map((r) => r.map((c) => outsideMath(c.trim(), (part) => part.replace(/\|/g, "\\|"))));
  const widths = align.map((_, i) => Math.max(3, ...cells.map((r) => [...r[i]].length)));
  const line = (r: string[]) => "| " + r.join(" | ") + " |";
  const pad = (r: string[]) => line(r.map((c, i) => c + " ".repeat(widths[i] - [...c].length)));
  const delim = line(align.map((a, i) => (a === "left" || a === "center" ? ":" : "-") + "-".repeat(widths[i] - 2) + (a === "right" || a === "center" ? ":" : "-")));
  return [pad(cells[0]), delim, ...cells.slice(1).map(pad)].join("\n");
}

/** Every table in the text, leaving out those inside code or mathematics. */
export function findTables(text: string, spans: LatexSpan[] = scanLatex(text)): FoundTable[] {
  if (!text.includes("|")) return [];
  const masked = maskCodeAndLatex(text, spans).split("\n");
  const lines = text.split("\n");
  const out: FoundTable[] = [];
  let from = 0;
  for (let i = 0; i < lines.length; i++) {
    if (ROW.test(masked[i]) && i + 1 < lines.length && ROW.test(masked[i + 1]) && isDelim(splitRow(masked[i + 1]))) {
      let end = i + 2;
      while (end < lines.length && ROW.test(masked[end])) end++;
      const source = lines.slice(i, end).join("\n");
      out.push({ ...parseTable(lines.slice(i, end))!, from, to: from + source.length, source });
      from += source.length + 1;
      i = end - 1;
      continue;
    }
    from += lines[i].length + 1;
  }
  return out;
}

// ---- Changes to a table. Row 0 is the header and stays first. -----------------------------------

const move = <T>(list: T[], from: number, to: number) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

export const setCell = (t: Table, r: number, c: number, value: string): Table => ({
  ...t,
  rows: t.rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row)),
});
/** A new empty row before row `at` (never before the header). */
export const insertRow = (t: Table, at: number): Table => {
  const rows = [...t.rows];
  rows.splice(Math.min(rows.length, Math.max(1, at)), 0, t.align.map(() => ""));
  return { ...t, rows };
};
export const deleteRow = (t: Table, r: number): Table => (r < 1 || r >= t.rows.length ? t : { ...t, rows: t.rows.filter((_, i) => i !== r) });
export const moveRow = (t: Table, r: number, by: number): Table => (r < 1 || r + by < 1 || r + by >= t.rows.length ? t : { ...t, rows: move(t.rows, r, r + by) });
export const insertColumn = (t: Table, at: number): Table => {
  const add = <T>(list: T[], v: T) => [...list.slice(0, at), v, ...list.slice(at)];
  return { rows: t.rows.map((r) => add(r, "")), align: add<Align>(t.align, null) };
};
export const deleteColumn = (t: Table, c: number): Table =>
  t.align.length < 2 ? t : { rows: t.rows.map((r) => r.filter((_, i) => i !== c)), align: t.align.filter((_, i) => i !== c) };
export const moveColumn = (t: Table, c: number, by: number): Table =>
  c + by < 0 || c + by >= t.align.length ? t : { rows: t.rows.map((r) => move(r, c, c + by)), align: move(t.align, c, c + by) };
export const setAlign = (t: Table, c: number, a: Align): Table => ({ ...t, align: t.align.map((v, i) => (i === c ? a : v)) });
