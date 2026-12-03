// Equation and figure numbers and references. Only labelled equations and figures are numbered: `\label{eq:x}` gives the
// equation the next number in the note, and `\eqref{eq:x}` / `\ref{eq:x}` show it.
// Numbers are worked out from the whole note and written into each equation as \tag{n}, so they do not
// depend on which equations happen to be drawn. LaTeX text blocks and documents are left to TeX.

import { findCaptions, type Caption } from "../lib/captions";
import { maskCodeAndLatex, scanLatex, type LatexSpan } from "../lib/ext";
import { classify } from "./prep";

export interface Label {
  /** "3", or the text of an explicit \tag. */
  number: string;
  /** Where the thing referred to starts. */
  from: number;
  /** The block that holds the equation; absent for a figure. */
  span?: LatexSpan;
  /** The caption of a figure. */
  figure?: string;
}

/** A reference written in ordinary text. */
export interface Ref {
  from: number;
  to: number;
  label: string;
  /** \eqref shows parentheses, \ref does not. */
  parens: boolean;
}

export interface Equations {
  /** What to hand the renderer for a span: starred environments, tags instead of labels, numbers instead of references. */
  src(span: LatexSpan): string;
  labels: Map<string, Label>;
  refs: Ref[];
  /** Labels defined more than once, by the start of each later block or caption that repeats one. */
  duplicates: Map<number, string[]>;
  /** Every picture caption, with its number if it is labelled. */
  captions: (Caption & { number: string | null })[];
}

const LABEL = /\\label\s*\{([^{}]*)\}/g;
const REF = /\\(eqref|ref)\s*\{([^{}\n]+)\}/g;
const TAG = /\\tag\*?\s*\{((?:[^{}]|\{[^{}]*\})*)\}/;
const NUMBERED = /\\(begin|end)\{(equation|align|alignat|gather|flalign|eqnarray|multline)\}/g;
const ROW_ENV = /\\begin\{(align|alignat|gather|flalign|eqnarray)\*\}/;

export const refText = (label: Label | undefined, parens: boolean) => {
  const n = label?.number ?? "??";
  return parens ? "(" + n + ")" : n;
};

/** Whether a span is mathematics, as opposed to a drawing or typeset text that TeX numbers itself. */
function isMath(span: LatexSpan): boolean {
  if (span.kind !== "block") return true;
  return classify(span.src.replace(LABEL, "").replace(REF, ""), span.info) === "math";
}

const stripComments = (s: string) => s.replace(/(^|[^\\])%.*$/gm, "$1");

/** The rows of a multi-line environment as [start, end) offsets, or null if the source has no such environment. */
function rows(src: string): [number, number][] | null {
  const open = ROW_ENV.exec(src);
  if (!open) return null;
  const out: [number, number][] = [];
  const token = /\\begin\{[^}]*\}|\\end\{[^}]*\}|\\\\|\\./g;
  token.lastIndex = open.index + open[0].length;
  let depth = 0;
  let start = token.lastIndex;
  for (let m: RegExpExecArray | null; (m = token.exec(src)); ) {
    if (m[0].startsWith("\\begin")) depth++;
    else if (m[0].startsWith("\\end")) {
      if (depth === 0) {
        out.push([start, m.index]);
        return out;
      }
      depth--;
    } else if (m[0] === "\\\\" && depth === 0) {
      out.push([start, m.index]);
      start = token.lastIndex;
    }
  }
  return null;
}

/** Where a tag for the whole block goes: inside a closing equation* or multline*, else at the end. */
function tagWhole(src: string, tag: string): string {
  const end = /\\end\{(equation|multline)\*\}\s*(\\\]|\$\$)?\s*$/.exec(src);
  const at = end ? end.index : src.trimEnd().length;
  return src.slice(0, at).trimEnd() + " " + tag + (end ? "\n" + src.slice(at) : "");
}

/** Gives every labelled equation in one block its number and rewrites the block's source. */
function numberBlock(span: LatexSpan, next: () => string, define: (label: string, number: string) => void): string {
  const src = stripComments(span.src).replace(NUMBERED, "\\$1{$2*}");
  if (!src.includes("\\label")) return src;
  /** Removes the labels of one piece and says what tag it needs. */
  const take = (piece: string): { text: string; tag: string | null } => {
    const names = [...piece.matchAll(LABEL)].map((m) => m[1].trim());
    if (!names.length) return { text: piece, tag: null };
    const own = TAG.exec(piece)?.[1];
    const number = own ?? next();
    for (const name of names) define(name, number);
    return { text: piece.replace(LABEL, ""), tag: own === undefined ? "\\tag{" + number + "}" : null };
  };
  const parts = rows(src);
  if (!parts) {
    const { text, tag } = take(src);
    return tag ? tagWhole(text, tag) : text;
  }
  let out = "";
  let last = 0;
  for (const [a, b] of parts) {
    const { text, tag } = take(src.slice(a, b));
    out += src.slice(last, a) + (tag ? text.trimEnd() + " " + tag + " " : text);
    last = b;
  }
  return out + src.slice(last);
}

export function numberEquations(text: string, spans: LatexSpan[] = scanLatex(text)): Equations {
  const labels = new Map<string, Label>();
  const duplicates = new Map<number, string[]>();
  const sources = new Map<number, string>();
  let count = 0;
  const math = spans.filter((s) => s.closed && isMath(s));
  for (const span of math) {
    if (span.kind === "inline") continue;
    sources.set(
      span.from,
      numberBlock(
        span,
        () => String(++count),
        (name, number) => {
          if (labels.has(name)) duplicates.set(span.from, [...(duplicates.get(span.from) ?? []), name]);
          else labels.set(name, { number, span, from: span.from });
        },
      ),
    );
  }
  let figures = 0;
  const captions = findCaptions(text, spans).map((c) => {
    if (!c.label) return { ...c, number: null };
    const number = String(++figures);
    if (labels.has(c.label.name)) duplicates.set(c.from, [c.label.name]);
    else labels.set(c.label.name, { number, from: c.from, figure: c.text });
    return { ...c, number };
  });
  // References are resolved once every label is known, so they may point forwards.
  for (const span of math) {
    const src = sources.get(span.from) ?? span.src;
    if (!src.includes("ref")) continue;
    sources.set(
      span.from,
      src.replace(REF, (_m, kind: string, name: string) => "\\text{" + refText(labels.get(name.trim()), kind === "eqref") + "}"),
    );
  }

  const refs: Ref[] = [];
  if (text.includes("ref")) {
    const masked = maskCodeAndLatex(text, spans);
    for (const m of masked.matchAll(REF)) {
      refs.push({ from: m.index, to: m.index + m[0].length, label: m[2].trim(), parens: m[1] === "eqref" });
    }
  }
  return { src: (span) => sources.get(span.from) ?? span.src, labels, refs, duplicates, captions };
}
