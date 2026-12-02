// Rendering entry points for the editor: KaTeX for equations, the TeX engine for everything else.

import DOMPurify from "dompurify";
import type katexType from "katex";
import { classify, infoRoute, stripMathDelimiters } from "./prep";
import { compileTex } from "./texClient";

export type Shown = { ok: true; html: string; kind: "math" | "svg" } | { ok: false; message: string; context: string };

/** CSS pixels per TeX point for figures; 10pt text lands near the editor's 16px body text. */
const PX_PER_PT = 1.5;

type Katex = typeof katexType;
let katex: Katex | null = null;
let katexLoad: Promise<Katex> | null = null;

export function loadKatex(): Promise<Katex> {
  katexLoad ??= Promise.all([import("katex"), import("katex/contrib/mhchem"), import("./katex.css")]).then(([m]) => (katex = m.default));
  return katexLoad;
}

let fontsLoad: Promise<unknown> | null = null;
const loadTexFonts = () => (fontsLoad ??= import("./texfonts.css"));

/** KaTeX decorates its messages ("KaTeX parse error: ... at position 5: x̲y") for display. */
function cleanKatexMessage(msg: string): { message: string; context: string } {
  const m = /^KaTeX parse error:\s*(.*?)(?: at position \d+: (.*))?$/s.exec(msg);
  const message = (m?.[1] ?? msg).trim();
  const context = (m?.[2] ?? "").replace(/\u0332/g, "").trim();
  return { message, context };
}

export interface RenderOptions {
  /** Abort to drop a TeX job that has not started (the widget was scrolled away or edited). */
  signal?: AbortSignal;
  /** MathML needs no fonts or stylesheet, so exported files stay self-contained. */
  mathml?: boolean;
}

function katexRender(src: string, display: boolean, opts: RenderOptions = {}): Shown {
  try {
    const html = katex!.renderToString(src, { displayMode: display, throwOnError: true, strict: "ignore", output: opts.mathml ? "mathml" : "html" });
    return { ok: true, html, kind: "math" };
  } catch (e) {
    const { message, context } = cleanKatexMessage(e instanceof Error ? e.message : String(e));
    return { ok: false, message, context };
  }
}

/** Inline math; null until KaTeX has loaded (callers retry after loadKatex()). */
export function renderInlineMath(src: string, display = false, opts: RenderOptions = {}): Shown | null {
  return katex ? katexRender(src, display, opts) : null;
}

const SVG_PURIFY = { USE_PROFILES: { svg: true, svgFilters: true } } as const;

/** Sanitizes TeX output (it may carry raw markup from specials) and adapts it to the page. */
export function finalizeSvg(raw: string): string {
  let svg = DOMPurify.sanitize(raw, SVG_PURIFY);
  // Black ink follows the theme's text colour.
  svg = svg.replace(/\b(fill|stroke)="(?:#000|#000000|black)"/g, '$1="currentColor"');
  svg = svg.replace(/<svg\b([^>]*)>/, (_m, attrs: string) => {
    const num = (n: string) => {
      const m = new RegExp("\\b" + n + '="([\\d.]+)(?:pt|px)?"').exec(attrs);
      return m ? parseFloat(m[1]) : 0;
    };
    const w = num("width");
    const h = num("height");
    const rest = attrs.replace(/\s(width|height)="[^"]*"/g, "");
    const size = w && h ? ' width="' + (w * PX_PER_PT).toFixed(1) + '" height="' + (h * PX_PER_PT).toFixed(1) + '"' : "";
    return "<svg" + rest + size + ' class="latex-svg" role="img">';
  });
  return svg;
}

/** Renders the contents of a ||| block (or $$ block) as an equation or a figure. */
export async function renderBlock(src: string, info = "", opts: RenderOptions = {}): Promise<Shown> {
  if (!src.trim()) return { ok: false, message: "Empty LaTeX block", context: "" };
  const route = classify(src, info);
  let katexError: Shown | null = null;
  if (route === "math") {
    await loadKatex();
    const r = katexRender(stripMathDelimiters(src), true, opts);
    if (r.ok) return r;
    katexError = r;
  }
  const [out] = await Promise.all([compileTex(src, route === "math" ? { math: true } : {}, opts.signal), loadTexFonts()]);
  if (out.ok) return { ok: true, html: finalizeSvg(out.svg), kind: "svg" };
  // An equation both engines reject: KaTeX's message is the clearer of the two.
  if (katexError && !katexError.ok && infoRoute(info) !== "tex") return katexError.context || katexError.message ? katexError : out;
  return out;
}
