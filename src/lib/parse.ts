// Markdown analysis shared by the editor (decorations) and the store (derived metadata).
// The Rust side never parses markdown; whatever this returns is what gets indexed.

export interface Meta {
  title: string;
  snippet: string;
  tags: string[];
  links: string[];
  hasTodo: boolean;
  hasImages: boolean;
  /** Body with link/image URLs removed; what full-text search indexes and word counts use. */
  plain: string;
}

export interface Token {
  kind: "tag" | "link";
  from: number;
  to: number;
  /** Lower-cased tag path, or the link target title. */
  value: string;
}

import { linkTargets } from "./embeds";
import { maskLatex, splitAlt, stripFormats } from "./ext";

const FENCE = /^\s{0,3}(```|~~~)/;
const TRAILING_PUNCT = /[.,;:!?)\]}'"”’]+$/;

/** Blanks out inline code spans so tags/links inside them are ignored (indices preserved). */
function maskInlineCode(line: string): string {
  return line.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, (m) => " ".repeat(m.length));
}

function tagAt(line: string, i: number): { end: number; tag: string } | null {
  // line[i] === "#" and (i === 0 or preceded by whitespace)
  const rest = line.slice(i + 1);
  const run = /^[^\s#]+/.exec(rest)?.[0] ?? "";
  if (!run) return null; // "# heading" or "##"

  // #multi word tag#  — closing # must end the line, or be followed by whitespace/punctuation
  const close = line.indexOf("#", i + 1);
  if (close > i + 1) {
    const inner = line.slice(i + 1, close);
    const after = line[close + 1];
    if (/\s/.test(inner) && inner === inner.trim() && inner.length <= 60 && (after === undefined || /[\s.,;:!?)]/.test(after))) {
      return { end: close + 1, tag: inner.replace(/\s+/g, " ") };
    }
  }

  const tag = run.replace(TRAILING_PUNCT, "");
  if (!tag || /^\d+$/.test(tag) || tag.startsWith("/") || tag.endsWith("/")) return null;
  const end = i + 1 + tag.length;
  // "#tag#" form
  return { end: line[end] === "#" && /^[^\s#]+#/.test(rest) ? end + 1 : end, tag };
}

export function scan(text: string): Token[] {
  text = maskLatex(text);
  const out: Token[] = [];
  let offset = 0;
  let fence = false;
  for (const raw of text.split("\n")) {
    const len = raw.length;
    if (FENCE.test(raw)) fence = !fence;
    else if (!fence) {
      const line = maskInlineCode(raw);
      for (let i = 0; i < line.length; i++) {
        if (line[i] === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
          const t = tagAt(line, i);
          if (t) {
            out.push({ kind: "tag", from: offset + i, to: offset + t.end, value: t.tag.toLowerCase() });
            i = t.end - 1;
          }
        } else if (line[i] === "[" && line[i + 1] === "[") {
          const m = /^\[\[([^\[\]\n]+)\]\]/.exec(line.slice(i));
          if (m) {
            const target = m[1].split("|")[0].trim();
            if (target) out.push({ kind: "link", from: offset + i, to: offset + i + m[0].length, value: target });
            i += m[0].length - 1;
          }
        }
      }
    }
    offset += len + 1;
  }
  return out;
}

function stripInline(s: string): string {
  return stripFormats(s)
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b ?? a)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\\(?:eqref|ref)\{[^{}]*\}/g, "(ref)")
    .replace(/^\^ /, "")
    .replace(/\[\^[^\]\s]+\]:?/g, "")
    .replace(/\s*\\label\{[^{}]*\}/g, "")
    .replace(/^(\s*>\s*)\[![\w-]+\][+-]?\s*/, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Visible text of a note: drops image/link targets and wiki-link brackets, keeps everything else. */
export function plainText(body: string): string {
  return stripFormats(maskLatex(body, true))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => splitAlt(alt).text)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b ?? a);
}

export function analyze(original: string): Meta {
  // LaTeX is blanked (same length) so its backslashes, #, [[ and - never read as tags, links or lists.
  // Tags and links ignore all LaTeX, but titles, snippets and search keep inline math as typed.
  const body = maskLatex(original, true);
  const tokens = scan(original);
  const tags = [...new Set(tokens.filter((t) => t.kind === "tag").map((t) => t.value))];
  // `[[Note#Heading]]` counts as a link to "Note" too.
  const links = [...new Set(tokens.filter((t) => t.kind === "link").flatMap((t) => linkTargets(t.value).map((l) => l.title)))];

  const lines = body.split("\n");
  let hasTodo = false;
  let hasImages = false;
  let fence = false;
  let titleIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (FENCE.test(l)) {
      fence = !fence;
      if (titleIdx < 0) titleIdx = i;
      continue;
    }
    if (titleIdx < 0 && l.trim()) titleIdx = i;
    if (fence) continue;
    if (/^\s*[-*+]\s+\[ \]/.test(l)) hasTodo = true;
    if (/!\[[^\]]*\]\(/.test(l)) hasImages = true;
  }

  const title = titleIdx >= 0 ? stripInline(original.split("\n")[titleIdx].replace(FENCE, "")) : "";

  // Snippet: text after the title line with tags removed.
  let offset = 0;
  for (let i = 0; i <= titleIdx; i++) offset += lines[i].length + 1;
  const rest = body.slice(Math.min(offset, body.length));
  let snippet = "";
  let last = 0;
  for (const t of tokens) {
    if (t.kind !== "tag" || t.from < offset) continue;
    snippet += rest.slice(last, t.from - offset);
    last = t.to - offset;
  }
  snippet += rest.slice(last);
  snippet = snippet
    .split("\n")
    .filter((l) => !FENCE.test(l))
    .map(stripInline)
    .filter(Boolean)
    .join(" ")
    .slice(0, 160);

  return { title: title || "Untitled", snippet, tags, links, hasTodo, hasImages, plain: plainText(body) };
}

export function isBlank(body: string): boolean {
  return body.trim() === "";
}

export function countWords(text: string): number {
  return plainText(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
}
