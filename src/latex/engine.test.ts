import { describe, expect, it } from "vitest";
import { compileSnippet } from "./pipeline";
import { nodeEngine } from "./nodeAssets";

interface Case {
  name: string;
  src: string;
  ok: boolean;
  /** For failures: substring expected in the message. */
  msg?: string;
  opts?: { math?: boolean };
}

const cases: Case[] = [
  { name: "circle", ok: true, src: String.raw`\begin{tikzpicture}\draw (0,0) circle (1);\end{tikzpicture}` },
  { name: "bare draw gets wrapped", ok: true, src: String.raw`\draw[->] (0,0) -- (2,1) node[above] {$f(x)$};` },
  { name: "blank lines inside tikz", ok: true, src: "\\begin{tikzpicture}\n\\draw (0,0) -- (1,1);\n\n\\draw (1,1) -- (2,0);\n\\end{tikzpicture}" },
  { name: "foreach and colors", ok: true, src: String.raw`\begin{tikzpicture}\foreach \i in {0,...,5}{\fill[blue!\i0] (\i,0) rectangle (\i+0.8,1);}\end{tikzpicture}` },
  { name: "calc library", ok: true, src: String.raw`\begin{tikzpicture}\coordinate (a) at (0,0);\coordinate (b) at (4,2);\draw (a) -- (b);\fill ($(a)!0.5!(b)$) circle (2pt);\end{tikzpicture}` },
  { name: "positioning + arrows.meta", ok: true, src: String.raw`\begin{tikzpicture}[>={Stealth[round]}]\node (a) {A};\node[right=of a] (b) {B};\draw[->] (a) -- (b);\end{tikzpicture}` },
  { name: "bare Stealth tip in a style list", ok: true, src: String.raw`\begin{tikzpicture}[->, >=Stealth]\node (a) {A};\node[right=of a] (b) {B};\draw (a) -- (b);\end{tikzpicture}` },
  { name: "Stealth in an arrow spec", ok: true, src: String.raw`\begin{tikzpicture}\draw[-Stealth] (0,0) -- (2,0);\end{tikzpicture}` },
  { name: "shapes", ok: true, src: String.raw`\begin{tikzpicture}\node[diamond,draw] {x};\end{tikzpicture}` },
  { name: "decorations", ok: true, src: String.raw`\begin{tikzpicture}\draw[decorate,decoration={zigzag}] (0,0) -- (3,0);\end{tikzpicture}` },
  { name: "pgfplots function", ok: true, src: String.raw`\begin{tikzpicture}\begin{axis}[xlabel=$x$,ylabel=$y$,grid=major]\addplot[blue,domain=-3:3,samples=60]{x^2-2};\end{axis}\end{tikzpicture}` },
  { name: "pgfplots bare axis", ok: true, src: String.raw`\begin{axis}[legend pos=north west]\addplot coordinates {(0,0) (1,1) (2,4)};\legend{squares}\end{axis}` },
  { name: "pgfplots 3d surface", ok: true, src: String.raw`\begin{tikzpicture}\begin{axis}\addplot3[surf,domain=-2:2,samples=12]{exp(-x^2-y^2)};\end{axis}\end{tikzpicture}` },
  { name: "pgfplots bar", ok: true, src: String.raw`\begin{tikzpicture}\begin{axis}[ybar,symbolic x coords={a,b,c}]\addplot coordinates {(a,3) (b,5) (c,2)};\end{axis}\end{tikzpicture}` },
  { name: "tikz-cd", ok: true, src: String.raw`\begin{tikzcd}A \arrow[r, "f"] \arrow[d, "g"'] & B \arrow[d, "h"] \\ C \arrow[r, "k"'] & D\end{tikzcd}` },
  { name: "circuitikz", ok: true, src: String.raw`\begin{circuitikz}\draw (0,0) to[R=$R_1$] (3,0) to[C=$C$] (3,-2) to[V=$V$] (0,-2) -- (0,0);\end{circuitikz}` },
  { name: "chemfig", ok: true, src: String.raw`\chemfig{*6(=-=-=-)}` },
  { name: "3dplot", ok: true, src: String.raw`\tdplotsetmaincoords{60}{110}\begin{tikzpicture}[tdplot_main_coords]\draw[->] (0,0,0) -- (2,0,0);\draw[->] (0,0,0) -- (0,2,0);\draw[->] (0,0,0) -- (0,0,2);\end{tikzpicture}` },
  { name: "explicit full document", ok: true, src: String.raw`\documentclass{article}
\usepackage{tikz}
\begin{document}
\begin{tikzpicture}\draw (0,0) rectangle (2,1);\end{tikzpicture}
\end{document}` },
  { name: "text document", ok: true, src: String.raw`\textbf{Bold} and \emph{emphasis}, with $E=mc^2$.

\begin{itemize}\item one\item two\end{itemize}` },
  { name: "tabular", ok: true, src: String.raw`\begin{tabular}{|l|c|r|}\hline a & b & c\\ \hline 1 & 2 & 3\\ \hline\end{tabular}` },
  { name: "align via tex fallback", ok: true, opts: { math: true }, src: String.raw`\begin{align}x&=1\\y&=2\end{align}` },
  { name: "plain equation via tex fallback", ok: true, opts: { math: true }, src: String.raw`\int_0^\infty e^{-x^2}\,dx=\frac{\sqrt\pi}{2}` },
  { name: "unicode text", ok: true, src: String.raw`\begin{tikzpicture}\node {héllo → wörld};\end{tikzpicture}`, },
  { name: "circuit with ground and opamp", ok: true, src: String.raw`\begin{circuitikz}\draw (0,0) node[op amp] (opamp) {} (opamp.+) to[R=$R_1$] ++(-2,0) node[ground]{} (opamp.out) to[short,-o] ++(1,0) node[right]{$V_{out}$};\end{circuitikz}` },
  { name: "chemfig molecule", ok: true, src: String.raw`\chemfig{H-C(-[2]H)(-[6]H)-C(=[:30]O)-OH}` },
  { name: "pgfplots multi plot legend", ok: true, src: String.raw`\begin{tikzpicture}\begin{axis}[legend pos=north west,xlabel=$t$]\addplot[blue,mark=*] coordinates {(0,0) (1,1) (2,4) (3,9)};\addplot[red,dashed,domain=0:3] {x^2};\legend{data,fit}\end{axis}\end{tikzpicture}` },
  { name: "pgfplots inline table", ok: true, src: String.raw`\begin{axis}\addplot table[row sep=\\] {x y \\ 0 0 \\ 1 2 \\ 2 1 \\};\end{axis}` },
  { name: "nested foreach with calc", ok: true, src: String.raw`\begin{tikzpicture}\foreach \x in {0,1,2}{\foreach \y in {0,1,2}{\node[circle,draw,fill=gray!\x0] at (\x,\y) {};}}\draw ($(0,0)!0.5!(2,2)$) circle (3pt);\end{tikzpicture}` },
  { name: "tikzset and newcommand", ok: true, src: String.raw`\tikzset{box/.style={draw,rounded corners,fill=blue!10}}\newcommand{\mybox}[1]{\node[box]{#1};}\begin{tikzpicture}\mybox{hi}\end{tikzpicture}` },
  { name: "mindmap library", ok: true, src: String.raw`\usetikzlibrary{mindmap}\begin{tikzpicture}[mindmap,concept color=blue!40]\node[concept]{Root} child{node[concept]{A}} child{node[concept]{B}};\end{tikzpicture}` },
  { name: "automata library", ok: true, src: String.raw`\usetikzlibrary{automata,positioning}\begin{tikzpicture}[node distance=2cm]\node[state,initial](q0){$q_0$};\node[state,accepting,right of=q0](q1){$q_1$};\path[->](q0) edge node{a} (q1);\end{tikzpicture}` },
  { name: "tree library", ok: true, src: String.raw`\begin{tikzpicture}\node{root}child{node{a}}child{node{b}child{node{c}}};\end{tikzpicture}` },
  { name: "text with math and accents", ok: true, src: "Café déjà vu — naïve résumé, α+β → γ, 5 × 3 ≤ 20" },
  { name: "stray end document", ok: false, src: String.raw`\end{document}\end{document}` },
  { name: "reading arbitrary files is impossible", ok: false, msg: "not found", src: String.raw`\input{/etc/passwd}` },
  { name: "shell escape is ignored, not run", ok: true, src: String.raw`\immediate\write18{echo hi}` },
  { name: "empty after hoisting", ok: false, src: String.raw`\usepackage{amsmath}` },
  { name: "undefined control sequence", ok: false, msg: "Undefined control sequence", src: String.raw`\begin{tikzpicture}\draw (0,0) -- (1,1) \bogus;\end{tikzpicture}` },
  { name: "missing package", ok: false, msg: "not found", src: String.raw`\usepackage{definitelynotapackage}\draw (0,0) -- (1,1);` },
  { name: "unbalanced brace", ok: false, src: String.raw`\begin{tikzpicture}\node {oops;\end{tikzpicture}` },
  { name: "bad coordinate", ok: false, src: String.raw`\begin{tikzpicture}\draw (0,0) -- (1;\end{tikzpicture}` },
  { name: "wrong environment end", ok: false, src: String.raw`\begin{tikzpicture}\draw (0,0) -- (1,1);\end{axis}` },
  { name: "runaway argument", ok: false, src: String.raw`\textbf{never closed` },
];

describe("TeX engine", () => {
  const engine = nodeEngine();
  for (const c of cases) {
    it(c.name, async () => {
      const r = await compileSnippet(engine, c.src, c.opts);
      if (c.ok) {
        if (!r.ok) throw new Error(r.message + " | " + r.context);
        expect(r.svg).toContain("<svg");
      } else {
        expect(r.ok).toBe(false);
        if (!r.ok && c.msg) expect(r.message).toContain(c.msg);
      }
    }, 60000);
  }

  it("survives many compiles in a row", async () => {
    for (let i = 0; i < 12; i++) {
      const r = await compileSnippet(engine, String.raw`\draw (0,0) -- (${i},1);`);
      expect(r.ok).toBe(true);
    }
  }, 60000);

  it("keeps working after an error and gives stable output", async () => {
    const bad = await compileSnippet(engine, String.raw`\bogus`);
    expect(bad.ok).toBe(false);
    const a = await compileSnippet(engine, String.raw`\draw (0,0) circle (1);`);
    const b = await compileSnippet(engine, String.raw`\draw (0,0) circle (1);`);
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(a.svg).toBe(b.svg);
  });
});
