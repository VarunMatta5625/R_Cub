import type { ChangeSpec, EditorState } from "@codemirror/state";
import { EditorSelection } from "@codemirror/state";
import type { EditorView, KeyBinding } from "@codemirror/view";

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

const splitRow = (line: string): string[] => {
  const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split(/(?<!\\)\|/);
  return cells.map((c) => c.trim());
};
const isTableLine = (t: string) => /^\s*\|.*\|\s*$/.test(t);

/** Aligns the pipe table around the cursor. */
export function formatTable(state: EditorState): ChangeSpec | null {
  const doc = state.doc;
  const cur = doc.lineAt(state.selection.main.head).number;
  if (!isTableLine(doc.line(cur).text)) return null;
  let a = cur;
  let b = cur;
  while (a > 1 && isTableLine(doc.line(a - 1).text)) a--;
  while (b < doc.lines && isTableLine(doc.line(b + 1).text)) b++;
  const rows: string[][] = [];
  for (let n = a; n <= b; n++) rows.push(splitRow(doc.line(n).text));
  const cols = Math.max(...rows.map((r) => r.length));
  const isDelim = (r: string[]) => r.length > 0 && r.every((c) => /^:?-{1,}:?$/.test(c));
  const widths = Array.from({ length: cols }, (_, i) =>
    Math.max(3, ...rows.filter((r) => !isDelim(r)).map((r) => [...(r[i] ?? "")].length)),
  );
  const lines = rows.map((r, idx) => {
    const cells = Array.from({ length: cols }, (_, i) => {
      const c = r[i] ?? "";
      if (idx === 1 && isDelim(rows[1])) {
        const left = c.startsWith(":");
        const right = c.endsWith(":") && c.length > 1;
        return (left ? ":" : "-") + "-".repeat(widths[i] - 2) + (right ? ":" : "-");
      }
      return c + " ".repeat(widths[i] - [...c].length);
    });
    return "| " + cells.join(" | ") + " |";
  });
  return { from: doc.line(a).from, to: doc.line(b).to, insert: lines.join("\n") };
}

const alignTable: Cmd = (view) => {
  const change = formatTable(view.state);
  if (!change) return false;
  view.dispatch({ changes: change, userEvent: "input.format" });
  return true;
};

const insertTable: Cmd = (view) => {
  const table = "| Column | Column |\n| ------ | ------ |\n|        |        |\n";
  const { from } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const at = line.text.trim() ? line.to : line.from;
  const insert = (line.text.trim() ? "\n\n" : "") + table;
  view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + insert.length - 1 - 7 }, userEvent: "input.format", scrollIntoView: true });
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

/** Every formatting action by id; shared by the key bindings and the native menu. */
export const formatCommands = {
  bold: wrap("**"),
  italic: wrap("_"),
  strike: wrap("~~"),
  code: wrap("`"),
  link: insertLink,
  todo: toggleTodo,
  alignTable,
  insertTable,
  h1: heading(1),
  h2: heading(2),
  h3: heading(3),
  h4: heading(4),
  h5: heading(5),
  h6: heading(6),
} satisfies Record<string, Cmd>;
export type FormatId = keyof typeof formatCommands;

export const formattingKeymap: KeyBinding[] = [
  { key: "Mod-b", run: formatCommands.bold },
  { key: "Mod-i", run: formatCommands.italic },
  { key: "Mod-Shift-x", run: formatCommands.strike },
  { key: "Mod-e", run: formatCommands.code },
  { key: "Mod-k", run: formatCommands.link },
  { key: "Mod-t", run: formatCommands.todo },
  { key: "Mod-Alt-t", run: formatCommands.alignTable },
  ...([1, 2, 3, 4, 5, 6] as const).map((n) => ({ key: `Mod-${n}`, run: formatCommands[`h${n}` as FormatId] })),
];
