// PDF.js, loaded only when a note actually shows a PDF. Documents are read on the main thread from the
// att:// scheme (which decrypts locked notes' files) and cached while the app runs.

import type { PDFDocumentProxy, PageViewport } from "pdfjs-dist";
import { attachmentUrl } from "./api";

type PdfJs = typeof import("pdfjs-dist");
let loading: Promise<PdfJs> | null = null;

export function pdfjs(): Promise<PdfJs> {
  // The legacy build runs on the older WebKit of macOS 12 and 13.
  return (loading ??= (async () => {
    const [lib, worker] = await Promise.all([
      import("pdfjs-dist/legacy/build/pdf.mjs") as Promise<PdfJs>,
      import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
    ]);
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })());
}

const MAX_CACHED = 6;
const docs = new Map<string, Promise<PDFDocumentProxy>>();
/** Height / width of pages already seen, so a page's space can be reserved before it is drawn. */
const shapes = new Map<string, number>();

export const pageShape = (name: string, page: number) => shapes.get(name + "#" + page) ?? shapes.get(name + "#1") ?? 1.3;

export function loadPdf(name: string): Promise<PDFDocumentProxy> {
  let doc = docs.get(name);
  if (doc) {
    docs.delete(name); // most recently used goes last
    docs.set(name, doc);
    return doc;
  }
  doc = (async () => {
    const [lib, response] = await Promise.all([pdfjs(), fetch(attachmentUrl(name))]);
    if (!response.ok) throw new Error("The PDF is missing, or its note is locked");
    const data = new Uint8Array(await response.arrayBuffer());
    const base = new URL("/pdfjs/", location.href).href;
    return lib.getDocument({ data, cMapUrl: base + "cmaps/", cMapPacked: true, standardFontDataUrl: base + "standard_fonts/", wasmUrl: base + "wasm/", iccUrl: base + "iccs/" }).promise;
  })();
  docs.set(name, doc);
  doc.catch(() => docs.delete(name));
  for (const [old, d] of docs) {
    if (docs.size <= MAX_CACHED) break;
    docs.delete(old);
    void d.then((x) => x.loadingTask.destroy()).catch(() => {});
  }
  return doc;
}

/** Drops decrypted documents of locked notes from memory. */
export function forgetSealedPdfs() {
  for (const [name, d] of docs) {
    if (!name.endsWith(".enc")) continue;
    docs.delete(name);
    void d.then((x) => x.loadingTask.destroy()).catch(() => {});
  }
}

/** Draws one page `width` CSS pixels wide. */
export async function renderPage(name: string, pageNo: number, width: number): Promise<{ canvas: HTMLCanvasElement; viewport: PageViewport }> {
  const doc = await loadPdf(name);
  if (pageNo < 1 || pageNo > doc.numPages) throw new Error(`There is no page ${pageNo}; the PDF has ${doc.numPages}`);
  const page = await doc.getPage(pageNo);
  const base = page.getViewport({ scale: 1 });
  shapes.set(name + "#" + pageNo, base.height / base.width);
  const viewport = page.getViewport({ scale: width / base.width });
  // Capped, so a large page zoomed far in cannot ask for a canvas WebKit refuses to make.
  const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(16_000_000 / (viewport.width * viewport.height)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = viewport.width + "px";
  canvas.style.height = viewport.height + "px";
  await page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
  return { canvas, viewport };
}

/** Calls `draw` once, when the element first comes near the screen. */
export function whenVisible(el: Element, draw: () => void): () => void {
  const seen = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      draw();
    },
    { rootMargin: "600px" },
  );
  seen.observe(el);
  return () => seen.disconnect();
}
