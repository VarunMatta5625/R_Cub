import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { api, attachmentUrl } from "./api";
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

export async function renderHtml(body: string, mode: "data" | "url"): Promise<string> {
  let text = await resolveImages(body, mode);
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
  return DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|att|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i });
}

const PAGE_CSS = `
  body{font:16px/1.65 -apple-system,system-ui,sans-serif;max-width:720px;margin:48px auto;padding:0 24px;color:#222}
  h1,h2,h3{line-height:1.25} img{max-width:100%} blockquote{margin:0;padding-left:1em;border-left:3px solid #ccc;color:#555}
  code,pre{font-family:ui-monospace,Menlo,monospace;font-size:.9em;background:#f4f4f5;border-radius:4px}
  code{padding:.1em .3em} pre{padding:12px;overflow:auto} pre code{background:none;padding:0}
  table{border-collapse:collapse} td,th{border:1px solid #ddd;padding:6px 10px}
  .tag{color:#c0392b} .wikilink{text-decoration:underline dotted}
  li:has(> input[type=checkbox]){list-style:none;margin-left:-1.2em}`;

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
