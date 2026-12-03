// How a note refers to a PDF: ![Lecture 3](att:NAME.pdf#pages=2,5-7&view=wrap-left&w=320)

export const PDF_VIEWS = [
  ["full", "Full width"],
  ["wrap-left", "Text wraps, page left"],
  ["wrap-right", "Text wraps, page right"],
  ["side", "Side by side"],
] as const;
export type PdfView = (typeof PDF_VIEWS)[number][0];

export interface PdfRef {
  /** Attachment file name. */
  name: string;
  /** Pages shown, in order (1-based); null for all of them. */
  pages: number[] | null;
  view: PdfView;
  /** Page width in pixels, or null for the layout's default. */
  width: number | null;
  /** Page a link points at (`#page=4`). */
  page: number | null;
}

export const isPdfName = (name: string) => /\.pdf(\.enc)?$/i.test(name);
const MAX_PAGES = 2000;

/** "2, 5-7" is [2, 5, 6, 7]. Order is kept, repeats and nonsense are dropped. */
export function parsePages(text: string, count = MAX_PAGES): number[] {
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!m) continue;
    const from = +m[1];
    const to = m[2] ? +m[2] : from;
    const step = to < from ? -1 : 1;
    for (let p = from; out.size < MAX_PAGES; p += step) {
      if (p >= 1 && p <= count) out.add(p);
      if (p === to || (step > 0 && p > count)) break;
    }
  }
  return [...out];
}

export function formatPages(pages: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; ) {
    let j = i;
    while (pages[j + 1] === pages[j] + 1) j++;
    parts.push(j > i + 1 ? `${pages[i]}-${pages[j]}` : pages.slice(i, j + 1).join(","));
    i = j + 1;
  }
  return parts.join(",");
}

export function parsePdfRef(url: string): PdfRef | null {
  const m = url.match(/^att:([A-Za-z0-9.-]+)(?:#(.*))?$/);
  if (!m || !isPdfName(m[1])) return null;
  const params = new URLSearchParams(m[2] ?? "");
  const pages = parsePages(params.get("pages") ?? "");
  const view = PDF_VIEWS.find(([v]) => v === params.get("view"))?.[0] ?? "full";
  const width = Number(params.get("w"));
  const page = Number(params.get("page"));
  return {
    name: m[1],
    pages: pages.length ? pages : null,
    view,
    width: width >= 80 && width <= 2000 ? Math.round(width) : null,
    page: Number.isInteger(page) && page >= 1 ? page : null,
  };
}

export function pdfUrl(r: Partial<PdfRef> & { name: string }): string {
  const params = [
    r.page && `page=${r.page}`,
    r.pages?.length && `pages=${formatPages(r.pages)}`,
    r.view && r.view !== "full" && `view=${r.view}`,
    r.width && `w=${Math.round(r.width)}`,
  ].filter(Boolean);
  return "att:" + r.name + (params.length ? "#" + params.join("&") : "");
}

/** A file name made safe to use as link text. */
export const pdfTitle = (file: string) => file.replace(/\.pdf$/i, "").replace(/[[\]|\n\r]+/g, " ").trim() || "PDF";
