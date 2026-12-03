// Command completion inside LaTeX blocks and $math$: type a backslash and pick \frac, \draw, \begin{align}...

import { snippetCompletion, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { equations, latexSpans } from "./latexWidgets";

const WORDS = "\\frac{}{} \\dfrac{}{} \\sqrt{} \\sum_{}^{} \\prod_{}^{} \\int_{}^{} \\iint \\oint \\lim_{} \\infty \\partial \\nabla \\cdot \\cdots \\ldots \\times \\div \\pm \\mp \\leq \\geq \\neq \\approx \\equiv \\sim \\propto \\subset \\subseteq \\supset \\in \\notin \\cup \\cap \\forall \\exists \\neg \\wedge \\vee \\to \\rightarrow \\leftarrow \\Rightarrow \\Leftarrow \\Leftrightarrow \\mapsto \\implies \\iff \\hat{} \\bar{} \\vec{} \\dot{} \\tilde{} \\overline{} \\underline{} \\overbrace{} \\underbrace{} \\mathbb{} \\mathcal{} \\mathbf{} \\mathrm{} \\mathfrak{} \\mathscr{} \\text{} \\operatorname{} \\left( \\right) \\left[ \\right] \\left\\{ \\right\\} \\binom{}{} \\boxed{} \\cancel{} \\color{} \\textcolor{}{} \\tag{} \\label{} \\eqref{} \\ref{} \\quad \\qquad \\, \\; \\! \\alpha \\beta \\gamma \\delta \\epsilon \\varepsilon \\zeta \\eta \\theta \\vartheta \\iota \\kappa \\lambda \\mu \\nu \\xi \\pi \\rho \\sigma \\tau \\upsilon \\phi \\varphi \\chi \\psi \\omega \\Gamma \\Delta \\Theta \\Lambda \\Xi \\Pi \\Sigma \\Phi \\Psi \\Omega \\sin \\cos \\tan \\log \\ln \\exp \\min \\max \\arg \\det \\dim \\ker \\gcd \\sup \\inf \\langle \\rangle \\lVert \\rVert \\lfloor \\rfloor \\lceil \\rceil \\xrightarrow{} \\stackrel{}{} \\substack{} \\ce{} \\draw \\node \\fill \\filldraw \\path \\coordinate \\clip \\shade \\foreach \\usetikzlibrary{} \\tikzset{} \\pgfplotsset{} \\addplot \\addplot3 \\addlegendentry{} \\legend{} \\arrow \\chemfig{} \\tdplotsetmaincoords{}{} \\newcommand{}{} \\definecolor{}{}{} \\ctikzset{} \\begin{tikzpicture} \\end{tikzpicture} \\begin{axis} \\end{axis} \\begin{tikzcd} \\end{tikzcd} \\begin{circuitikz} \\end{circuitikz} \\begin{scope} \\end{scope} \\textbf{} \\textit{} \\texttt{} \\textsc{} \\emph{} \\underline{} \\section{} \\subsection{} \\item \\begin{itemize} \\end{itemize} \\begin{enumerate} \\end{enumerate} \\begin{tabular}{} \\end{tabular} \\hline \\centering \\noindent \\par \\newline \\footnote{}".split(" ");
const ENVS = "align align* aligned gather equation equation* cases matrix pmatrix bmatrix vmatrix Vmatrix array split multline".split(" ");

/** "\frac{}{}" becomes the snippet "\frac{${1}}{${2}}" so Tab walks through the braces. */
function toSnippet(word: string): Completion {
  let n = 0;
  const label = word.replace(/\{\}|\[\]/g, "").replace(/_\{\}\^\{\}|_\{\}/g, "");
  const tpl = word.replace(/\{\}/g, () => "{${" + ++n + "}}") + (word.endsWith("{}") ? "${}" : "");
  return n ? snippetCompletion(tpl, { label, type: "keyword", detail: word.slice(label.length) }) : { label: word, type: "keyword" };
}

const OPTIONS: Completion[] = [
  ...WORDS.map(toSnippet),
  ...ENVS.map((e) => snippetCompletion("\\begin{" + e + "}\n\t${}\n\\end{" + e + "}", { label: "\\begin{" + e + "}", type: "class", detail: "environment" })),
];

function insideLatex(ctx: CompletionContext): boolean {
  const pos = ctx.pos;
  if (latexSpans(ctx.state.doc).some((s) => pos > s.from && pos <= s.to)) return true;
  // An inline $ that is still open: an odd number of unescaped dollars before the cursor on this line.
  const line = ctx.state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from).replace(/\\\$/g, "");
  return (before.match(/\$/g)?.length ?? 0) % 2 === 1;
}

/** Label names after \eqref{ or \ref{, in math or in ordinary text. */
export function labelCompletions(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\\(eqref|ref)\{[^{}\n]*/);
  if (!m) return null;
  const from = m.from + m.text.indexOf("{") + 1;
  const options = [...equations(ctx.state.doc).labels].map(([label, v]): Completion => ({
    label,
    detail: "(" + v.number + ")",
    type: "constant",
    apply: (view, _c, a, b) => {
      const closed = view.state.sliceDoc(b, b + 1) === "}";
      view.dispatch({ changes: { from: a, to: b, insert: label + (closed ? "" : "}") }, selection: { anchor: a + label.length + 1 } });
    },
  }));
  return { from, options, validFor: /^[^{}\n]*$/ };
}

export function latexCompletions(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/\\[A-Za-z]*/);
  if (!m || (m.text.length < 2 && !ctx.explicit) || !insideLatex(ctx)) return null;
  return { from: m.from, options: OPTIONS, validFor: /^\\[A-Za-z]*$/ };
}
