import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { api, attachmentUrl } from "./api";
import { calloutHtml } from "./callouts";
import { calculate, findCalcBlocks, loadCalc, type CalcBlock } from "./calc";
import { findPlotBlocks, plotHtml } from "./plot";
import { calcOptions } from "./settings";
import { renderBlock, renderInlineMath, loadKatex, type Shown } from "../latex/render";
import { figureHtml } from "./captions";
import { cutSection, embedSource, findEmbeds, resolveLink } from "./embeds";
import { formatsToHtml } from "./inline";
import { exportFootnotes } from "./footnotes";
import { maskCodeAndLatex, scanLatex, COLOR_LETTERS, type LatexSpan } from "./ext";
import { drawCanvas, loadMarks, shapesFor } from "./marks";
import { loadPdf, renderPage } from "./pdf";
import { isPdfName, parsePdfRef } from "./pdfEmbed";
import { numberEquations, refText, type Ref } from "../latex/equations";
import { scan } from "./parse";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const IMG = /\]\(att:([A-Za-z0-9.-]+)\)/g;

async function toDataUrl(name: string): Promise<string> {
  const blob = await (await fetch(attachmentUrl(name))).blob();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Replaces `att:NAME` image references: with data: URIs (portable files) or att:// URLs (live webview). */
async function resolveImages(text: string, mode: "data" | "url"): Promise<string> {
  // PDFs are never inlined whole; their embeds are drawn as page pictures.
  const names = [...new Set([...text.matchAll(IMG)].map((m) => m[1]))].filter((n) => !isPdfName(n));
  const map = new Map<string, string>();
  await Promise.all(names.map(async (n) => map.set(n, mode === "data" ? await toDataUrl(n).catch(() => attachmentUrl(n)) : attachmentUrl(n))));
  return text.replace(IMG, (all, n) => (map.has(n) ? `](${map.get(n)})` : all));
}

const PDF_EMBED = /!\[[^\]\n]*\]\(att:[A-Za-z0-9.-]+\.pdf(?:\.enc)?(?:#[^)\s]*)?\)/gi;

/** The pages a PDF embed shows, drawn with their annotations as pictures. */
async function pdfHtml(markdown: string): Promise<string> {
  const [, title, url] = markdown.match(/^!\[([^\]]*)\]\(([^)]*)\)$/)!;
  const ref = parsePdfRef(url)!;
  const style = ref.width ? ` style="width:${ref.width}px"` : "";
  try {
    const marks = await loadMarks(ref.name);
    const pages = ref.pages ?? Array.from({ length: (await loadPdf(ref.name)).numPages }, (_, i) => i + 1);
    const pictures: string[] = [];
    for (const n of pages) {
      const { canvas, viewport } = await renderPage(ref.name, n, 700);
      drawCanvas(canvas, shapesFor(marks, n, viewport), canvas.width / viewport.width);
      pictures.push(`<img src="${canvas.toDataURL("image/png")}" alt="${esc(title)}, page ${n}">`);
    }
    return `<div class="pdf-embed pdf-${ref.view}"${style}>${pictures.join("")}</div>`;
  } catch (e) {
    return `<p class="latex-err">PDF “${esc(title)}” could not be drawn: ${esc(String((e as Error)?.message ?? e))}</p>`;
  }
}

/** Fonts a TeX figure uses, embedded so an exported file shows the same glyphs anywhere. */
async function embedTexFonts(svg: string): Promise<string> {
  const names = [...new Set([...svg.matchAll(/font-family="([a-z0-9]+)"/g)].map((m) => m[1]))];
  const faces = await Promise.all(
    names.map(async (n) => {
      try {
        const buf = new Uint8Array(await (await fetch(`/tex/fonts/${n}.woff2`)).arrayBuffer());
        let bin = "";
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return `@font-face{font-family:${n};src:url(data:font/woff2;base64,${btoa(bin)}) format("woff2")}`;
      } catch {
        return "";
      }
    }),
  );
  return svg.replace(/(<svg\b[^>]*>)/, `$1<style>${faces.join("")}</style>`);
}

function shownHtml(s: Shown, inline: boolean): string {
  if (s.ok) return s.html;
  const tag = inline ? "span" : "div";
  return `<${tag} class="latex-err">LaTeX error: ${esc(s.message)}${s.context ? ` <code>${esc(s.context)}</code>` : ""}</${tag}>`;
}

/** Where an embed sits: the notes already open around it, and what to do with each note it shows. */
export interface Nesting {
  seen: Set<string>;
  depth: number;
  /** Told about every embed target, so a view can notice when one of them changes. */
  onTarget?: (target: string) => void;
}
const MAX_DEPTH = 3;
let embeds = 0;

/** One `![[…]]`: the note or section it names, read-only. A locked note is never shown. */
export async function embedHtml(target: string, mode: "data" | "url", nesting: Nesting): Promise<string> {
  nesting.onTarget?.(target);
  const attr = esc(target).replace(/"/g, "&quot;");
  const box = (title: string, inner: string) => `<div class="note-embed" data-target="${attr}"><div class="embed-title">${esc(title)}</div><div class="embed-body">${inner}</div></div>`;
  const refuse = (title: string, why: string) => box(title, `<p class="embed-missing">${esc(why)}</p>`);
  const found = await resolveLink(target, api.findByTitle);
  if (!found) return refuse(target, "No note has this title.");
  const summary = await api.summary(found.id);
  const name = found.section ? `${summary.title} › ${found.section}` : summary.title;
  if (summary.locked) return refuse(name, "This note is locked, so it is not shown.");
  const key = `${found.id}#${found.section.toLowerCase()}`;
  if (nesting.seen.has(key)) return refuse(name, "Already shown around this point.");
  if (nesting.depth >= MAX_DEPTH) return refuse(name, "Too many embeds inside one another.");
  const note = await api.get(found.id);
  if (note.locked) return refuse(name, "This note is locked, so it is not shown.");
  const source = embedSource(note.body, found.section);
  if (source === null) return refuse(name, "This note has no such heading.");
  const html = await renderHtml(source, mode, { ...nesting, seen: new Set([...nesting.seen, key]), depth: nesting.depth + 1 });
  // Footnote and equation anchors are numbered per note, so each embed gets its own.
  const prefix = `x${++embeds}-`;
  return box(name, cutSection(html).replace(/(id="|href="#)(?=fn|eq-)/g, `$1${prefix}`));
}

export async function renderHtml(source: string, mode: "data" | "url", nesting: Nesting = { seen: new Set(), depth: 0 }): Promise<string> {
  const notes = exportFootnotes(source);
  const body = notes.body;
  // LaTeX is rendered first and swapped in after markdown, so marked never sees TeX source.
  const all = scanLatex(body);
  const spans = all.filter((s) => s.closed);
  const eq = numberEquations(body, all);
  const anchor = (label: string) => "eq-" + label.replace(/[^A-Za-z0-9_-]/g, "-");
  const slots: { html: string; block: boolean; ids: string[] }[] = [];
  // Equations, references and figure numbers, in the order they appear.
  const calc = findCalcBlocks(body);
  const plots = findPlotBlocks(body);
  if (calc.length || plots.length) await loadCalc();
  const worked = calc.length ? calculate(calc.map((b) => b.src), calcOptions()) : [];
  type Piece = { from: number; to: number; span: LatexSpan | null; ref: Ref | null; html: string; calc?: number; plot?: CalcBlock };
  const targets: string[] = [];
  const pieces: Piece[] = [
    ...spans.map((s) => ({ from: s.from, to: s.to, span: s, ref: null, html: "" })),
    ...eq.refs.map((r) => ({ from: r.from, to: r.to, span: null, ref: r, html: "" })),
    ...calc.map((b, i) => ({ from: b.from, to: b.to, span: null, ref: null, html: "", calc: i })),
    ...plots.map((p) => ({ from: p.from, to: p.to, span: null, ref: null, html: "", plot: p })),
    ...findEmbeds(body, all).map((e) => ({ from: e.from, to: e.to, span: null, ref: null, html: `\n\nEMBEDSLOT${targets.push(e.target) - 1}SLOT\n\n` })),
    ...eq.captions.flatMap((c) =>
      c.label
        ? [
            { from: c.textFrom, to: c.textFrom, span: null, ref: null, html: `<span id="${anchor(c.label.name)}"></span>Figure ${c.number}: ` },
            { from: c.label.from, to: c.label.to, span: null, ref: null, html: "" },
          ]
        : [],
    ),
  ].sort((a, b) => a.from - b.from || a.to - b.to);
  let text = "";
  let last = 0;
  if (spans.length || calc.length) await loadKatex();
  for (const { from, to, span: s, ref, html: plain, calc: block, plot } of pieces) {
    // A formula inside something already replaced was handled with it.
    if (from < last) continue;
    text += body.slice(last, from);
    last = to;
    if (ref) {
      const label = eq.labels.get(ref.label);
      text += label ? `<a class="eqref" href="#${anchor(ref.label)}">${esc(refText(label, ref.parens))}</a>` : refText(label, ref.parens);
      continue;
    }
    if (plot) {
      // A plot sees the names of the calculator blocks above it.
      const above = calc.filter((c) => c.to < plot.from).length;
      slots.push({ html: plotHtml(plot.src, above ? worked[above - 1].vars : undefined), block: true, ids: [] });
      text += `\n\nLATEXSLOT${slots.length - 1}SLOT\n\n`;
      continue;
    }
    if (block !== undefined) {
      const { tex, messages } = worked[block];
      const warn = messages.length ? `<div class="latex-err">${messages.map(esc).join("<br>")}</div>` : "";
      slots.push({ html: shownHtml(await renderBlock(tex, "math", { mathml: true }), false) + warn, block: true, ids: [] });
      text += `\n\nLATEXSLOT${slots.length - 1}SLOT\n\n`;
      continue;
    }
    if (!s) {
      text += plain;
      continue;
    }
    let shown: Shown;
    if (s.block || s.kind === "display") shown = await renderBlock(eq.src(s), s.kind === "block" ? s.info : "math", { mathml: true });
    else shown = renderInlineMath(eq.src(s), false, { mathml: true })!;
    let html = shownHtml(shown, !s.block);
    if (shown.ok && shown.kind === "svg" && mode === "data") html = await embedTexFonts(html);
    const ids = [...eq.labels].filter(([, v]) => v.span === s).map(([name]) => anchor(name));
    slots.push({ html, block: s.block || s.kind === "display", ids });
    text += `LATEXSLOT${slots.length - 1}SLOT`;
  }
  text += body.slice(last);
  // PDF embeds become pictures of their pages; they are drawn one at a time, after the markdown.
  const pdfs: string[] = [];
  const embeds = [...maskCodeAndLatex(text, scanLatex(text)).matchAll(PDF_EMBED)];
  for (const m of embeds.reverse()) {
    pdfs.push(text.slice(m.index, m.index + m[0].length));
    text = text.slice(0, m.index) + `PDFSLOT${pdfs.length - 1}SLOT` + text.slice(m.index + m[0].length);
  }
  text = formatsToHtml(text);
  text = await resolveImages(text, mode);
  // `![photo|300](...)` carries a width; markdown has no syntax for one, so it travels as the title and
  // becomes an attribute below. An <img> tag here would start an HTML block and swallow a caption.
  text = text.replace(/!\[([^\]\n]*)\|(\d{2,4})\]\(([^)\s]+)\)/g, (_, alt, w, url) => `![${alt}](${url} "cub-width-${w}")`);
  const tokens = scan(text);
  for (const t of tokens.reverse()) {
    const raw = text.slice(t.from, t.to);
    const html =
      t.kind === "tag"
        ? `<span class="tag">${esc(raw)}</span>`
        : `<span class="wikilink">${esc(raw.slice(2, -2).split("|").pop()!.trim())}</span>`;
    text = text.slice(0, t.from) + html + text.slice(t.to);
  }
  // Loaded on first export/print only; keeps the markdown renderer out of the startup bundle.
  const [{ marked }, { default: DOMPurify }] = await Promise.all([import("marked"), import("dompurify")]);
  const html = (await marked.parse(text, { gfm: true, breaks: true })).replace(/ title="cub-width-(\d+)"/g, ' width="$1"');
  const clean = DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|att|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i });
  const drawn: string[] = [];
  for (const source of pdfs) drawn.push(await pdfHtml(source));
  const shownNotes: string[] = [];
  for (const target of targets) shownNotes.push(await embedHtml(target, mode, nesting));
  const block = (i: number) => `<div class="latex-block">${slots[i].ids.map((id) => `<span id="${id}"></span>`).join("")}${slots[i].html}</div>`;
  return notes
    .finish(figureHtml(calloutHtml(clean)))
    .replace(/<p>\s*EMBEDSLOT(\d+)SLOT\s*<\/p>/g, (m, i: string) => shownNotes[+i] ?? m)
    .replace(/<p>\s*PDFSLOT(\d+)SLOT\s*<\/p>/g, (_m, i: string) => drawn[+i])
    .replace(/PDFSLOT(\d+)SLOT/g, (_m, i: string) => drawn[+i])
    .replace(/<p>\s*LATEXSLOT(\d+)SLOT\s*<\/p>/g, (_m, i: string) => block(+i))
    .replace(/LATEXSLOT(\d+)SLOT/g, (_m, i: string) => (slots[+i].block ? block(+i) : `<span class="latex-inline">${slots[+i].html}</span>`));
}

const PALETTE: Record<string, string> = { y: "#FFCC00", o: "#FF9500", r: "#FF3B30", p: "#FF2D55", u: "#AF52DE", b: "#007AFF", c: "#32ADE6", g: "#34C759", n: "#A2845E", k: "#8E8E93" };
const FORMAT_PAGE_CSS = [...COLOR_LETTERS]
  .flatMap((c) => [1, 2, 3].map((s) => {
    const a = [28, 48, 78][s - 1];
    const fg = s === 2 ? PALETTE[c] : `color-mix(in srgb,${PALETTE[c]} ${s === 1 ? 58 : 68}%,${s === 1 ? "#fff" : "#000"})`;
    return `.fmt-hl.fmt-c-${c}${s}{background:color-mix(in srgb,${PALETTE[c]} ${a}%,transparent)}.fmt-fg.fmt-c-${c}${s}{color:${fg}}.fmt-ul.fmt-c-${c}${s}{text-decoration-color:${fg}}`;
  }))
  .join("");

/** Looks of callouts, figures, footnotes and aligned working; shared by exported pages, printing and embeds. */
export const BLOCK_CSS = `
  .plot-svg{display:block;margin:0 auto;width:100%;max-width:640px;height:auto;font:11px system-ui,sans-serif} .plot-svg text{fill:#555} .plot-grid{stroke:#e8e8ec} .plot-axis{stroke:#999} .plot-frame{fill:none;stroke:#bbb} .plot-legend{fill:#fff;opacity:.88} .plot-curve{fill:none;stroke-width:2;stroke-linejoin:round;stroke-linecap:round} .plot-values{text-align:center;font-size:.85em;color:#666}
  .plot-c0{stroke:#2f6fdb} .plot-c1{stroke:#d9480f} .plot-c2{stroke:#1f9d55} .plot-c3{stroke:#8b5cf6} .plot-c4{stroke:#d6336c} .plot-c5{stroke:#0d9488}
  .note-embed{border-left:3px solid #bbb;padding:2px 0 2px 14px;margin:1em 0} .embed-title{font-weight:700;font-size:.9em;opacity:.7} .embed-missing{opacity:.7;font-style:italic}
  blockquote.callout{border-left-color:var(--c,#007aff);background:color-mix(in srgb,var(--c,#007aff) 9%,transparent);border-radius:6px;padding:6px 14px;margin:1em 0;color:inherit}
  .callout-title{font-weight:700;color:var(--c,#007aff);margin:.3em 0} .callout-tip{--c:#1f9d55} .callout-warning{--c:#d97706} .callout-definition{--c:#8b5cf6} .callout-theorem{--c:#d6336c} .callout-example{--c:#0d9488}
  .footnotes{font-size:.9em;color:#555;margin-top:2em} .footnotes li p{display:inline;margin:0} .fn-back{text-decoration:none}
  figure{margin:1em 0} figcaption{font-size:.9em;color:#666;margin-top:4px}
  .fn-ref{line-height:0} mtable[columnalign^="right left"]>mtr>mtd:nth-child(odd){text-align:right} mtable[columnalign^="right left"]>mtr>mtd:nth-child(even){text-align:left}`;

/** What embeds in the editor need besides the app's own styles, kept to the embeds themselves. */
export const fragmentCss = () =>
  BLOCK_CSS.replace(/(^|\})(\s*)([^{}]+)\{/g, (_m, close: string, space: string, selectors: string) => `${close}${space}${selectors.split(",").map((s) => ".cm-embed " + s.trim()).join(",")}{`);

const PAGE_CSS = `
  body{font:16px/1.65 -apple-system,system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 24px;color:#222}
  h1,h2,h3{line-height:1.25} img{max-width:100%} blockquote{margin:0;padding-left:1em;border-left:3px solid #ccc;color:#555}
  code,pre{font-family:ui-monospace,Menlo,monospace;font-size:.9em;background:#f4f4f5;border-radius:4px}
  code{padding:.1em .3em} pre{padding:12px;overflow:auto} pre code{background:none;padding:0}
  table{border-collapse:collapse} td,th{border:1px solid #ddd;padding:6px 10px}
  .tag{color:#c0392b} .wikilink{text-decoration:underline dotted}
  li:has(> input[type=checkbox]){list-style:none;margin-left:-1.2em}
  .latex-block{text-align:center;margin:1em 0;overflow-x:auto} .latex-block svg{max-width:100%;height:auto} .latex-err{color:#d92d20}
  .fmt-ul{text-decoration:underline} .fmt-sc{font-variant:small-caps} .fmt-spoiler{background:#222;color:#222} .fmt-spoiler:hover{color:#fff}
  kbd{font:.85em ui-monospace,Menlo,monospace;border:1px solid #ccc;border-bottom-width:2px;border-radius:5px;padding:0 5px;background:#f4f4f5}
  .pdf-embed img{display:block;width:100%;margin:0 0 8px;border:1px solid #ddd;break-inside:avoid}
  .pdf-wrap-left,.pdf-side{float:left;width:46%;max-width:100%;margin:4px 18px 8px 0} .pdf-wrap-right{float:right;width:46%;max-width:100%;margin:4px 0 8px 18px}
  .pdf-side+p+*,.pdf-side+:not(p){clear:both}
  .fmt-hl{border-radius:3px;padding:0 1px}${FORMAT_PAGE_CSS}${BLOCK_CSS}`;

const safeName = (t: string) => t.replace(/[\\/:*?"<>|]/g, "-").trim().slice(0, 80) || "Untitled";

export async function exportMarkdown(title: string, body: string): Promise<boolean> {
  const path = await save({ defaultPath: `${safeName(title)}.md`, filters: [{ name: "Markdown", extensions: ["md"] }] });
  if (!path) return false;
  await api.writeTextFile(path, await resolveImages(body, "data"));
  return true;
}

/** The note being exported counts as already shown, so one that embeds itself stops at once. */
const around = (id?: string): Nesting => ({ seen: new Set(id ? [`${id}#`] : []), depth: 0 });

export async function exportHtml(title: string, body: string, id?: string): Promise<boolean> {
  const path = await save({ defaultPath: `${safeName(title)}.html`, filters: [{ name: "HTML", extensions: ["html"] }] });
  if (!path) return false;
  const html = await renderHtml(body, "data", around(id));
  await api.writeTextFile(path, `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${html}</body></html>`);
  return true;
}

/** PDF: renders into #print-root and opens the system print sheet (Save as PDF). */
export async function printNote(body: string, id?: string): Promise<void> {
  const root = document.getElementById("print-root")!;
  root.innerHTML = `<style>${BLOCK_CSS}</style>` + (await renderHtml(body, "url", around(id)));
  document.body.classList.add("printing");
  // Images load asynchronously; give them a beat so they land in the PDF.
  await Promise.all([...root.querySelectorAll("img")].map((i) => (i.complete ? null : new Promise((r) => (i.onload = i.onerror = r)))));
  try {
    // WKWebView ignores window.print(); the native call opens the system print sheet (with "Save as PDF").
    await invoke("print_page");
  } finally {
    document.body.classList.remove("printing");
    root.innerHTML = "";
  }
}
