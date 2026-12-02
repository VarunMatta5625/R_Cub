import katex from "katex";
import "katex/contrib/mhchem";
import { describe, expect, it } from "vitest";
import { nodeEngine } from "./nodeAssets";
import { compileSnippet } from "./pipeline";
import { classify, stripMathDelimiters } from "./prep";

const eqs: string[] = ["E = mc^2","\\frac{a}{b} + \\sqrt[3]{x}","\\sum_{i=1}^{n} i^2 = \\frac{n(n+1)(2n+1)}{6}","\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}","\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1","\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}","\\begin{bmatrix} 1 & 0 \\\\ 0 & 1 \\end{bmatrix}","\\begin{cases} x & x>0 \\\\ -x & x\\le 0 \\end{cases}","\\begin{align} a &= b + c \\\\ d &= e \\end{align}","\\begin{align*} f(x) &= (x+1)^2 \\\\ &= x^2 + 2x + 1 \\end{align*}","\\begin{gather} a=b \\\\ c=d \\end{gather}","\\begin{equation} x^2 + y^2 = z^2 \\end{equation}","\\nabla \\times \\vec{E} = -\\frac{\\partial \\vec{B}}{\\partial t}","\\mathbb{R}^n \\subset \\mathcal{L}(V) \\to \\mathfrak{g}","\\oint_C \\vec F \\cdot d\\vec r","\\hat{x}\\ \\bar{y}\\ \\tilde{z}\\ \\dot{a}\\ \\ddot{b}","\\binom{n}{k} = \\frac{n!}{k!(n-k)!}","\\overbrace{1+2+\\cdots+n}^{n\\text{ terms}}","\\underbrace{a+b}_{s}","\\left( \\frac{a}{b} \\right)^{\\!2}","\\prod_{p\\ \\text{prime}} \\frac{1}{1-p^{-s}}","\\alpha \\beta \\gamma \\Gamma \\Delta \\Omega \\varepsilon \\varphi","\\forall x \\in \\mathbb{N},\\ \\exists y : y > x","A \\xrightarrow{f} B \\xleftarrow{g} C","\\begin{array}{c|cc} & a & b \\\\ \\hline x & 1 & 2 \\end{array}","\\text{if } x > 0 \\text{ then } \\log x","\\operatorname{argmax}_{x} f(x)","\\mathrm{d}x\\,\\mathrm{e}^{i\\pi}+1=0","\\sideset{}{'}\\sum_{n} a_n","\\bigcup_{i \\in I} A_i \\cap \\bigcap_{j} B_j","\\lVert x \\rVert_2 \\le \\lvert y \\rvert","\\tag{1} x = 1","\\begin{split} a &= b \\\\ &= c \\end{split}","\\begin{aligned} x &= 1 \\\\ y &= 2 \\end{aligned}","\\color{red}{x} + \\textcolor{blue}{y}","\\boxed{E=mc^2}","\\cancel{x}+\\bcancel{y}","\\mathbf{A}\\mathbf{x}=\\mathbf{b}","\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}","\\iint_D f\\,dA \\quad \\iiint_V g\\,dV","\\varnothing \\ne \\{\\}","\\begin{multline} a+b+c+d \\\\ +e+f \\end{multline}","\\begin{eqnarray} x &=& 1 \\\\ y &=& 2 \\end{eqnarray}","\\begin{alignat}{2} x &= 1 & y &= 2 \\end{alignat}","\\begin{flalign} a &= b \\end{flalign}","\\mathscr{F}\\{f\\}","\\ce{H2O}","\\substack{i<n\\\\ j<m}","\\DeclareMathOperator{\\Tr}{Tr} \\Tr(A)","\\newcommand{\\R}{\\mathbb{R}} \\R^2","\\mathbb{1}_A","\\dfrac{1}{2}+\\tfrac{1}{3}"];

/** Equations KaTeX cannot parse must still render through the real TeX engine. */
describe("equation coverage", () => {
  const engine = nodeEngine();
  for (const eq of eqs) {
    it(eq.slice(0, 50), async () => {
      expect(classify(eq)).toBe("math");
      let katexOk = true;
      try {
        katex.renderToString(stripMathDelimiters(eq), { displayMode: true, throwOnError: true, strict: "ignore" });
      } catch {
        katexOk = false;
      }
      if (katexOk) return;
      const r = await compileSnippet(engine, eq, { math: true });
      if (!r.ok) throw new Error("both engines failed: " + r.message + " | " + r.context);
      expect(r.svg).toContain("<svg");
    }, 30000);
  }
});

describe("classify", () => {
  it("routes by content", () => {
    expect(classify("\\frac{a}{b}")).toBe("math");
    expect(classify("\\begin{tikzpicture}\\end{tikzpicture}")).toBe("tex");
    expect(classify("\\draw (0,0) -- (1,1);")).toBe("tex");
    expect(classify("\\textbf{hi} there")).toBe("tex");
    expect(classify("\\begin{tabular}{c}a\\end{tabular}")).toBe("tex");
    expect(classify("\\begin{array}{c}a\\end{array}")).toBe("math");
    expect(classify("x^2", "tikz")).toBe("tex");
    expect(classify("\\draw (0,0);", "math")).toBe("math");
    expect(classify("\\documentclass{article}\\begin{document}x\\end{document}")).toBe("tex");
  });
  it("strips delimiters", () => {
    expect(stripMathDelimiters("$$ x $$")).toBe("x");
    expect(stripMathDelimiters("\\[ x \\]")).toBe("x");
    expect(stripMathDelimiters("$x$")).toBe("x");
    expect(stripMathDelimiters("x")).toBe("x");
  });
});
