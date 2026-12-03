// One line of markdown as HTML, for places that show it outside the editor's own text: table cells
// and footnote cards.

import { loadKatex, renderInlineMath } from "../latex/render";
import { scanFormats, scanLatex, type FormatMark } from "./ext";

const FORMAT_HTML: Record<FormatMark, [string, string]> = {
  ":": ["span", "fmt-hl"],
  ";": ["span", "fmt-fg"],
  "+": ["span", "fmt-ul"],
  "^": ["sup", ""],
  ",": ["sub", ""],
  "?": ["span", "fmt-spoiler"],
  "=": ["kbd", ""],
  "!": ["span", "fmt-sc"],
};

/** `<:text:><y>` and friends become real HTML elements; the text between stays markdown. */
export function formatsToHtml(text: string): string {
  const edits: [number, number, string][] = [];
  for (const f of scanFormats(text)) {
    const [tag, base] = FORMAT_HTML[f.mark];
    const cls = [base, f.color && "fmt-c-" + f.color].filter(Boolean).join(" ");
    edits.push([f.open[0], f.open[1], `<${tag}${cls ? ` class="${cls}"` : ""}>`], [f.close[0], f.close[1], `</${tag}>`]);
  }
  edits.sort((a, b) => b[0] - a[0]);
  for (const [from, to, html] of edits) text = text.slice(0, from) + html + text.slice(to);
  return text;
}

type Tools = { parse: (s: string) => string; clean: (s: string) => string };
let tools: Tools | null = null;
let loading: Promise<void> | null = null;

export const inlineReady = () => tools !== null;
export function loadInline(): Promise<void> {
  loading ??= Promise.all([import("marked"), import("dompurify"), loadKatex()]).then(([{ marked }, { default: DOMPurify }]) => {
    tools = {
      parse: (s) => marked.parseInline(s, { gfm: true, breaks: true, async: false }),
      clean: (s) => DOMPurify.sanitize(s),
    };
  });
  return loading;
}

/** Fills an element with the rendered line; plain text until `loadInline` has finished. */
export function fillInline(el: HTMLElement, markdown: string) {
  if (!tools) {
    el.textContent = markdown;
    return;
  }
  // Mathematics is set aside first so that markdown never reads TeX.
  const math: string[] = [];
  let text = "";
  let last = 0;
  for (const s of scanLatex(markdown).filter((x) => x.closed && x.kind !== "block")) {
    const shown = renderInlineMath(s.src, s.kind === "display");
    if (!shown?.ok) continue;
    text += markdown.slice(last, s.from) + `CUBMATH${math.length}END`;
    math.push(shown.html);
    last = s.to;
  }
  text += markdown.slice(last);
  // Pictures are left as their words; a cell or a card is not the place to load files.
  text = text.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1");
  const html = tools.clean(tools.parse(formatsToHtml(text)));
  el.innerHTML = html.replace(/CUBMATH(\d+)END/g, (_m, i: string) => math[+i]);
}
