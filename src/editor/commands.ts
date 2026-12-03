import type { ChangeSpec, EditorState } from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";
import { COLOR_LETTERS, scanFormats, type FormatMark } from "../lib/ext";
import { isTableLine, parseTable, writeTable } from "../lib/tables";
import { foldAllHeadings, unfoldAll } from "./folding";
import { insertFootnote } from "./footnotes";
import { latexSpans, spanAt } from "./latexWidgets";
import { openCell } from "./tableWidget";

type Cmd = (view: EditorView) => boolean;

function wrap(marker: string): Cmd {
  return (view) => {
    const { state } = view;
    view.dispatch(
      state.changeByRange((range) => {
        const m = marker.length;
        const before = state.sliceDoc(Math.max(0, range.from - m), range.from);
        const after = state.sliceDoc(range.to, range.to + m);
        if (range.empty) {
          return { changes: { from: range.from, insert: marker + marker }, range: EditorSelection.cursor(range.from + m) };
        }
        if (before === marker && after === marker) {
          return {
            changes: [
              { from: range.from - m, to: range.from },
              { from: range.to, to: range.to + m },
            ],
            range: EditorSelection.range(range.from - m, range.to - m),
          };
        }
        return {
          changes: [
            { from: range.from, insert: marker },
            { from: range.to, insert: marker },
          ],
          range: EditorSelection.range(range.from + m, range.to + m),
        };
      }),
      { userEvent: "input.format", scrollIntoView: true },
    );
    return true;
  };
}

function heading(level: number): Cmd {
  return (view) => {
    const changes: ChangeSpec[] = [];
    const seen = new Set<number>();
    for (const r of view.state.selection.ranges) {
      for (let n = view.state.doc.lineAt(r.from).number; n <= view.state.doc.lineAt(r.to).number; n++) {
        if (seen.has(n)) continue;
        seen.add(n);
        const line = view.state.doc.line(n);
        const m = /^(#{1,6})\s+/.exec(line.text);
        const same = m && m[1].length === level;
        const replacement = same ? "" : "#".repeat(level) + " ";
        changes.push({ from: line.from, to: line.from + (m ? m[0].length : 0), insert: replacement });
      }
    }
    const cs = view.state.changes(changes);
    view.dispatch({ changes: cs, selection: view.state.selection.map(cs, 1), userEvent: "input.format" });
    return true;
  };
}

/** plain/bullet line -> "- [ ] " item -> plain line */
const toggleTodo: Cmd = (view) => {
  const changes: ChangeSpec[] = [];
  const seen = new Set<number>();
  for (const r of view.state.selection.ranges) {
    for (let n = view.state.doc.lineAt(r.from).number; n <= view.state.doc.lineAt(r.to).number; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = view.state.doc.line(n);
      const task = /^(\s*)[-*+] \[[ xX]\] /.exec(line.text);
      if (task) {
        changes.push({ from: line.from + task[1].length, to: line.from + task[0].length });
        continue;
      }
      const bullet = /^(\s*)[-*+] /.exec(line.text);
      if (bullet) changes.push({ from: line.from + bullet[0].length, insert: "[ ] " });
      else changes.push({ from: line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0), insert: "- [ ] " });
    }
  }
  // Map with assoc 1 so a caret at the line start ends up after the inserted marker.
  const cs = view.state.changes(changes);
  view.dispatch({ changes: cs, selection: view.state.selection.map(cs, 1), userEvent: "input.format" });
  return true;
};

const insertLink: Cmd = (view) => {
  view.dispatch(
    view.state.changeByRange((range) => {
      const text = view.state.sliceDoc(range.from, range.to);
      const insert = `[${text}](url)`;
      const urlFrom = range.from + text.length + 3;
      return { changes: { from: range.from, to: range.to, insert }, range: EditorSelection.range(urlFrom, urlFrom + 3) };
    }),
    { userEvent: "input.format", scrollIntoView: true },
  );
  return true;
};

// ---- tables -------------------------------------------------------------

/** Aligns the pipe table around the cursor. */
export function formatTable(state: EditorState): ChangeSpec | null {
  const doc = state.doc;
  const cur = doc.lineAt(state.selection.main.head).number;
  if (!isTableLine(doc.line(cur).text)) return null;
  let a = cur;
  let b = cur;
  while (a > 1 && isTableLine(doc.line(a - 1).text)) a--;
  while (b < doc.lines && isTableLine(doc.line(b + 1).text)) b++;
  const lines: string[] = [];
  for (let n = a; n <= b; n++) lines.push(doc.line(n).text);
  const table = parseTable(lines);
  return table ? { from: doc.line(a).from, to: doc.line(b).to, insert: writeTable(table) } : null;
}

const alignTable: Cmd = (view) => {
  const change = formatTable(view.state);
  if (!change) return false;
  view.dispatch({ changes: change, userEvent: "input.format" });
  return true;
};

/** Inserts an empty table and opens its first cell. */
const insertTable: Cmd = (view) => {
  const table = writeTable({ rows: [["Column", "Column"], ["", ""]], align: [null, null] });
  const line = view.state.doc.lineAt(view.state.selection.main.from);
  const lead = line.text.trim() ? "\n\n" : line.number > 1 && view.state.doc.line(line.number - 1).text.trim() ? "\n" : "";
  const at = line.text.trim() ? line.to : line.from;
  const below = line.number < view.state.doc.lines ? view.state.doc.line(line.number + 1).text : "";
  const insert = lead + table + (below.trim() ? "\n\n" : "\n");
  view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: "input.format", scrollIntoView: true });
  openCell(view, at + lead.length, 0, 0);
  return true;
};

const CALC_SAMPLE = "u = 3 m/s\na = 9.8 m/s^2\nt = 2 s\nv = u + a*t =";

const PLOT_SAMPLE = "A = slider(0, 5, 2)\nw = slider(0.5, 10, 2)\ny = A * sin(w * x)\nx: -10 .. 10";

/** Inserts a calculator or plot block with an example selected, ready to type over. */
const insertFence = (language: string, sample: string): Cmd => (view) => {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.from);
  const blank = !line.text.trim();
  const from = blank ? line.from : line.to;
  const head = (blank ? "" : "\n\n") + "```" + language + "\n";
  view.dispatch({
    changes: { from, to: line.to, insert: head + sample + "\n```\n" },
    selection: { anchor: from + head.length, head: from + head.length + sample.length },
    userEvent: "input.format",
    scrollIntoView: true,
  });
  return true;
};

/** Makes the selected lines the body of a callout, or inserts an empty one. */
const insertCallout: Cmd = (view) => {
  const { state } = view;
  const sel = state.selection.main;
  const a = state.doc.lineAt(sel.from);
  const b = state.doc.lineAt(sel.to);
  const text = state.sliceDoc(a.from, b.to);
  const body = text.trim() ? text.split("\n").map((l) => "> " + l).join("\n") : "> ";
  const head = "> [!note] ";
  const lead = a.number > 1 && state.doc.line(a.number - 1).text.trim() ? "\n" : "";
  view.dispatch({
    changes: { from: a.from, to: b.to, insert: lead + head + "\n" + body },
    selection: { anchor: a.from + lead.length + head.length },
    userEvent: "input.format",
    scrollIntoView: true,
  });
  return true;
};

/** Enter on an empty "> " line leaves the quote, like Enter on an empty list item leaves the list. */
export const exitEmptyQuote: Cmd = (view) => {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (sel.head !== line.to || !/^\s*>[\s>]*$/.test(line.text)) return false;
  view.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, userEvent: "input" });
  return true;
};

// ---- colour and text marks (<:text:><y> and friends) --------------------------------------

const colorTag = (letter: string, shade: string) => (shade === "2" ? `<${letter}>` : `<${letter}${shade}>`);

/** Wraps the selection in a format mark; applying it again unwraps, or recolours when a colour is given. */
function fmtWrap(mark: FormatMark, letter?: string): Cmd {
  return (view) => {
    const { state } = view;
    const spans = scanFormats(state.doc.toString()).filter((s) => s.mark === mark);
    view.dispatch(
      state.changeByRange((range) => {
        const hit = spans.find((s) => range.from >= s.open[1] && range.to <= s.close[0]);
        if (hit) {
          if (letter && hit.color && hit.color[0] !== letter) {
            // Same mark, different colour: swap the tag and keep the shade.
            const tag = colorTag(letter, hit.color[1]);
            return { changes: { from: hit.close[0] + 2, to: hit.close[1], insert: tag }, range };
          }
          return {
            changes: [
              { from: hit.open[0], to: hit.open[1] },
              { from: hit.close[0], to: hit.close[1] },
            ],
            range: EditorSelection.range(range.from - 2, range.to - 2),
          };
        }
        const tag = letter ? colorTag(letter, "2") : "";
        const open = "<" + mark;
        const close = mark + ">" + tag;
        if (range.empty) {
          return { changes: { from: range.from, insert: open + close }, range: EditorSelection.cursor(range.from + 2) };
        }
        return {
          changes: [
            { from: range.from, insert: open },
            { from: range.to, insert: close },
          ],
          range: EditorSelection.range(range.from + 2, range.to + 2),
        };
      }),
      { userEvent: "input.format", scrollIntoView: true },
    );
    return true;
  };
}

/** Lighter (-1) or darker (+1) shade of the colour mark under the cursor. */
function fmtShade(delta: number): Cmd {
  return (view) => {
    const { state } = view;
    const pos = state.selection.main;
    const hit = scanFormats(state.doc.toString()).find((s) => s.color && pos.from >= s.open[1] && pos.to <= s.close[0]);
    if (!hit) return false;
    const shade = Math.min(3, Math.max(1, Number(hit.color[1]) + delta));
    view.dispatch({
      changes: { from: hit.close[0] + 2, to: hit.close[1], insert: colorTag(hit.color[0], String(shade)) },
      userEvent: "input.format",
    });
    return true;
  };
}

// ---- LaTeX ---------------------------------------------------------------------------------

/** Wraps the selection in a ||| block, or inserts a template block with its body selected. */
function latexBlock(info: string, body: string, wrapSelection = true): Cmd {
  return (view) => {
    const { state } = view;
    const sel = state.selection.main;
    const selected = state.sliceDoc(sel.from, sel.to);
    const head = "|||" + info + "\n";
    if (wrapSelection && selected.trim()) {
      const insert = head + selected.replace(/\s+$/, "") + "\n|||";
      view.dispatch({ changes: { from: sel.from, to: sel.to, insert }, selection: { anchor: sel.from + insert.length }, userEvent: "input.format", scrollIntoView: true });
      return true;
    }
    const line = state.doc.lineAt(sel.from);
    const blank = !line.text.trim();
    const from = blank ? line.from : line.to;
    const lead = blank ? "" : "\n\n";
    const start = from + lead.length + head.length;
    view.dispatch({
      changes: { from, to: line.to, insert: lead + head + body + "\n|||\n" },
      selection: { anchor: start, head: start + body.length },
      userEvent: "input.format",
      scrollIntoView: true,
    });
    return true;
  };
}

/** Inserts a template as a new block at the cursor, with its body selected for editing. */
export const insertTemplateBlock = (view: EditorView, info: string, body: string) => latexBlock(info, body, false)(view);

/** The `|||` block the cursor is in, as text another note could reuse; null elsewhere. */
export function blockAtCursor(view: EditorView): { info: string; body: string } | null {
  const s = spanAt(latexSpans(view.state.doc), view.state.selection.main.head);
  return s && s.kind === "block" && s.closed ? { info: s.info, body: s.src.trim() } : null;
}

const TEMPLATES = {
  mathBlock: ["", "\\int_0^1 x^2\\,dx = \\frac{1}{3}"],
  tikz: ["tikz", "\\begin{tikzpicture}\n  \\draw[->] (0,0) -- (3,0) node[right] {$x$};\n  \\draw[->] (0,0) -- (0,2) node[above] {$y$};\n  \\draw[thick,blue] (0,0) .. controls (1,2) and (2,2) .. (3,0.5);\n\\end{tikzpicture}"],
  plot: ["tikz", "\\begin{tikzpicture}\n  \\begin{axis}[xlabel=$x$, ylabel=$y$, grid=major, width=8cm, height=5cm]\n    \\addplot[red, thick, domain=-3:3, samples=80] {x^2 - 2};\n  \\end{axis}\n\\end{tikzpicture}"],
  commutative: ["tikz", "\\begin{tikzcd}\n  A \\arrow[r, \"f\"] \\arrow[d, \"g\"'] & B \\arrow[d, \"h\"] \\\\\n  C \\arrow[r, \"k\"'] & D\n\\end{tikzcd}"],
  circuit: ["tikz", "\\begin{circuitikz}\n  \\draw (0,0) to[V=$V$] (0,3) to[R=$R$] (3,3) to[C=$C$] (3,0) -- (0,0);\n\\end{circuitikz}"],
  chemistry: ["tikz", "\\chemfig{*6(=-=-=-)}"],
} as const;

/** Every formatting action by id; shared by the key bindings and the native menu. */
export const formatCommands: Record<string, Cmd> = {
  ...Object.fromEntries(
    [...COLOR_LETTERS].flatMap((c) => [
      [`hl-${c}`, fmtWrap(":", c)],
      [`fg-${c}`, fmtWrap(";", c)],
    ]),
  ),
  highlight: fmtWrap(":"),
  underline: fmtWrap("+"),
  superscript: fmtWrap("^"),
  subscript: fmtWrap(","),
  spoiler: fmtWrap("?"),
  keycap: fmtWrap("="),
  smallcaps: fmtWrap("!"),
  lighter: fmtShade(-1),
  darker: fmtShade(1),
  mathInline: wrap("$"),
  mathBlock: latexBlock(...TEMPLATES.mathBlock),
  tikz: latexBlock(...TEMPLATES.tikz),
  plot: latexBlock(...TEMPLATES.plot),
  commutative: latexBlock(...TEMPLATES.commutative),
  circuit: latexBlock(...TEMPLATES.circuit),
  chemistry: latexBlock(...TEMPLATES.chemistry),
  bold: wrap("**"),
  italic: wrap("_"),
  strike: wrap("~~"),
  code: wrap("`"),
  link: insertLink,
  todo: toggleTodo,
  alignTable,
  insertTable,
  callout: insertCallout,
  calc: insertFence("calc", CALC_SAMPLE),
  sliderPlot: insertFence("plot", PLOT_SAMPLE),
  footnote: insertFootnote,
  foldAll: foldAllHeadings,
  unfoldAll,
  h1: heading(1),
  h2: heading(2),
  h3: heading(3),
  h4: heading(4),
  h5: heading(5),
  h6: heading(6),
};
export type FormatId = string;

export const formattingKeymap: KeyBinding[] = [
  { key: "Mod-b", run: formatCommands.bold },
  { key: "Mod-i", run: formatCommands.italic },
  { key: "Mod-Shift-x", run: formatCommands.strike },
  { key: "Mod-e", run: formatCommands.code },
  { key: "Mod-k", run: formatCommands.link },
  { key: "Mod-t", run: formatCommands.todo },
  { key: "Mod-Alt-t", run: formatCommands.alignTable },
  { key: "Mod-Shift-h", run: formatCommands.highlight },
  { key: "Mod-u", run: formatCommands.underline },
  { key: "Mod-Shift-m", run: formatCommands.mathInline },
  { key: "Mod-Alt-m", run: formatCommands.mathBlock },
  ...([1, 2, 3, 4, 5, 6] as const).map((n) => ({ key: `Mod-${n}`, run: formatCommands[`h${n}` as FormatId] })),
];
