import katex from "katex";
import { describe, expect, it } from "vitest";
import { scanLatex } from "../lib/ext";
import { numberEquations } from "./equations";

const run = (text: string) => {
  const spans = scanLatex(text);
  const eq = numberEquations(text, spans);
  return { eq, srcs: spans.map((s) => eq.src(s)), numbers: Object.fromEntries([...eq.labels].map(([k, v]) => [k, v.number])) };
};
const render = (src: string) => katex.renderToString(src, { displayMode: true, throwOnError: true, strict: "ignore" });

describe("equation numbers", () => {
  it("numbers only labelled equations, in order", () => {
    const r = run("$$a=1$$\n$$b=2 \\label{eq:b}$$\n\\begin{x}\n$$\n\\begin{equation}c\\end{equation}\n$$\n|||\n\\begin{equation}\nd \\label{eq:d}\n\\end{equation}\n|||");
    expect(r.numbers).toEqual({ "eq:b": "1", "eq:d": "2" });
    expect(r.srcs[0]).toBe("a=1");
    expect(r.srcs[1]).toContain("\\tag{1}");
    expect(r.srcs[2]).toContain("equation*");
    expect(r.srcs[2]).not.toContain("tag");
    for (const s of r.srcs) {
      const html = render(s);
      expect(html).not.toContain('class="eqn-num"');
    }
    expect(render(r.srcs[3])).toContain("tag");
  });

  it("numbers labelled rows of an align and leaves nested line breaks alone", () => {
    const src = "|||\n\\begin{align}\na &= b \\label{r1} \\\\\nc &= \\begin{cases} 1 \\\\ 2 \\end{cases} \\\\\ne &= f \\label{r3}\n\\end{align}\n|||";
    const r = run(src);
    expect(r.numbers).toEqual({ r1: "1", r3: "2" });
    expect(r.srcs[0]).toContain("align*");
    expect(r.srcs[0].match(/\\tag/g)).toHaveLength(2);
    expect(r.srcs[0]).not.toContain("\\label");
    render(r.srcs[0]);
  });

  it("every shape it writes is accepted by KaTeX", () => {
    for (const body of ["x \\label{a}", "\\begin{equation}x\\label{a}\\end{equation}", "\\begin{gather}x\\label{a}\\\\ y\\end{gather}", "\\begin{aligned}x&=1\\label{a}\\end{aligned}"]) {
      render(run("$$\n" + body + "\n$$").srcs[0]);
    }
  });

  it("an explicit tag is the number; comments do not count", () => {
    expect(run("$$x \\tag{A} \\label{a}$$").numbers).toEqual({ a: "A" });
    expect(run("$$\nx % \\label{gone}\n$$").numbers).toEqual({});
  });

  it("resolves references in math and in text, forwards too", () => {
    const text = "See \\eqref{late} and \\ref{late}, \\eqref{nope}.\nInline $\\eqref{late}$.\n`\\eqref{late}`\n$$x\\label{late}$$";
    const r = run(text);
    expect(r.eq.refs.map((x) => [x.label, x.parens])).toEqual([["late", true], ["late", false], ["nope", true]]);
    expect(r.srcs[0]).toBe("\\text{(1)}");
    render(r.srcs[0]);
  });

  it("reports a repeated label and keeps the first", () => {
    const r = run("$$a\\label{x}$$\n$$b\\label{x}$$");
    expect(r.numbers).toEqual({ x: "1" });
    expect([...r.eq.duplicates.values()]).toEqual([["x"]]);
  });

  it("leaves LaTeX documents and drawings to TeX", () => {
    const r = run("|||\n\\section{A}\n\\begin{equation}x\\label{d}\\end{equation}\n|||");
    expect(r.numbers).toEqual({});
    expect(r.srcs[0]).toContain("\\label{d}");
  });
});
