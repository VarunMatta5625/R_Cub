// Footnotes: `[^name]` in the text and `[^name]: words` on a line of its own, optionally continued
// on indented lines. Numbers follow the order of first mention, whatever the names are.

import { maskCodeAndLatex, scanLatex, type LatexSpan } from "./ext";

const REF = /\[\^([^\]\s]+)\]/g;
const DEF = /^\[\^([^\]\s]+)\]:[ \t]*/;
const CONTINUED = /^(?: {2,}|\t)\S/;

export interface FootnoteRef {
  from: number;
  to: number;
  name: string;
  number: number;
}
export interface FootnoteDef {
  name: string;
  /** Start of the definition's first line, and end of its marker `[^name]: `. */
  from: number;
  textFrom: number;
  /** End of its last line. */
  to: number;
  text: string;
  /** Number of the mentions of it, or null if nothing mentions it. */
  number: number | null;
}
export interface Footnotes {
  refs: FootnoteRef[];
  defs: FootnoteDef[];
}

const NONE: Footnotes = { refs: [], defs: [] };

export function scanFootnotes(text: string, spans?: LatexSpan[]): Footnotes {
  if (!text.includes("[^")) return NONE;
  // Code and mathematics are blanked: `a[^1]` in either is not a footnote.
  const masked = maskCodeAndLatex(text, spans ?? scanLatex(text)).split("\n");
  const lines = text.split("\n");
  const defs: FootnoteDef[] = [];
  const mentions: Omit<FootnoteRef, "number">[] = [];
  const mention = (line: string, offset: number, skip: number) => {
    for (const m of line.slice(skip).matchAll(REF)) mentions.push({ from: offset + skip + m.index, to: offset + skip + m.index + m[0].length, name: m[1] });
  };
  let offset = 0;
  let open: FootnoteDef | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const def = DEF.exec(masked[i]);
    if (def) {
      open = { name: def[1], from: offset, textFrom: offset + def[0].length, to: offset + line.length, text: line.slice(def[0].length), number: null };
      if (!defs.some((d) => d.name === open!.name)) defs.push(open);
      mention(masked[i], offset, def[0].length);
    } else {
      if (open && CONTINUED.test(line)) {
        open.to = offset + line.length;
        open.text += "\n" + line.trim();
      } else open = null;
      mention(masked[i], offset, 0);
    }
    offset += line.length + 1;
  }
  const numbers = new Map<string, number>();
  const refs = mentions.map((r) => {
    if (!numbers.has(r.name)) numbers.set(r.name, numbers.size + 1);
    return { ...r, number: numbers.get(r.name)! };
  });
  for (const d of defs) d.number = numbers.get(d.name) ?? null;
  return { refs, defs };
}

/** The first number not already used as a footnote name. */
export function nextFootnoteName(text: string): string {
  const used = new Set([...text.matchAll(REF)].map((m) => m[1]));
  let n = 1;
  while (used.has(String(n))) n++;
  return String(n);
}

const slot = (kind: string, ...ids: number[]) => `CUBFN${kind}${ids.join("X")}END`;

/**
 * Prepares footnotes for the markdown renderer, which would otherwise read a definition as a link
 * target and drop it. Mentions become placeholders and definitions move to the end, where they are
 * rendered like any other text; `finish` turns the placeholders into the final HTML.
 */
export function exportFootnotes(body: string): { body: string; finish: (html: string) => string } {
  const { refs, defs } = scanFootnotes(body);
  const known = new Map(defs.map((d) => [d.name, d]));
  const used = refs.filter((r) => known.has(r.name));
  if (!used.length) return { body, finish: (html) => html };
  const seen = new Map<number, number>();
  const marked = used.map((r) => {
    const nth = (seen.get(r.number) ?? 0) + 1;
    seen.set(r.number, nth);
    return { ...r, nth };
  });
  /** A stretch of the original text with its mentions swapped for placeholders. */
  const swap = (from: number, to: number) => {
    let out = "";
    let last = from;
    for (const r of marked) {
      if (r.from < from || r.to > to) continue;
      out += body.slice(last, r.from) + slot("R", r.number, r.nth);
      last = r.to;
    }
    return out + body.slice(last, to);
  };
  let main = "";
  let last = 0;
  for (const d of defs) {
    main += swap(last, d.from);
    last = Math.min(body.length, d.to + 1);
  }
  main += swap(last, body.length);
  const listed = defs.filter((d) => d.number !== null).sort((a, b) => a.number! - b.number!);
  const tail = listed.map((d) => `\n\n${slot("D", d.number!)}\n\n${swap(d.textFrom, d.to).replace(/\n[ \t]+/g, "\n")}`).join("");
  return {
    body: main.trimEnd() + tail + `\n\n${slot("Z", 0)}\n`,
    finish(html) {
      const parts = html.split(/<p>CUBFN(?:D(\d+)|Z0)END<\/p>\n?/);
      // parts: text, number, note, number, note, ..., undefined, rest
      let out = parts[0] + '<section class="footnotes">\n<hr>\n<ol>\n';
      for (let i = 1; i + 1 < parts.length && parts[i] !== undefined; i += 2) {
        const n = parts[i];
        out += `<li id="fn-${n}" value="${n}">${parts[i + 1].trim()} <a class="fn-back" href="#fnref-${n}-1">↩</a></li>\n`;
      }
      out += "</ol>\n</section>\n" + parts[parts.length - 1];
      return out.replace(/CUBFNR(\d+)X(\d+)END/g, (_m, n: string, nth: string) => `<sup class="fn-ref"><a id="fnref-${n}-${nth}" href="#fn-${n}">${n}</a></sup>`);
    },
  };
}
