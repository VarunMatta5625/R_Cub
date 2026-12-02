// Decides how a LaTeX snippet is rendered and turns it into a document the TeX engine accepts.

import { texSafe } from "./unicode";

export type Route = "math" | "tex";

/** Block "info" words that force a route, as in a code fence (`|||tikz`). */
const INFO_TEX = new Set(["tex", "latex", "tikz", "pgf", "pgfplots", "circuit", "circuitikz", "chem", "document", "plot", "diagram"]);
const INFO_MATH = new Set(["math", "equation", "eq", "katex"]);

const GRAPHIC_ENV =
  /\\begin\{(tikzpicture|tikzcd|circuitikz|axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot|pgfpicture|scope|tdplot_main_coords)\}/;
const GRAPHIC_CMD = /\\(tikz\b|chemfig|schemestart|pgfplotsset|usetikzlibrary|addplot|tdplotsetmaincoords)/;
const DRAW_CMD = /\\(draw|fill|filldraw|path|node|coordinate|shade|shadedraw|clip|foreach|pic|graph|matrix)\b/;
const DOC_MARK = /\\(documentclass|usepackage)\b|\\begin\{document\}/;
const TEXT_MODE =
  /\\(textbf|textit|textsc|texttt|textrm|textsf|emph|section|subsection|subsubsection|paragraph|noindent|item|underline|centering|chapter|par|newline|footnote|cite|label|ref)\b|\\begin\{(itemize|enumerate|description|tabular|tabularx|table|center|minipage|figure|verbatim|quote|quotation|abstract|flushleft|flushright|longtable|theorem|proof|lemma|definition)\}/;

export function infoRoute(info: string): Route | null {
  const w = info.trim().toLowerCase();
  if (INFO_TEX.has(w)) return "tex";
  if (INFO_MATH.has(w)) return "math";
  return null;
}

/** True when the snippet draws something (TikZ, pgfplots, circuits, chemistry). */
export function isGraphic(src: string): boolean {
  return GRAPHIC_ENV.test(src) || GRAPHIC_CMD.test(src) || DRAW_CMD.test(src);
}

export function classify(src: string, info = ""): Route {
  const forced = infoRoute(info);
  if (forced) return forced;
  if (isGraphic(src) || DOC_MARK.test(src) || TEXT_MODE.test(src)) return "tex";
  return "math";
}

/** Strips the delimiters people habitually add around an equation. */
export function stripMathDelimiters(src: string): string {
  let s = src.trim();
  let m: RegExpExecArray | null;
  if ((m = /^\$\$([\s\S]*)\$\$$/.exec(s))) s = m[1];
  else if ((m = /^\\\[([\s\S]*)\\\]$/.exec(s))) s = m[1];
  else if ((m = /^\\\(([\s\S]*)\\\)$/.exec(s))) s = m[1];
  else if ((m = /^\$([^$][\s\S]*)\$$/.exec(s))) s = m[1];
  return s.trim();
}

const PKG_CMD = /\\(usepackage(?:\[[^\]]*\])?\{[^}]*\}|usetikzlibrary\{[^}]*\})[ \t]*/g;
const DISPLAY_ENV = /\\begin\{(equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|split|aligned)\*?\}|\\\[|\$\$/;

const LIB_HINTS: [RegExp, string][] = [
  [/\$\(|\(\$|\\(coordinate|tkzDefPoint)|\+\+\(|!\s*[\d.]+\s*!/, "calc"],
  [/\b(Stealth|Latex|Triangle|Straight Barb|Computer Modern Rightarrow|To|Circle|Bar)\b\s*[\]\}\[]|\b(Stealth|Straight Barb|Computer Modern Rightarrow)\b|>\s*=\s*(Latex|Triangle|To|Circle|Bar)\b|arrows\.meta/, "arrows.meta"],
  [/\b(above|below|left|right)\s*(left|right)?\s*=\s*[^,\]]*\bof\b/, "positioning"],
  [/\b(diamond|ellipse|regular polygon|star|cloud|cylinder|trapezium|semicircle|isosceles triangle|kite|dart)\b/, "shapes.geometric"],
  [/\bdecorate\b|decoration\s*=/, "decorations.pathreplacing,decorations.markings,decorations.pathmorphing"],
  [/\bpattern\s*=/, "patterns"],
  [/\bintersection(s)?\b/, "intersections"],
  [/\bbackground\b|\bon background layer\b/, "backgrounds"],
  [/\bfit\s*=/, "fit"],
  [/\bmindmap\b/, "mindmap"],
  [/\bangles\b|\bpic\s*\{?\s*angle/, "angles,quotes"],
  [/\bshadow\b|drop shadow/, "shadows"],
  [/\bchains\b|\bstart chain\b/, "chains"],
  [/\bautomata\b|\binitial\b.*\baccepting\b|\bstate\b/, "automata"],
];

/** Packages implied by what the snippet uses, so users rarely need a preamble. */
function impliedPackages(src: string): string[] {
  const pk = ["amsmath", "amssymb"];
  if (/\\begin\{(axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot)\}|\\addplot|\\pgfplotsset/.test(src)) pk.push("pgfplots");
  if (/tikzcd/.test(src)) pk.push("tikz-cd");
  if (/circuitikz|\\ctikzset/.test(src)) pk.push("circuitikz");
  if (/\\chemfig|\\schemestart/.test(src)) pk.push("chemfig");
  if (/tdplot/.test(src)) pk.push("tikz-3dplot");
  if (/\\begin\{tabular\}|\\begin\{array\}/.test(src)) pk.push("array");
  return pk;
}

export interface TexOptions {
  /** Width of text blocks in points; diagrams size themselves. */
  width?: number;
  /** Treat the snippet as one display equation (math fallback). */
  math?: boolean;
}

const COMPAT = "\\pgfplotsset{compat=newest}";

/** False when nothing would be typeset (blank, or only package lines and comments). */
export function hasContent(src: string): boolean {
  return src.replace(/%.*$/gm, "").replace(PKG_CMD, "").replace(/\\documentclass\b.*$/gm, "").trim() !== "";
}

/** Wraps a snippet into a standalone TeX document: hoisted packages, needed libraries, a body. */
export function buildTexSource(src: string, opts: TexOptions = {}): string {
  const width = opts.width ?? 460;
  let text = texSafe(src).replace(/\r\n?/g, "\n").replace(/^[ \t]*\\documentclass\b.*$/gm, "");
  const hoisted: string[] = [];
  text = text.replace(PKG_CMD, (m) => {
    hoisted.push(m.trim());
    return "";
  });
  // \DeclareMathOperator is only legal in the preamble.
  text = text.replace(/\\DeclareMathOperator\*?\{[^}]*\}\{[^}]*\}/g, (m) => {
    hoisted.push(m);
    return "";
  });

  // A full document: whatever precedes \begin{document} is preamble, the rest is the body.
  let preamble = "";
  let body = text;
  const begin = text.search(/\\begin\{document\}/);
  if (begin >= 0) {
    preamble = text.slice(0, begin);
    body = text.slice(begin).replace(/^\\begin\{document\}/, "").replace(/\\end\{document\}\s*$/, "");
  }
  body = body.trim();

  const declared = hoisted.join(" ");
  const pre: string[] = [];
  for (const p of impliedPackages(text + "\n" + declared)) {
    if (!new RegExp("\\{[^}]*\\b" + p.replace(/-/g, "\\-") + "\\b[^}]*\\}").test(declared)) pre.push(`\\usepackage{${p}}`);
  }
  pre.push(...hoisted);
  if (/pgfplots/.test(pre.join(" "))) pre.push(COMPAT);
  // The bundled metrics lack bold math italic below 6pt, which circuit symbols ask for.
  if (/circuitikz/.test(pre.join(" "))) pre.push("\\DeclareFontShape{OML}{cmm}{b}{it}{<->ssub * cmm/m/it}{}\\DeclareFontShape{OMS}{cmsy}{b}{n}{<->ssub * cmsy/m/n}{}");
  const graphic = isGraphic(body);
  const have = [...declared.matchAll(/\\usetikzlibrary\{([^}]*)\}/g)].flatMap((m) => m[1].split(",").map((s) => s.trim()));
  const libs = new Set<string>();
  if (graphic) for (const [re, lib] of LIB_HINTS) if (re.test(body)) lib.split(",").forEach((l) => libs.add(l));
  const need = [...libs].filter((l) => !have.includes(l));
  if (need.length) pre.push(`\\usetikzlibrary{${need.join(",")}}`);
  if (preamble.trim()) pre.push(preamble.trim());

  let inner: string;
  if (graphic) {
    // Blank lines end paragraphs, which is an error inside a tikzpicture.
    body = body.replace(/\n\s*\n/g, "\n");
    const hasPicture = /\\begin\{(tikzpicture|tikzcd|circuitikz|pgfpicture|tdplot_main_coords)\}|\\tikz\b|\\chemfig|\\schemestart/.test(body);
    inner = !hasPicture ? `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}` : body;
  } else {
    // Text and equations are set inside a TikZ node so the result is one SVG with a tight bounding box.
    const set = opts.math ? (DISPLAY_ENV.test(body) ? body : `\\[\n${body}\n\\]`) : body;
    inner = `\\begin{tikzpicture}\\node[inner sep=0pt,anchor=north west]{\\begin{minipage}{${width}pt}\n${set}\n\\end{minipage}};\\end{tikzpicture}`;
  }
  // Without TS1 fonts the default list bullets fail; use math bullets.
  if (/\\begin\{(itemize|enumerate)\}/.test(body)) pre.push("\\renewcommand{\\labelitemi}{\\ensuremath{\\bullet}}\\renewcommand{\\labelitemii}{\\ensuremath{-}}\\renewcommand{\\labelitemiii}{\\ensuremath{\\ast}}");
  return pre.join("\n") + (pre.length ? "\n" : "") + `\\begin{document}\n${inner}\n\\end{document}`;
}
