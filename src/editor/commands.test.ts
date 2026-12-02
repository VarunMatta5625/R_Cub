import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { formatCommands } from "./commands";

/** Just enough of an EditorView for the formatting commands: state in, state out. */
function run(id: string, doc: string, from: number, to = from) {
  let state = EditorState.create({ doc, selection: EditorSelection.single(from, to) });
  const view = {
    get state() {
      return state;
    },
    dispatch(spec: TransactionSpec) {
      state = state.update(spec).state;
    },
  } as unknown as EditorView;
  const ok = formatCommands[id](view);
  return { ok, doc: state.doc.toString(), sel: [state.selection.main.from, state.selection.main.to] };
}

describe("format commands", () => {
  it("wraps a selection in a highlight and unwraps it again", () => {
    const a = run("highlight", "say hello now", 4, 9);
    expect(a.doc).toBe("say <:hello:> now");
    const b = run("highlight", a.doc, a.sel[0], a.sel[1]);
    expect(b.doc).toBe("say hello now");
  });
  it("adds a colour tag and recolours", () => {
    const a = run("hl-g", "hello", 0, 5);
    expect(a.doc).toBe("<:hello:><g>");
    const b = run("hl-b", a.doc, a.sel[0], a.sel[1]);
    expect(b.doc).toBe("<:hello:><b>");
    const c = run("hl-b", b.doc, b.sel[0], b.sel[1]);
    expect(c.doc).toBe("hello");
  });
  it("text colour and shades", () => {
    const a = run("fg-r", "alert", 0, 5);
    expect(a.doc).toBe("<;alert;><r>");
    const dark = run("darker", a.doc, a.sel[0], a.sel[1]);
    expect(dark.doc).toBe("<;alert;><r3>");
    const light = run("lighter", dark.doc, dark.sel[0], dark.sel[1]);
    expect(run("lighter", light.doc, light.sel[0], light.sel[1]).doc).toBe("<;alert;><r1>");
  });
  it("an empty selection inserts a pair with the cursor between", () => {
    const a = run("superscript", "x", 1);
    expect(a.doc).toBe("x<^^>");
    expect(a.sel).toEqual([3, 3]);
  });
  it("shade commands do nothing outside a colour mark", () => {
    expect(run("darker", "plain", 2).ok).toBe(false);
  });
  it("inserts a template block with its body selected", () => {
    const a = run("tikz", "", 0);
    expect(a.doc.startsWith("|||tikz\n\\begin{tikzpicture}")).toBe(true);
    expect(a.doc.trimEnd().endsWith("\n|||")).toBe(true);
    expect(a.doc.slice(a.sel[0], a.sel[1]).startsWith("\\begin{tikzpicture}")).toBe(true);
  });
  it("starts a block on its own lines after text", () => {
    const a = run("mathBlock", "intro", 5);
    expect(a.doc.startsWith("intro\n\n|||\n")).toBe(true);
  });
  it("wraps selected lines into a block", () => {
    const a = run("mathBlock", "a^2+b^2", 0, 7);
    expect(a.doc).toBe("|||\na^2+b^2\n|||");
  });
  it("toggles inline math", () => {
    expect(run("mathInline", "x^2", 0, 3).doc).toBe("$x^2$");
  });
});
