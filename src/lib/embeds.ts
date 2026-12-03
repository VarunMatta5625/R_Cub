// `![[Note]]` or `![[Note#Heading]]` on a line of its own shows that note, or one section of it,
// read-only. Anywhere else it is an ordinary link.

import { findFences } from "./calc";
import { maskCodeAndLatex, scanLatex, type LatexSpan } from "./ext";

export interface Embed {
  /** The whole line. */
  from: number;
  to: number;
  /** What is between the brackets, without any `|label`. */
  target: string;
}

const LINE = /^[ \t]{0,3}!\[\[([^\[\]\n|]+)(?:\|[^\[\]\n]*)?\]\][ \t]*$/;

export function findEmbeds(text: string, spans: LatexSpan[] = scanLatex(text)): Embed[] {
  if (!text.includes("![[")) return [];
  // Code and mathematics are blanked, so an example inside them stays text.
  const masked = maskCodeAndLatex(text, spans).split("\n");
  const lines = text.split("\n");
  const out: Embed[] = [];
  let from = 0;
  lines.forEach((line, i) => {
    const m = LINE.test(masked[i]) && LINE.exec(line);
    if (m && m[1].trim()) out.push({ from, to: from + line.length, target: m[1].trim() });
    from += line.length + 1;
  });
  return out;
}

export interface LinkTarget {
  title: string;
  /** Heading wanted, or "" for the whole note. */
  section: string;
}

/**
 * What a link may mean, most likely first: a note with exactly that title, else a note and a heading.
 * A `#` splits only with text directly on both sides, so "Lecture #3" and "C# notes" stay whole.
 */
export function linkTargets(value: string): LinkTarget[] {
  const out: LinkTarget[] = [{ title: value.trim(), section: "" }];
  for (let i = value.length - 2; i > 0; i--) {
    if (value[i] !== "#" || /[\s#]/.test(value[i + 1]) || /\s/.test(value[i - 1])) continue;
    const title = value.slice(0, i).replace(/#+$/, "").trim();
    if (title) out.push({ title, section: value.slice(i + 1).trim() });
  }
  return out;
}

export async function resolveLink(value: string, find: (title: string) => Promise<string | null>): Promise<(LinkTarget & { id: string }) | null> {
  for (const t of linkTargets(value)) {
    const id = await find(t.title);
    if (id) return { ...t, id };
  }
  return null;
}

const plain = (heading: string) =>
  heading
    .replace(/\\label\{[^{}]*\}/g, "")
    .replace(/[*_\x60~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export interface Heading {
  level: number;
  text: string;
  /** Start of the heading, and the start of the line after it (underline included). */
  from: number;
  bodyFrom: number;
}

/** Every heading, `#` style or underlined, leaving out those in code or mathematics. */
export function findHeadings(text: string, spans: LatexSpan[] = scanLatex(text)): Heading[] {
  const masked = maskCodeAndLatex(text, spans).split("\n");
  const lines = text.split("\n");
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  const next = (i: number) => Math.min(text.length, starts[i] + lines[i].length + 1);
  const out: Heading[] = [];
  for (let i = 0; i < lines.length; i++) {
    const atx = /^\s{0,3}(#{1,6})(?:\s+|$)/.exec(masked[i]);
    if (atx) {
      out.push({ level: atx[1].length, text: lines[i].slice(atx[0].length).replace(/\s+#+\s*$/, "").trim(), from: starts[i], bodyFrom: next(i) });
      continue;
    }
    // An underlined heading: a plain line followed by === or ---.
    const under = /^\s{0,3}(=+|-+)\s*$/.exec(masked[i + 1] ?? "");
    if (under && /^\s{0,3}[^\s>|#*+\-\d]/.test(masked[i]) && (i === 0 || !masked[i - 1].trim())) {
      out.push({ level: under[1][0] === "=" ? 1 : 2, text: lines[i].trim(), from: starts[i], bodyFrom: next(i + 1) });
      i++;
    }
  }
  return out;
}

/** The section under a heading: up to the next heading of the same or a higher level. */
export function sectionOf(text: string, heading: string): { from: number; bodyFrom: number; to: number } | null {
  const all = findHeadings(text);
  const i = all.findIndex((h) => plain(h.text) === plain(heading));
  if (i < 0) return null;
  const end = all.slice(i + 1).find((h) => h.level <= all[i].level);
  return { from: all[i].from, bodyFrom: all[i].bodyFrom, to: end ? end.from : text.length };
}

const PDF = /!\[[^\]\n]*\]\(att:[A-Za-z0-9.-]+\.pdf(?:\.enc)?(?:#[^)\s]*)?\)/gi;

/**
 * What lies outside a wanted section is rendered and thrown away, so the slow things that cannot
 * change anything inside it are taken out first: PDF pages, plots, embeds and unlabelled `|||`
 * blocks. Formulas, footnotes and calculator blocks stay, for their numbers and names.
 */
function lighten(part: string): string {
  const spans = scanLatex(part);
  const cut = [
    ...findEmbeds(part, spans),
    ...findFences(part, "plot"),
    ...spans.filter((s) => s.kind === "block" && s.closed && !s.src.includes("\\label{")),
  ].sort((a, b) => a.from - b.from);
  let out = "";
  let last = 0;
  for (const { from, to } of cut) {
    if (from < last) continue;
    out += part.slice(last, from);
    last = to;
  }
  return (out + part.slice(last)).replace(PDF, "");
}

const START = "CUBSECSTART";
const END = "CUBSECEND";

/**
 * Prepares a note to be shown inside another. The whole note is rendered, so equation numbers,
 * footnotes and calculator names come out as they do in the note itself; for a section, marks are
 * added around it and `cutSection` keeps what is between them. The heading itself is left out.
 */
export function embedSource(body: string, section: string): string | null {
  if (!section) {
    const first = findHeadings(body)[0];
    return first && !body.slice(0, first.from).trim() ? body.slice(first.bodyFrom) : body;
  }
  const s = sectionOf(body, section);
  if (!s) return null;
  return `${lighten(body.slice(0, s.from))}\n\n${START}\n\n${body.slice(s.bodyFrom, s.to)}\n\n${END}\n\n${lighten(body.slice(s.to))}`;
}

/** The marked part of rendered HTML, with the footnotes it mentions. */
export function cutSection(html: string): string {
  const start = html.indexOf(`<p>${START}</p>`);
  const end = html.indexOf(`<p>${END}</p>`);
  if (start < 0 || end < start) return html;
  const part = html.slice(start + START.length + 7, end);
  const notes = [...html.matchAll(/<li id="(fn-\d+)"[\s\S]*?<\/li>/g)].filter((m) => part.includes(`href="#${m[1]}"`));
  return notes.length ? `${part}<section class="footnotes">\n<hr>\n<ol>\n${notes.map((m) => m[0]).join("\n")}\n</ol>\n</section>\n` : part;
}
