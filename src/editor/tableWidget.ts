// Tables show as a grid while the cursor is elsewhere. Clicking a cell edits it in place; every
// change is written straight back to the note as ordinary markdown, so saving and undo work as for
// any other typing. "Edit as Text" in a cell's menu puts the cursor in the source.

import { redo, undo } from "@codemirror/commands";
import { StateField, type EditorState, type Extension, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { showMenuAt, type MenuItem } from "../components/ContextMenu";
import { fillInline, inlineReady, loadInline } from "../lib/inline";
import {
  deleteColumn, deleteRow, findTables, insertColumn, insertRow, moveColumn, moveRow, setAlign, setCell, writeTable,
  type Align, type FoundTable, type Table,
} from "../lib/tables";
import { latexSpans } from "./latexWidgets";

const cache = new WeakMap<Text, FoundTable[]>();
function tables(doc: Text): FoundTable[] {
  let t = cache.get(doc);
  if (!t) cache.set(doc, (t = findTables(doc.toString(), latexSpans(doc))));
  return t;
}

/** What a grid element currently shows. */
const shown = new WeakMap<HTMLElement, Table>();

const gridFrom = (view: EditorView, grid: HTMLElement) => view.posAtDOM(grid);
const tableOf = (view: EditorView, grid: HTMLElement) => tables(view.state.doc).find((t) => t.from === gridFrom(view, grid));
const cellAt = (grid: HTMLElement, r: number, c: number) => grid.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);

/** Rewrites the table the grid stands for; true if the note changed. */
function apply(view: EditorView, grid: HTMLElement, change: (t: Table) => Table, userEvent = "input.table"): boolean {
  const table = tableOf(view, grid);
  if (!table) return false;
  const next = change(table);
  if (next === table) return false;
  const insert = writeTable(next);
  if (insert === table.source) return false;
  view.dispatch({ changes: { from: table.from, to: table.to, insert }, userEvent });
  return true;
}

/** Opens a cell of the table that starts at `from` for typing. */
export function openCell(view: EditorView, from: number, r: number, c: number) {
  for (const grid of view.contentDOM.querySelectorAll<HTMLElement>(".cm-grid")) {
    if (gridFrom(view, grid) === from) {
      const cell = cellAt(grid, r, c);
      if (cell) edit(view, grid, cell);
      return;
    }
  }
}

function paint(cell: HTMLElement, text: string) {
  if (cell.dataset.text === text && cell.dataset.rich === String(inlineReady())) return;
  cell.dataset.text = text;
  cell.dataset.rich = String(inlineReady());
  fillInline(cell, text);
}

/** Moves the cursor just past the table and back to the text. */
function leave(view: EditorView, grid: HTMLElement) {
  const table = tableOf(view, grid);
  if (!table) return view.focus();
  const { doc } = view.state;
  // A line directly under a table counts as one of its rows, so leave an empty one between.
  if (!doc.sliceString(table.to).trim()) {
    view.dispatch({ changes: { from: table.to, to: doc.length, insert: "\n\n" }, selection: { anchor: table.to + 2 }, scrollIntoView: true });
  } else {
    let n = doc.lineAt(table.to).number + 1;
    if (!doc.line(n).text.trim() && n < doc.lines) n++;
    view.dispatch({ selection: { anchor: doc.line(n).from }, scrollIntoView: true });
  }
  view.focus();
}

function edit(view: EditorView, grid: HTMLElement, cell: HTMLElement) {
  if (cell.querySelector("input")) return cell.querySelector("input")!.focus();
  const r = Number(cell.dataset.r);
  const c = Number(cell.dataset.c);
  const table = tableOf(view, grid);
  if (!table) return;
  const input = document.createElement("input");
  input.className = "cm-grid-input";
  input.value = table.rows[r][c];
  input.size = Math.max(4, input.value.length + 1);
  input.spellcheck = false;
  input.setAttribute("aria-label", `Row ${r + 1}, column ${c + 1}`);
  delete cell.dataset.text;
  cell.replaceChildren(input);
  input.focus();
  input.select();

  const commit = () => {
    input.size = Math.max(4, input.value.length + 1);
    apply(view, grid, (t) => setCell(t, r, c, input.value), "input.type.table");
  };
  input.addEventListener("input", (e) => {
    if (!(e as InputEvent).isComposing) commit();
  });
  input.addEventListener("compositionend", commit);
  input.addEventListener("blur", () => {
    const now = shown.get(grid)?.rows[r]?.[c];
    if (input.parentElement === cell && cell.isConnected && now !== undefined) paint(cell, now);
    view.requestMeasure();
  });
  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const key = e.key.toLowerCase();
    // Undo belongs to the note, so that it stays one history.
    if (e.metaKey && (key === "z" || key === "y")) {
      e.preventDefault();
      e.stopPropagation();
      (e.shiftKey || key === "y" ? redo : undo)(view);
      const value = tableOf(view, grid)?.rows[r]?.[c];
      if (value !== undefined && input.isConnected) input.value = value;
      return;
    }
    // The note's formatting shortcuts would act on text outside the table, so they do nothing here.
    if (e.metaKey && (/^[bietuk1-6]$/.test(key) || (e.shiftKey && /^[xhm]$/.test(key)))) return e.preventDefault();
    const t = tableOf(view, grid);
    if (!t) return;
    const cols = t.align.length;
    const go = (row: number, col: number) => {
      e.preventDefault();
      input.blur();
      const from = t.from;
      if (row >= (tableOf(view, grid)?.rows.length ?? 0)) apply(view, grid, (x) => insertRow(x, x.rows.length));
      openCell(view, from, Math.max(0, row), col);
    };
    if (e.key === "Tab") {
      const next = r * cols + c + (e.shiftKey ? -1 : 1);
      if (next < 0) return e.preventDefault();
      go(Math.floor(next / cols), next % cols);
    } else if (e.key === "Enter") go(e.shiftKey ? r - 1 : r + 1, c);
    else if (e.key === "ArrowUp" && r > 0) go(r - 1, c);
    else if (e.key === "ArrowDown" && r + 1 < t.rows.length) go(r + 1, c);
    else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      input.blur();
      leave(view, grid);
    }
  });
}

function menu(view: EditorView, grid: HTMLElement, r: number, c: number): MenuItem[] {
  const table = tableOf(view, grid)!;
  const from = table.from;
  const run = (change: (t: Table) => Table, row = r, col = c) => () => {
    (document.activeElement as HTMLElement | null)?.blur();
    if (apply(view, grid, change)) openCell(view, from, row, col);
  };
  const align = (label: string, a: Align): MenuItem => ({ label, checked: table.align[c] === a, onClick: run((t) => setAlign(t, c, a)) });
  const rows = table.rows.length;
  const cols = table.align.length;
  return [
    { label: "Insert Row Above", disabled: r === 0, onClick: run((t) => insertRow(t, r)) },
    { label: "Insert Row Below", onClick: run((t) => insertRow(t, r + 1), r + 1) },
    { label: "Move Row Up", disabled: r < 2, onClick: run((t) => moveRow(t, r, -1), r - 1) },
    { label: "Move Row Down", disabled: r === 0 || r + 1 >= rows, onClick: run((t) => moveRow(t, r, 1), r + 1) },
    { label: "Delete Row", disabled: r === 0, danger: true, onClick: run((t) => deleteRow(t, r), Math.min(r, rows - 2)) },
    { sep: true },
    { label: "Insert Column Left", onClick: run((t) => insertColumn(t, c)) },
    { label: "Insert Column Right", onClick: run((t) => insertColumn(t, c + 1), r, c + 1) },
    { label: "Move Column Left", disabled: c === 0, onClick: run((t) => moveColumn(t, c, -1), r, c - 1) },
    { label: "Move Column Right", disabled: c + 1 >= cols, onClick: run((t) => moveColumn(t, c, 1), r, c + 1) },
    { label: "Delete Column", disabled: cols < 2, danger: true, onClick: run((t) => deleteColumn(t, c), r, Math.min(c, cols - 2)) },
    { sep: true },
    align("Align Left", "left"),
    align("Align Centre", "center"),
    align("Align Right", "right"),
    align("No Alignment", null),
    { sep: true },
    {
      label: "Edit as Text",
      onClick: () => {
        (document.activeElement as HTMLElement | null)?.blur();
        view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
        view.focus();
      },
    },
  ];
}

/** Builds or updates the cells, leaving a cell that is being typed in alone. */
function sync(grid: HTMLElement, table: Table) {
  shown.set(grid, table);
  const el = grid.querySelector("table")!;
  const size = `${table.rows.length}x${table.align.length}`;
  if (el.dataset.size !== size) {
    el.dataset.size = size;
    el.replaceChildren(
      ...table.rows.map((row, r) => {
        const tr = document.createElement("tr");
        tr.append(
          ...row.map((_, c) => {
            const cell = document.createElement(r === 0 ? "th" : "td");
            cell.dataset.r = String(r);
            cell.dataset.c = String(c);
            return cell;
          }),
        );
        return tr;
      }),
    );
  }
  table.rows.forEach((row, r) =>
    row.forEach((text, c) => {
      const cell = cellAt(grid, r, c)!;
      cell.style.textAlign = table.align[c] ?? "";
      if (!cell.querySelector("input")) paint(cell, text);
    }),
  );
}

function addButton(label: string, cls: string, click: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "cm-grid-add " + cls;
  b.textContent = "+";
  b.title = label;
  b.setAttribute("aria-label", label);
  b.addEventListener("mousedown", (e) => {
    e.preventDefault();
    click();
  });
  return b;
}

class GridWidget extends WidgetType {
  constructor(readonly table: FoundTable) {
    super();
  }
  get estimatedHeight() {
    return this.table.rows.length * 34 + 16;
  }
  toDOM(view: EditorView) {
    const grid = document.createElement("div");
    grid.className = "cm-grid";
    const box = document.createElement("div");
    box.className = "cm-grid-box";
    const el = document.createElement("table");
    const add = (change: (t: Table) => Table, where: (t: Table) => [number, number]) => () => {
      const from = gridFrom(view, grid);
      (document.activeElement as HTMLElement | null)?.blur();
      if (!apply(view, grid, change)) return;
      const t = tableOf(view, grid);
      if (t) openCell(view, from, ...where(t));
    };
    box.append(
      el,
      addButton("Add column", "cm-grid-add-col", add((t) => insertColumn(t, t.align.length), (t) => [0, t.align.length - 1])),
      addButton("Add row", "cm-grid-add-row", add((t) => insertRow(t, t.rows.length), (t) => [t.rows.length - 1, 0])),
    );
    grid.append(box);
    const cellOf = (e: Event) => (e.target as HTMLElement).closest<HTMLElement>("th, td");
    el.addEventListener("mousedown", (e) => {
      const cell = cellOf(e);
      if (!cell || e.button !== 0 || (e.target as HTMLElement).tagName === "INPUT") return;
      e.preventDefault();
      edit(view, grid, cell);
    });
    el.addEventListener("contextmenu", (e) => {
      const cell = cellOf(e);
      if (cell && tableOf(view, grid)) showMenuAt(e, menu(view, grid, Number(cell.dataset.r), Number(cell.dataset.c)));
    });
    sync(grid, this.table);
    if (!inlineReady()) {
      void loadInline().then(() => {
        const now = shown.get(grid);
        if (now) sync(grid, now);
        view.requestMeasure();
      });
    }
    return grid;
  }
  updateDOM(dom: HTMLElement) {
    if (!dom.classList.contains("cm-grid")) return false;
    sync(dom, this.table);
    return true;
  }
  eq(o: GridWidget) {
    return o.table.source === this.table.source;
  }
  ignoreEvent() {
    return true;
  }
}

function build(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  for (const t of tables(state.doc)) {
    if (state.selection.ranges.some((r) => r.to >= t.from && r.from <= t.to)) continue;
    out.push(Decoration.replace({ widget: new GridWidget(t), block: true }).range(t.from, t.to));
  }
  return Decoration.set(out);
}

const field = StateField.define<DecorationSet>({
  create: build,
  update: (value, tr) => (tr.docChanged || tr.selection ? build(tr.state) : value),
});

export const tableWidgets: Extension = [field, EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))];
