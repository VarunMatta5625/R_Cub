import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { api, attachmentUrl } from "./api";
import { renderBlock, renderInlineMath, loadKatex, type Shown } from "../latex/render";
import { scanFormats, scanLatex, COLOR_LETTERS, type FormatMark } from "./ext";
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
  const names = [...new Set([...text.matchAll(IMG)].map((m) => m[1]))];
  const map = new Map<string, string>();
  await Promise.all(names.map(async (n) => map.set(n, mode === "data" ? await toDataUrl(n).catch(() => attachmentUrl(n)) : attachmentUrl(n))));
  return text.replace(IMG, (_, n) => `](${map.get(n)})`);
}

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

/** <:text:><y> and friends become real HTML elements; the text between stays markdown. */
function formatsToHtml(text: string): string {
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

export async function renderHtml(body: string, mode: "data" | "url"): Promise<string> {
  // LaTeX is rendered first and swapped in after markdown, so marked never sees TeX source.
  const spans = scanLatex(body).filter((s) => s.closed);
  const slots: { html: string; block: boolean }[] = [];
  let text = "";
  let last = 0;
  if (spans.length) await loadKatex();
  for (const s of spans) {
    text += body.slice(last, s.from);
    last = s.to;
    let shown: Shown;
    if (s.block || s.kind === "display") shown = await renderBlock(s.src, s.kind === "block" ? s.info : "math", { mathml: true });
    else shown = renderInlineMath(s.src, false, { mathml: true })!;
    let html = shownHtml(shown, !s.block);
    if (shown.ok && shown.kind === "svg" && mode === "data") html = await embedTexFonts(html);
    slots.push({ html, block: s.block || s.kind === "display" });
    text += `LATEXSLOT${slots.length - 1}SLOT`;
  }
  text = formatsToHtml(text + body.slice(last));
  text = await resolveImages(text, mode);
  // `![photo|300](...)` carries a width; markdown has no syntax for one, so it becomes an <img> tag.
  text = text.replace(/!\[([^\]\n]*)\|(\d{2,4})\]\(([^)\s]+)\)/g, (_, alt, w, url) => `<img src="${url}" alt="${esc(alt)}" width="${w}">`);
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
  const html = await marked.parse(text, { gfm: true, breaks: true });
  const clean = DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|att|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i });
  return clean
    .replace(/<p>\s*LATEXSLOT(\d+)SLOT\s*<\/p>/g, (_m, i: string) => `<div class="latex-block">${slots[+i].html}</div>`)
    .replace(/LATEXSLOT(\d+)SLOT/g, (_m, i: string) => (slots[+i].block ? `<div class="latex-block">${slots[+i].html}</div>` : `<span class="latex-inline">${slots[+i].html}</span>`));
}

const PALETTE: Record<string, string> = { y: "#FFCC00", o: "#FF9500", r: "#FF3B30", p: "#FF2D55", u: "#AF52DE", b: "#007AFF", c: "#32ADE6", g: "#34C759", n: "#A2845E", k: "#8E8E93" };
const FORMAT_PAGE_CSS = [...COLOR_LETTERS]
  .flatMap((c) => [1, 2, 3].map((s) => {
    const a = [28, 48, 78][s - 1];
    const fg = s === 2 ? PALETTE[c] : `color-mix(in srgb,${PALETTE[c]} ${s === 1 ? 58 : 68}%,${s === 1 ? "#fff" : "#000"})`;
    return `.fmt-hl.fmt-c-${c}${s}{background:color-mix(in srgb,${PALETTE[c]} ${a}%,transparent)}.fmt-fg.fmt-c-${c}${s}{color:${fg}}.fmt-ul.fmt-c-${c}${s}{text-decoration-color:${fg}}`;
  }))
  .join("");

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
  .fmt-hl{border-radius:3px;padding:0 1px}${FORMAT_PAGE_CSS}`;

const safeName = (t: string) => t.replace(/[\\/:*?"<>|]/g, "-").trim().slice(0, 80) || "Untitled";

export async function exportMarkdown(title: string, body: string): Promise<boolean> {
  const path = await save({ defaultPath: `${safeName(title)}.md`, filters: [{ name: "Markdown", extensions: ["md"] }] });
  if (!path) return false;
  await api.writeTextFile(path, await resolveImages(body, "data"));
  return true;
}

export async function exportHtml(title: string, body: string): Promise<boolean> {
  const path = await save({ defaultPath: `${safeName(title)}.html`, filters: [{ name: "HTML", extensions: ["html"] }] });
  if (!path) return false;
  const html = await renderHtml(body, "data");
  await api.writeTextFile(path, `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body>${html}</body></html>`);
  return true;
}

/** PDF: renders into #print-root and opens the system print sheet (Save as PDF). */
export async function printNote(body: string): Promise<void> {
  const root = document.getElementById("print-root")!;
  root.innerHTML = await renderHtml(body, "url");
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
